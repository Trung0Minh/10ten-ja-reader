# Plan: OCR region lookup for the desktop dictionary (KDE Wayland)

## Goal

Press a shortcut, drag a box over Japanese text in any image (manga page,
screenshot, video frame), and get the existing 10ten desktop popup for the
recognized text.

## Decisions (from the user)

- OCR engine: **manga-ocr** (CPU; the machine has no working NVIDIA driver).
- Target: **KDE Plasma on Wayland only**. Region capture via **Spectacle**.
- The existing X11/GNOME selection lookup (`Ctrl+Alt+J`) must keep working
  unchanged.

## Flow

1. Shortcut runs `~/.local/bin/10ten-ocr-lookup` → `desktop/10ten-lookup.py --ocr`.
2. Client runs `spectacle -b -n -r -o $XDG_RUNTIME_DIR/10ten-ocr-<pid>.png`
   and waits. Missing/empty file = user cancelled → exit 0 silently.
3. Client sends `{"schemaVersion":1,"image":"<path>"}\n` to the OCR service at
   `$XDG_RUNTIME_DIR/10ten-ocr.sock`; gets `{"ok":true,"text":"..."}` or
   `{"ok":false,"error":{"message":"..."}}`. Client deletes the PNG afterwards.
4. Client strips whitespace from the text, then reuses `query_service(text)` +
   `LookupWindow` exactly as the selection mode does. Empty OCR text → existing
   `show_error("No Japanese text recognized.")`.

## Files

### `desktop/10ten-ocr-server.py` (new)

- Run by the venv's python. Loads `MangaOcr()` once at startup, then serves a
  `socketserver.UnixStreamServer` on `--socket` (one JSON line in, one out).
- Socket file created with mode 0600; remove a stale socket on start.
- `--idle-timeout` seconds (default 1800): exit when no request arrives for
  that long, so ~1 GB of RAM isn't held all day. systemd restarts it on demand.
- Keep request handling in a small pure function (`handle_request(request,
  ocr)`) so it can be tested with a fake OCR object.

### `desktop/10ten-lookup.py` (edit)

- Add `--ocr` flag (plain `sys.argv` check is fine; no argparse needed if the
  file has none).
- Add `capture_region()` and `query_ocr_service(path)`. The latter mirrors
  `query_service`: on first connect failure run
  `systemctl --user start 10ten-ocr.service`, then retry connecting for up to
  ~60 s (model load on CPU is slow on first start); recv timeout ~30 s.
- On Wayland (`XDG_SESSION_TYPE == "wayland"` or `WAYLAND_DISPLAY` set), skip
  `position_near_pointer` and let KWin place the window (GTK3 cannot move
  windows on Wayland). Applies to both modes; X11 behaviour unchanged.
- Same popup lock file is fine (only one popup at a time).

### `scripts/install-desktop-ocr.js` (new) + `package.json` script

`"install:desktop-ocr": "node scripts/install-desktop-ocr.js"`. Follow the
style of `scripts/install-desktop-lookup.js` (marker comment,
`writeManagedFile`, refuse to overwrite unmanaged files). Steps:

1. Preconditions, with clear errors: `spectacle` on PATH; `/usr/bin/python3 -m venv`
   works; `~/.config/systemd/user/10ten-desktop-lookup.service` exists and
   `dist-desktop/lookup-service.cjs` is built (else tell the user to run
   `npm run build:desktop` / that the dictionary service is missing). Do NOT
   require X11.
2. Create venv `~/.local/share/10ten-ocr/venv` (skip if present), then
   `pip install torch --index-url https://download.pytorch.org/whl/cpu` and
   `pip install manga-ocr`. Stream pip output (it's slow, user should see it).
3. Pre-download the model: run venv python `-c "from manga_ocr import MangaOcr; MangaOcr()"`.
4. Write `~/.config/systemd/user/10ten-ocr.service` (Type=simple,
   `Restart=on-failure`, ExecStart = venv python + server + `--socket %t/10ten-ocr.sock`).
   Not enabled at login; started on demand by the client. `daemon-reload`.
5. Write launcher `~/.local/bin/10ten-ocr-lookup` (`exec /usr/bin/python3 .../10ten-lookup.py --ocr "$@"`).
6. Write `~/.local/share/applications/10ten-ocr-lookup.desktop`
   (`Type=Application`, `NoDisplay=false`, `Exec=<launcher>`) so it can be bound in
   KDE System Settings → Keyboard → Shortcuts → Add New → Application.
7. Print the shortcut instructions (suggest `Meta+Shift+J`). Don't edit
   `kglobalshortcutsrc` automatically.

### Tests: `desktop/test-ocr-server.py` (new)

Plain `unittest` like `mpv/test-export-clip.py`. Cover `handle_request` with a
fake OCR: success, missing file, bad schema version, OCR exception → error JSON.
Must run without manga-ocr installed (import it lazily in `main`).

### Docs

Short "OCR lookup (KDE Wayland)" section wherever the desktop lookup is
documented (README or a `desktop/README.md` if one exists; otherwise a new
`desktop/OCR.md`): install command, shortcut binding, ~1 GB download, first
lookup takes several seconds while the model loads, idle shutdown.

## Constraints

- No changes to the TypeScript lookup service or browser extension.
- Don't touch the unrelated uncommitted mpv clip work.
- Python: stdlib only in the client (`10ten-lookup.py` runs on system python
  with gi); manga-ocr only inside the venv/server.

## Done criteria

- `python3 desktop/test-ocr-server.py` passes.
- `python3 -m py_compile` on both Python files passes; `node --check` on the
  installer passes.
- `npm run install:desktop-ocr` completes on this machine (user runs it — it
  downloads ~1 GB and touches systemd user units).
- Manual: shortcut → drag over Japanese text in an image → popup with entries.
  Esc on the region selector → nothing happens.
