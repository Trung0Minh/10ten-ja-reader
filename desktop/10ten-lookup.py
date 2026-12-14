#!/usr/bin/python3

import fcntl
import json
import os
import socket
import subprocess
import sys
import time

import gi

gi.require_version("Gdk", "3.0")
gi.require_version("Gtk", "3.0")
from gi.repository import Gdk, GLib, Gtk  # noqa: E402


SCHEMA_VERSION = 1
SOCKET_NAME = "10ten-desktop-lookup.sock"
OCR_SOCKET_NAME = "10ten-ocr.sock"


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


def query_service(text):
    request = json.dumps(
        {"schemaVersion": SCHEMA_VERSION, "text": text}, ensure_ascii=False
    ).encode("utf-8") + b"\n"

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
                    if len(response) > 2 * 1024 * 1024:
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
    def __init__(self, response):
        super().__init__(title="10ten Japanese lookup")
        self.words = [
            segment
            for segment in response.get("segments", [])
            if segment.get("type") == "word"
            and (segment.get("entries") or segment.get("kanjiEntries"))
        ]
        self.word_index = 0
        self.entry_index = 0
        self.expanded = True
        self.selected_tab = "words"
        self.tabs = {}

        self.set_default_size(500, 340)
        self.set_decorated(False)
        self.set_focus_on_map(True)
        self.set_keep_above(True)
        self.set_skip_taskbar_hint(True)
        self.set_skip_pager_hint(True)
        self.set_type_hint(Gdk.WindowTypeHint.UTILITY)
        self.set_border_width(0)
        self.connect("destroy", Gtk.main_quit)
        self.connect("key-press-event", self.on_key_press)

        self.install_styles()
        self.get_style_context().add_class("lookup-window")

        root = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=0)
        self.add(root)

        tab_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=0)
        tab_bar.get_style_context().add_class("tab-bar")
        root.pack_start(tab_bar, False, False, 0)

        for tab_id, label_text in (
            ("words", "▣  Words"),
            ("kanji", "字  Kanji"),
            ("names", "♟  Names"),
        ):
            tab = Gtk.Button(label=label_text)
            tab.set_relief(Gtk.ReliefStyle.NONE)
            tab.set_can_focus(False)
            tab.set_size_request(150, 44)
            tab.connect("clicked", self.on_tab_clicked, tab_id)
            self.tabs[tab_id] = tab
            tab_bar.pack_start(tab, True, True, 0)

        self.update_tab_styles()

        close_button = Gtk.Button(label="×")
        close_button.set_relief(Gtk.ReliefStyle.NONE)
        close_button.set_can_focus(False)
        close_button.get_style_context().add_class("close-button")
        close_button.set_tooltip_text("Close")
        close_button.connect("clicked", lambda _button: self.close())
        tab_bar.pack_end(close_button, False, False, 8)

        detail_scroll = Gtk.ScrolledWindow()
        detail_scroll.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        root.pack_start(detail_scroll, True, True, 0)

        self.detail_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        self.detail_box.set_border_width(10)
        detail_scroll.add(self.detail_box)

        if self.words:
            self.render_entries()
        else:
            self.render_empty("No Japanese dictionary entries found.")

        self.show_all()
        if not is_wayland():
            GLib.idle_add(self.position_near_pointer)

    def install_styles(self):
        css = b"""
        .lookup-window { background: #fefef4; color: #1d1a19; border: 1px solid #b1ad96; border-radius: 5px; }
        .tab-bar { background: #ede7c9; border-bottom: 1px solid #d8d1ae; }
        .tab-active { background: #fefef4; color: #1d1a19; border: 0; border-radius: 0; font-size: 16px; padding: 9px 18px; }
        .tab-inactive { background: #ede7c9; color: #5d5b53; border: 0; border-radius: 0; font-size: 16px; padding: 9px 18px; }
        .close-button { background: #fefef4; color: #66645d; border-radius: 20px; padding: 5px 9px; font-weight: 800; font-size: 24px; }
        .entry-card { background: #fefef4; padding: 0; }
        .entry-selected { background: #fff8bf; }
        .headword { color: #bd2833; font-size: 20px; }
        .reading { color: #57554f; font-size: 18px; }
        .romaji { color: #57554f; font-size: 14px; }
        .priority { color: #b4a979; font-size: 18px; }
        .part-of-speech { background: #fefef4; color: #34332f; border: 1px solid rgba(0,0,0,0.3); border-radius: 3px; padding: 2px 5px; font-size: 12px; }
        .sense { color: #1a1d1f; font-size: 16px; }
        .kanji-character { color: #bd2833; font-size: 64px; padding: 4px 10px 0 4px; }
        .kanji-han-viet { color: #367d52; font-weight: 700; font-size: 16px; }
        .kanji-reading { color: #57554f; font-size: 16px; }
        .kanji-nanori { color: #77786f; font-size: 13px; }
        .kanji-meaning { color: #1a1d1f; font-size: 16px; }
        .kanji-meta { color: #57554f; font-size: 13px; }
        .component-character { color: #bd2833; font-size: 15px; font-weight: 700; }
        .component-text { color: #57554f; font-size: 12px; }
        .component-radical { background: #eee4bb; border-radius: 8px; }
        .empty { color: #77786f; font-size: 13px; }
        """
        provider = Gtk.CssProvider()
        provider.load_from_data(css)
        Gtk.StyleContext.add_provider_for_screen(
            Gdk.Screen.get_default(), provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
        )

    def get_entries_for_current_tab(self):
        if not self.words:
            return []
        entries = self.words[self.word_index]["entries"]
        if self.selected_tab == "words":
            return entries
        if self.selected_tab == "kanji":
            return self.words[self.word_index].get("kanjiEntries", [])
        return []

    def update_tab_styles(self):
        for tab_id, tab in self.tabs.items():
            context = tab.get_style_context()
            context.remove_class("tab-active")
            context.remove_class("tab-inactive")
            context.add_class(
                "tab-active" if tab_id == self.selected_tab else "tab-inactive"
            )

    def on_tab_clicked(self, _widget, tab_id):
        self.selected_tab = tab_id
        self.entry_index = 0
        self.expanded = True
        self.update_tab_styles()
        self.render_entries()

    def render_entries(self):
        self.clear_detail()
        entries = self.get_entries_for_current_tab()
        if not entries:
            if self.selected_tab == "kanji":
                self.render_empty("No kanji entries found.")
            elif self.selected_tab == "names":
                self.render_empty("No name entries found.")
            else:
                self.render_empty("No Japanese dictionary entries found.")
            return
        self.entry_index %= len(entries)

        for index, entry in enumerate(entries):
            card = Gtk.EventBox()
            card.get_style_context().add_class("entry-card")
            if index == self.entry_index:
                card.get_style_context().add_class("entry-selected")
            card.connect("button-press-event", self.on_entry_clicked, index)

            content = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
            content.set_border_width(10)
            card.add(content)
            self.detail_box.pack_start(card, False, False, 0)

            self.render_entry_content(content, entry, index, len(entries))

        self.detail_box.show_all()

    def render_entry_content(self, container, entry, _index, _entry_count):
        if self.selected_tab == "kanji":
            self.render_kanji_entry(container, entry)
            return

        self.render_word_entry(container, entry)

    def render_word_entry(self, container, entry):
        heading = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        container.pack_start(heading, False, False, 0)

        headword = Gtk.Label(label=entry.get("headword", ""), xalign=0)
        headword.get_style_context().add_class("headword")
        heading.pack_start(headword, False, False, 0)

        if entry.get("priority"):
            priority = Gtk.Label(label="★")
            priority.get_style_context().add_class("priority")
            heading.pack_start(priority, False, False, 0)

        reading_text = entry.get("reading")
        if reading_text:
            reading = Gtk.Label(label=reading_text, xalign=0)
            reading.get_style_context().add_class("reading")
            heading.pack_start(reading, False, False, 0)
            if entry.get("priority"):
                reading_priority = Gtk.Label(label="★")
                reading_priority.get_style_context().add_class("priority")
                heading.pack_start(reading_priority, False, False, 0)

        romaji_text = entry.get("romaji")
        if romaji_text:
            romaji = Gtk.Label(label=romaji_text, xalign=0)
            romaji.get_style_context().add_class("romaji")
            heading.pack_start(romaji, False, False, 0)

        parts = entry.get("partsOfSpeech", [])
        if parts:
            part_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=5)
            container.pack_start(part_box, False, False, 0)
            for part in parts:
                part_of_speech = Gtk.Label(label=part)
                part_of_speech.get_style_context().add_class("part-of-speech")
                part_box.pack_start(part_of_speech, False, False, 0)

        senses = entry.get("senses", [])
        visible_senses = senses if self.expanded else senses[:3]
        for index, glosses in enumerate(visible_senses, start=1):
            sense = Gtk.Label(label=f"{index}. {'; '.join(glosses)}", xalign=0)
            sense.set_line_wrap(True)
            sense.set_max_width_chars(68)
            sense.get_style_context().add_class("sense")
            container.pack_start(sense, False, False, 0)

    def render_kanji_entry(self, container, entry):
        row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=14)
        container.pack_start(row, False, False, 0)

        character = Gtk.Label(label=entry.get("c", ""), xalign=0, yalign=0)
        character.get_style_context().add_class("kanji-character")
        row.pack_start(character, False, False, 0)

        info = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=7)
        row.pack_start(info, True, True, 0)

        han_viet_text = entry.get("hanViet")
        if han_viet_text:
            han_viet = Gtk.Label(label=han_viet_text.upper(), xalign=0)
            han_viet.get_style_context().add_class("kanji-han-viet")
            info.pack_start(han_viet, False, False, 0)

        readings = entry.get("r", {})
        main_readings = readings.get("on", []) + readings.get("kun", [])
        if main_readings:
            reading = Gtk.Label(label="、".join(main_readings), xalign=0)
            reading.set_line_wrap(True)
            reading.get_style_context().add_class("kanji-reading")
            info.pack_start(reading, False, False, 0)

        nanori = readings.get("na", [])
        if nanori:
            name_reading = Gtk.Label(
                label=f"Name readings  {'、'.join(nanori)}", xalign=0
            )
            name_reading.set_line_wrap(True)
            name_reading.get_style_context().add_class("kanji-nanori")
            info.pack_start(name_reading, False, False, 0)

        meanings = entry.get("m", [])
        if meanings:
            meaning = Gtk.Label(label=", ".join(meanings), xalign=0)
            meaning.set_line_wrap(True)
            meaning.set_max_width_chars(50)
            meaning.get_style_context().add_class("kanji-meaning")
            info.pack_start(meaning, False, False, 0)

        misc = entry.get("misc", {})
        meta_parts = [f"{misc.get('sc', '-')} strokes"]
        if misc.get("freq"):
            meta_parts.append(f"Frequency {misc['freq']:,} / 2,500")
        else:
            meta_parts.append("Frequency -")
        grade = misc.get("gr")
        if grade == 8:
            meta_parts.append("General use")
        elif grade == 9:
            meta_parts.append("Name use")
        elif grade:
            meta_parts.append(f"Grade {grade}")
        else:
            meta_parts.append("Grade -")
        meta = Gtk.Label(label="   ".join(meta_parts), xalign=0)
        meta.get_style_context().add_class("kanji-meta")
        info.pack_start(meta, False, False, 0)

        components = entry.get("comp", [])
        if components:
            component_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
            info.pack_start(component_box, False, False, 4)
            for component in components:
                self.render_kanji_component(component_box, component)

    def render_kanji_component(self, container, component, indent=0):
        row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        if indent:
            row.set_margin_start(indent * 18)
        if component.get("is_rad"):
            row.get_style_context().add_class("component-radical")
        container.pack_start(row, False, False, 0)

        han_viet = component.get("hanViet")
        character_text = component.get("c", "")
        if han_viet:
            character_text += f"  {han_viet.upper()}"
        character = Gtk.Label(label=character_text, xalign=0)
        character.set_size_request(100, -1)
        character.get_style_context().add_class("component-character")
        row.pack_start(character, False, False, 6)

        names = component.get("na", [])
        name = Gtk.Label(label="、".join(names) if names else "-", xalign=0)
        name.set_size_request(100, -1)
        name.get_style_context().add_class("component-text")
        row.pack_start(name, False, False, 0)

        meanings = component.get("m", [])
        meaning = Gtk.Label(label=", ".join(meanings) if meanings else "-", xalign=0)
        meaning.set_line_wrap(True)
        meaning.get_style_context().add_class("component-text")
        row.pack_start(meaning, True, True, 0)

        for subcomponent in component.get("sub", []):
            self.render_kanji_component(container, subcomponent, indent + 1)

    def on_entry_clicked(self, _widget, _event, index):
        self.entry_index = index
        self.render_entries()

    def render_empty(self, message):
        self.clear_detail()
        label = Gtk.Label(label=message, xalign=0)
        label.get_style_context().add_class("empty")
        self.detail_box.pack_start(label, True, True, 0)
        self.detail_box.show_all()

    def clear_detail(self):
        for child in self.detail_box.get_children():
            self.detail_box.remove(child)

    def on_key_press(self, _window, event):
        if event.keyval == Gdk.KEY_Escape:
            self.close()
            return True
        if not self.words:
            return False

        if event.keyval in (Gdk.KEY_Left, Gdk.KEY_Right):
            delta = -1 if event.keyval == Gdk.KEY_Left else 1
            self.word_index = (self.word_index + delta) % len(self.words)
            self.entry_index = 0
            self.expanded = True
            self.render_entries()
            return True

        if event.keyval in (Gdk.KEY_Up, Gdk.KEY_Down):
            entries = self.get_entries_for_current_tab()
            if not entries:
                return True
            delta = -1 if event.keyval == Gdk.KEY_Up else 1
            self.entry_index = (self.entry_index + delta) % len(entries)
            self.render_entries()
            return True

        if event.keyval in (Gdk.KEY_Return, Gdk.KEY_KP_Enter):
            self.expanded = not self.expanded
            self.render_entries()
            return True

        return False

    def position_near_pointer(self):
        display = Gdk.Display.get_default()
        pointer = display.get_default_seat().get_pointer()
        _screen, pointer_x, pointer_y = pointer.get_position()
        monitor = display.get_monitor_at_point(pointer_x, pointer_y)
        workarea = monitor.get_workarea()
        width, height = self.get_size()

        x = min(pointer_x + 18, workarea.x + workarea.width - width - 12)
        y = pointer_y + 22
        if y + height > workarea.y + workarea.height:
            y = pointer_y - height - 18

        self.move(max(workarea.x + 12, x), max(workarea.y + 12, y))
        self.present_with_time(Gdk.CURRENT_TIME)
        window = self.get_window()
        if window:
            window.raise_()
            window.focus(Gdk.CURRENT_TIME)
        return False


