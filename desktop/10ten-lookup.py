#!/usr/bin/python3

import argparse
import fcntl
import json
import os
import socket
import subprocess
import sys
import threading
import time

import gi

gi.require_version("Gdk", "3.0")
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, GLib, Gtk, WebKit2  # noqa: E402


SCHEMA_VERSION = 1
SOCKET_NAME = "10ten-desktop-lookup.sock"
OCR_SOCKET_NAME = "10ten-ocr.sock"
MAX_ASS_TEXT_LENGTH = 10000
POPUP_PAGE = os.path.join(
    os.path.dirname(os.path.dirname(os.path.realpath(__file__))),
    "dist-desktop",
    "popup",
    "index.html",
)


def runtime_path(name):
    runtime_dir = os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
    return os.path.join(runtime_dir, name)


def is_wayland():
    return (
        os.environ.get("XDG_SESSION_TYPE") == "wayland"
        or "WAYLAND_DISPLAY" in os.environ
    )


def read_primary_selection():
    clipboard = Gtk.Clipboard.get(Gdk.SELECTION_PRIMARY)
    text = clipboard.wait_for_text()
    return text.strip()[:2000] if text else ""


def build_request(text, ass_text=None):
    request = {"schemaVersion": SCHEMA_VERSION, "text": text, "format": "popup"}
    # The service rejects ASS text longer than this, so leave it out instead.
    if ass_text and len(ass_text) <= MAX_ASS_TEXT_LENGTH:
        request["assText"] = ass_text
    return json.dumps(request, ensure_ascii=False).encode("utf-8") + b"\n"


