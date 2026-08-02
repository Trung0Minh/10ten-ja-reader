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


def runtime_path(name):
    runtime_dir = os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
    return os.path.join(runtime_dir, name)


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


class LookupWindow(Gtk.Window):
    def __init__(self, response):
        super().__init__(title="10ten Japanese lookup")
        self.words = [
            segment
            for segment in response.get("segments", [])
            if segment.get("type") == "word" and segment.get("entries")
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
        .scope { color: #77786f; font-weight: 700; font-size: 11px; }
        .headword { color: #bd2833; font-size: 20px; }
        .reading { color: #57554f; font-size: 18px; }
        .romaji { color: #57554f; font-size: 14px; }
        .priority { color: #b4a979; font-size: 18px; }
        .han-viet { color: #367d52; font-weight: 700; font-size: 13px; }
        .part-of-speech { background: #fefef4; color: #34332f; border: 1px solid rgba(0,0,0,0.3); border-radius: 3px; padding: 2px 5px; font-size: 12px; }
        .sense { color: #1a1d1f; font-size: 16px; }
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
            return [entry for entry in entries if not entry.get("kanji")]
        if self.selected_tab == "kanji":
            return [entry for entry in entries if entry.get("kanji")]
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

        if entry.get("kanji"):
            scope = Gtk.Label(label=f"Kanji {entry['kanji']}", xalign=0)
            scope.get_style_context().add_class("scope")
            container.pack_start(scope, False, False, 0)

        han_viet_text = entry.get("hanViet")
        if han_viet_text:
            han_viet = Gtk.Label(label=f"Han Viet: {han_viet_text}", xalign=0)
            han_viet.get_style_context().add_class("han-viet")
            container.pack_start(han_viet, False, False, 0)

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

        if not senses:
            empty = Gtk.Label(
                label="No standalone word definition is available for this character.",
                xalign=0,
            )
            empty.set_line_wrap(True)
            empty.get_style_context().add_class("empty")
            container.pack_start(empty, False, False, 0)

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


def main():
    lock_file = open(runtime_path("10ten-desktop-lookup-popup.lock"), "w")
    try:
        fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return 0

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