def show_error(message):
    window = LookupWindow({"text": "10ten", "segments": []})
    window.render_empty(message)
    Gtk.main()


def ocr_text():
    try:
        image = capture_region()
        if image is None:
            return None
        try:
            response = query_ocr_service(image)
        finally:
            remove_file(image)
    except (RuntimeError, ValueError, json.JSONDecodeError) as error:
        show_error(str(error))
        sys.exit(1)

    if not response.get("ok"):
        show_error(response.get("error", {}).get("message", "OCR failed."))
        sys.exit(1)

    text = "".join(response.get("text", "").split())[:2000]
    if not text:
        show_error("No Japanese text recognized.")
        sys.exit(1)
    return text


def main():
    lock_file = open(runtime_path("10ten-desktop-lookup-popup.lock"), "w")
    try:
        fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return 0

    if "--ocr" in sys.argv[1:]:
        text = ocr_text()
        if text is None:
            return 0
    else:
        text = read_primary_selection()
        if not text:
            show_error("Select Japanese text before opening the dictionary.")
            return 1

    try:
        response = query_service(text)
    except (RuntimeError, ValueError, json.JSONDecodeError) as error:
        show_error(str(error))
        return 1

    if not response.get("ok"):
        show_error(response.get("error", {}).get("message", "Lookup failed."))
        return 1

    window = LookupWindow(response)
    Gtk.main()
    del window
    return 0


if __name__ == "__main__":
    sys.exit(main())
