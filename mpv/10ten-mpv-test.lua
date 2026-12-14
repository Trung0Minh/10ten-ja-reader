local source_path = debug.getinfo(1, "S").source:gsub("^@", "")
local script_directory = source_path:match("^(.*)/[^/]+$") or "."
local core = dofile(script_directory .. "/10ten-mpv-core.lua")

assert(core.normalize_subtitle("  知らない\r\n言葉\r ") == "知らない\n言葉")
assert(core.normalize_subtitle(nil) == "")
assert(core.normalize_subtitle("   ") == "")

print("10ten mpv core tests passed")
require("mp").commandv("quit", "0")
