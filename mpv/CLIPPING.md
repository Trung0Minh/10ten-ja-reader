# Video clips

Run `node scripts/install-mpv.js`, then restart MPV. Requires Python 3 and FFmpeg
with libx264 and libass (subtitle rendering).

- Press **Ctrl+Shift+X** to mark the start, then again to mark the end.
- Press **S** to burn in the selected text subtitle track, or **N** for no subtitles.
- Press **Esc** to cancel the selection. Seeking between markers is supported.

The existing Ctrl+Shift+C screenshot shortcut stays available. Clips are H.264/AAC
MP4 files saved in `~/Videos/Clips` with unique names. Export runs in the background;
keep MPV open until the saved message appears. Both modes re-encode for accurate cuts.

Local files, embedded or external text subtitles, selected audio, and subtitle
delay are supported. Bitmap subtitles and streaming URLs are not supported.
Burned-in text uses the subtitle file's styles, not MPV's custom subtitle overrides.
Exports decode from the beginning to preserve subtitle timing, so late clips may
take longer. Existing subtitles already burned into the source cannot be removed.

Optional settings in `~/.config/mpv/script-opts/10ten-clip.conf`:

```ini
hotkey=Ctrl+Shift+x
output_dir=~/Videos/Clips
python_path=python3
```
