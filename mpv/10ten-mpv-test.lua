local source_path = debug.getinfo(1, "S").source:gsub("^@", "")
local script_directory = source_path:match("^(.*)/[^/]+$") or "."
local core = dofile(script_directory .. "/10ten-mpv-core.lua")

local response = {
  schemaVersion = 1,
  ok = true,
  text = "「知らない言葉」",
  segments = {
    { type = "text", text = "「" },
    {
      type = "word",
      text = "知らない",
      entries = {
        {
          headword = "知る",
          reading = "しる",
          hanViet = "TRI",
          partsOfSpeech = { "v5r", "vt" },
          senses = { { "to know", "to understand" } },
        },
      },
    },
    { type = "text", text = "」" },
  },
}

assert(core.validate_response(response, response.text))
assert(core.word_count(response) == 1)
assert(core.word_at(response, 1).text == "知らない")
assert(core.escape_ass("{a}\\b\nc") == "\\{a\\}\\\\b\\Nc")
assert(core.entry_scope({}) == "Word")
assert(core.entry_scope({ kanji = "画" }) == "Kanji 画")

local subtitle = core.render_subtitle(response, 1)
assert(subtitle:find("知らない", 1, true))
assert(subtitle:find("\\c&H4FD9FF&", 1, true))

local lines = core.entry_lines(core.word_at(response, 1).entries[1], false, 8)
assert(lines[1] == "知る  [しる]")
assert(lines[2] == "Hán Việt: TRI")
assert(lines[3] == "v5r, vt")
assert(lines[4] == "1. to know; to understand")

local invalid = { schemaVersion = 1, ok = true, text = response.text }
assert(not core.validate_response(invalid, response.text))

local invalid_gloss = {
  schemaVersion = 1,
  ok = true,
  text = response.text,
  segments = {
    {
      type = "word",
      text = "言葉",
      entries = {
        { headword = "言葉", partsOfSpeech = {}, senses = { { false } } },
      },
    },
  },
}
assert(not core.validate_response(invalid_gloss, response.text))

print("10ten mpv core tests passed")
require("mp").commandv("quit", "0")