def query_service(text, ass_text=None):
    request = build_request(text, ass_text)

    last_error = None
    for attempt in range(12):
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
                client.settimeout(3)
                client.connect(runtime_path(SOCKET_NAME))
                client.sendall(request)
                response = bytearray()
                while b"\n" not in response:
                    chunk = client.recv(65536)
                    if not chunk:
                        break
                    response.extend(chunk)
                    if len(response) > 16 * 1024 * 1024:
                        raise RuntimeError("Dictionary response is too large.")
                return json.loads(response.split(b"\n", 1)[0].decode("utf-8"))
        except (ConnectionError, FileNotFoundError, socket.timeout) as error:
            last_error = error
            if attempt == 0:
                subprocess.run(
                    ["systemctl", "--user", "start", "10ten-desktop-lookup.service"],
                    check=False,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            time.sleep(0.1)

    raise RuntimeError(f"Desktop lookup service is unavailable: {last_error}")


def capture_region():
    path = runtime_path(f"10ten-ocr-{os.getpid()}.png")
    try:
        result = subprocess.run(
            ["spectacle", "-b", "-n", "-r", "-o", path],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except FileNotFoundError:
        raise RuntimeError("Spectacle is not installed.")
    if result.returncode != 0 or not os.path.exists(path) or not os.path.getsize(path):
        remove_file(path)
        return None
    return path


def remove_file(path):
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass


def query_ocr_service(path):
    request = json.dumps(
        {"schemaVersion": SCHEMA_VERSION, "image": path}, ensure_ascii=False
    ).encode("utf-8") + b"\n"

    last_error = None
    deadline = time.monotonic() + 60
    attempt = 0
    while time.monotonic() < deadline:
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
                client.settimeout(30)
                client.connect(runtime_path(OCR_SOCKET_NAME))
                client.sendall(request)
                response = bytearray()
                while b"\n" not in response:
                    chunk = client.recv(65536)
                    if not chunk:
                        break
                    response.extend(chunk)
                    if len(response) > 2 * 1024 * 1024:
                        raise RuntimeError("OCR response is too large.")
                return json.loads(response.split(b"\n", 1)[0].decode("utf-8"))
        except (ConnectionError, FileNotFoundError, socket.timeout) as error:
            last_error = error
            if attempt == 0:
                subprocess.run(
                    ["systemctl", "--user", "start", "10ten-ocr.service"],
                    check=False,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            attempt += 1
            time.sleep(0.5)

    raise RuntimeError(f"OCR service is unavailable: {last_error}")


class LookupWindow(Gtk.Window):
    """Shows a lookup result by rendering the extension's popup in a webview.

    The page (built by `npm run build:desktop`) gets the lookup service's
    response through `window.tentenInit()` and posts back JSON messages with
    its content size (`resize`) and when it wants to be closed (`close`).

    The window is created, and the page starts loading, before the lookup has
    finished. Once the page has loaded and `finish()` has been given the
    result, the result is passed to the page, and the window is shown when the
    page reports its size.
    """

    def __init__(self):
        super().__init__(title="10ten Japanese lookup")
        self.payload = None
        self.page_loaded = False
        self.payload_sent = False
        self.exit_code = 0
        self.shown = False
        self.size = (520, 200)
        self.workarea = get_workarea()

        self.set_default_size(520, 200)
        self.set_focus_on_map(True)
        self.set_keep_above(True)
        self.set_skip_taskbar_hint(True)
        self.set_skip_pager_hint(True)
        self.set_type_hint(Gdk.WindowTypeHint.UTILITY)
        self.set_border_width(0)
        self.connect("destroy", Gtk.main_quit)
        self.connect("key-press-event", self.on_key_press)

        manager = WebKit2.UserContentManager()
        manager.register_script_message_handler("tenten")
        manager.connect("script-message-received::tenten", self.on_message)
        self.webview = WebKit2.WebView.new_with_user_content_manager(manager)
        # The page loads its fonts from files next to it.
        self.webview.get_settings().set_allow_file_access_from_file_urls(True)
        self.webview.connect("load-changed", self.on_load_changed)
        self.webview.connect("context-menu", lambda *_args: True)
        self.add(self.webview)
        if os.path.exists(POPUP_PAGE):
            self.webview.load_uri(GLib.filename_to_uri(POPUP_PAGE, None))

    def finish(self, payload, exit_code):
        """Called (on the main thread) when the lookup is done.

        A payload of None means the lookup was cancelled.
        """
        self.exit_code = exit_code
        if payload is None:
            self.destroy()
        elif not os.path.exists(POPUP_PAGE):
            show_page_missing(payload.get("error"))
            self.destroy()
        else:
            self.payload = payload
            self.send_payload()
        return False

    def on_load_changed(self, _webview, event):
        if event == WebKit2.LoadEvent.FINISHED:
            self.page_loaded = True
            self.send_payload()

    def send_payload(self):
        if not self.page_loaded or self.payload is None or self.payload_sent:
            return
        self.payload_sent = True
        # Normally we show the window once the page has told us its size.
        GLib.timeout_add(3000, self.present_window)
        payload = {**self.payload, "maxHeight": int(self.workarea.height * 0.8)}
        script = f"window.tentenInit({json.dumps(payload)})"
        if hasattr(self.webview, "evaluate_javascript"):
            self.webview.evaluate_javascript(script, -1)
        else:
            self.webview.run_javascript(script, None, None, None)

    def on_message(self, _manager, message):
        try:
            data = json.loads(message.get_js_value().to_string())
        except (ValueError, TypeError):
            return
        if data.get("type") == "close":
            self.close()
        elif data.get("type") == "resize":
            self.on_resize(data.get("width"), data.get("height"))

    def on_resize(self, width, height):
        if not isinstance(width, (int, float)) or not isinstance(height, (int, float)):
            return
        width = max(1, min(int(width), self.workarea.width))
        height = max(1, min(int(height), int(self.workarea.height * 0.8)))
        self.resize(width, height)
        self.size = (width, height)
        if not self.shown:
            self.present_window()
        elif not is_wayland():
            self.keep_in_workarea(width, height)

    def present_window(self):
        if not self.shown:
            self.shown = True
            self.show_all()
            if not is_wayland():
                self.position_near_pointer(*self.size)
            self.present_with_time(Gdk.CURRENT_TIME)
            self.webview.grab_focus()
        return False

    def on_key_press(self, _window, event):
        if event.keyval == Gdk.KEY_Escape:
            self.close()
            return True
        return False

    def position_near_pointer(self, width, height):
        display = Gdk.Display.get_default()
        pointer = display.get_default_seat().get_pointer()
        _screen, pointer_x, pointer_y = pointer.get_position()
        workarea = display.get_monitor_at_point(pointer_x, pointer_y).get_workarea()
        self.workarea = workarea

        x = min(pointer_x + 18, workarea.x + workarea.width - width - 12)
        y = pointer_y + 22
        if y + height > workarea.y + workarea.height:
            y = pointer_y - height - 18

        self.move(max(workarea.x + 12, x), max(workarea.y + 12, y))

    def keep_in_workarea(self, width, height):
        x, y = self.get_position()
        workarea = self.workarea
        x = min(x, workarea.x + workarea.width - width - 12)
        y = min(y, workarea.y + workarea.height - height - 12)
        self.move(max(workarea.x + 12, x), max(workarea.y + 12, y))


def get_workarea():
    display = Gdk.Display.get_default()
    monitor = None
    if not is_wayland():
        pointer = display.get_default_seat().get_pointer()
        _screen, pointer_x, pointer_y = pointer.get_position()
        monitor = display.get_monitor_at_point(pointer_x, pointer_y)
    monitor = monitor or display.get_primary_monitor() or display.get_monitor(0)
    return monitor.get_workarea()


def show_page_missing(detail):
    dialog = Gtk.MessageDialog(
        message_type=Gtk.MessageType.ERROR,
        buttons=Gtk.ButtonsType.CLOSE,
        text="10ten popup page not found",
    )
    dialog.format_secondary_text(
        (f"{detail}\n\n" if detail else "")
        + "Run `npm run build:desktop` in the 10ten-ja-reader repository."
    )
    dialog.run()


def ocr_text(image=None):
    if image is not None:
        # A file someone handed us (e.g. Spectacle's Export menu): leave it be.
        response = query_ocr_service(os.path.abspath(image))
    else:
        image = capture_region()
        if image is None:
            return None

        try:
            response = query_ocr_service(image)
        finally:
            remove_file(image)

    if not response.get("ok"):
        raise RuntimeError(response.get("error", {}).get("message", "OCR failed."))

    text = "".join(response.get("text", "").split())[:2000]
    if not text:
        raise RuntimeError("No Japanese text recognized.")
    return text


def find_payload(ocr, selection, ass_text=None, image=None):
    """Runs the lookup (in a worker thread).

    Returns the payload for the popup page and the exit code, or (None, 0) if
    the user cancelled.
    """
    try:
        if ocr:
            text = ocr_text(image)
            if text is None:
                return None, 0
        else:
            text = selection
            if not text:
                raise RuntimeError("Select Japanese text before opening the dictionary.")

        response = query_service(text, ass_text)
        if not response.get("ok"):
            raise RuntimeError(response.get("error", {}).get("message", "Lookup failed."))
    except (RuntimeError, ValueError, json.JSONDecodeError) as error:
        return {"error": str(error)}, 1

    segments = [
        {key: segment[key] for key in ("type", "text", "popup") if key in segment}
        for segment in response.get("segments", [])
    ]
    return {"segments": segments}, 0


def parse_args(argv):
    parser = argparse.ArgumentParser(description="10ten desktop lookup popup")
    parser.add_argument("--ocr", action="store_true", help="look up text from a screen region")
    parser.add_argument("--text", help="look up this text instead of the primary selection")
    parser.add_argument("--ass-text", help="the ASS source of --text, used to drop furigana lines")
    parser.add_argument("--image", help="look up text from this image file instead of capturing")
    return parser.parse_args(argv)


def main():
    args = parse_args(sys.argv[1:])
    lock_file = open(runtime_path("10ten-desktop-lookup-popup.lock"), "w")
    try:
        fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return 0

    ocr = args.ocr or args.image is not None
    if ocr:
        # Loading the OCR model takes a while so get it going while the user
        # is still selecting the region.
        try:
            subprocess.run(
                ["systemctl", "--user", "--no-block", "start", "10ten-ocr.service"],
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except OSError:
            pass

    # Start loading the popup page while we do the lookup.
    window = LookupWindow()
    if ocr:
        selection = ""
    elif args.text is not None:
        selection = args.text.strip()[:2000]
    else:
        selection = read_primary_selection()

    def run_lookup():
        payload, exit_code = find_payload(ocr, selection, args.ass_text, args.image)
        GLib.idle_add(window.finish, payload, exit_code)

    threading.Thread(target=run_lookup, daemon=True).start()
    Gtk.main()
    return window.exit_code


if __name__ == "__main__":
    sys.exit(main())
