# OCR lookup (KDE Wayland)

Drag a box over Japanese text in any image (manga page, screenshot, video
frame) and get the 10ten desktop popup for the recognized text. Uses
[manga-ocr](https://github.com/kha-white/manga-ocr) on CPU and Spectacle for
region capture. The X11/GNOME selection lookup (`Ctrl+Alt+J`) is unaffected.

## Install

Requires Spectacle and the desktop dictionary service (`npm run install:desktop`
or at least `npm run build:desktop` plus its systemd unit).

```
npm run install:desktop-ocr
```

This creates a Python venv at `~/.local/share/10ten-ocr/venv`, installs CPU
PyTorch and manga-ocr, and downloads the model (about 1 GB in total). It also
writes the `10ten-ocr.service` user unit, the `~/.local/bin/10ten-ocr-lookup`
launcher and a `.desktop` entry.

## Shortcut

System Settings > Keyboard > Shortcuts > Add New > Application, pick "10ten
OCR lookup", and assign a key (suggested: `Meta+Shift+J`).

## Usage

Press the shortcut, drag over the text, and the popup appears. Esc in the
region selector cancels silently.

From a normal Spectacle capture (PrintScreen), pick Export > "10ten OCR lookup"
in the toolbar. The entry also appears under Open With for PNG files in Dolphin
and Gwenview; it doesn't change the default PNG viewer.

The OCR service starts at login and keeps the model loaded, so lookups don't
wait for it. It uses about 1 GB of RAM; to free it, run
`systemctl --user disable --now 10ten-ocr.service` (Ctrl+D then starts it on
demand, and the first lookup takes several seconds).
