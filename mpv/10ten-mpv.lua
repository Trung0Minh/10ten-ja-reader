local mp = require("mp")
local msg = require("mp.msg")
local options = require("mp.options")
local utils = require("mp.utils")

local source_path = debug.getinfo(1, "S").source:gsub("^@", "")
local script_directory = source_path:match("^(.*)/[^/]+$") or "."
local core = dofile(script_directory .. "/10ten-mpv-core.lua")

local config = {
  node_path = "node",
  hotkey = "Ctrl+d",
  close_key = "ESC",
  word_prev_key = "LEFT",
  word_next_key = "RIGHT",
  entry_prev_key = "UP",
  entry_next_key = "DOWN",
  expand_key = "ENTER",
  font_size = 28,
  max_lines = 12,
  margin = 60,
}
options.read_options(config, "10ten-mpv")

local lookup_path = script_directory .. "/../dist-mpv/lookup.cjs"
local data_directory = script_directory .. "/../data"
local overlay = mp.create_osd_overlay("ass-events")
local cache = {}
local current_text = ""
local current_ass_text = ""
local response
local word_index = 1
local entry_index = 1
local expanded = false
local overlay_open = false
local paused_by_script = false
local async_request
local request_generation = 0
local transient_timer

local function native_property(name)
  local ok, value = pcall(mp.get_property_native, name)
  return ok and value or nil
end

local function render_box(title, subtitle, lines, footer)
  local margin = math.max(0, tonumber(config.margin) or 60)
  local font_size = math.max(16, tonumber(config.font_size) or 28)
  local body_size = math.max(16, font_size - 3)
  local footer_size = math.max(14, font_size - 9)
  local data = table.concat({
    "{\\an7\\q2\\pos(" .. margin .. "," .. margin .. ")\\fs" .. font_size,
    "\\bord3\\shad2\\3c&H101820&\\4c&H000000&\\c&HFFFFFF&\\b1}",
    core.escape_ass(title),
    "\\N{\\fs" .. body_size .. "\\b0}",
    subtitle or "",
    "\\N\\N",
  }, "")

  for index, line in ipairs(lines) do
    data = data .. core.escape_ass(line)
    if index < #lines then
      data = data .. "\\N"
    end
  end

  if footer then
    data = data .. "\\N\\N{\\fs" .. footer_size .. "\\c&HBBBBBB&}" .. core.escape_ass(footer)
  end

  overlay.data = data
  overlay:update()
end

local function show_transient(message)
  if transient_timer then
    transient_timer:kill()
  end
  render_box("10ten Japanese Reader", "", { message }, nil)
  transient_timer = mp.add_timeout(3, function()
    overlay:remove()
    transient_timer = nil
  end)
end

local function render_current()
  if not response then
    render_box("10ten Japanese Reader", core.escape_ass(current_text), { "Loading dictionary..." }, nil)
    return
  end

  local word_count = core.word_count(response)
  if word_count == 0 then
    render_box(
      "10ten Japanese Reader",
      core.escape_ass(response.text),
      { "No dictionary words were found in this subtitle." },
      "Esc: close"
    )
    return
  end

  word_index = math.max(1, math.min(word_index, word_count))
  local word = core.word_at(response, word_index)
  entry_index = math.max(1, math.min(entry_index, #word.entries))
  local entry = word.entries[entry_index]
  local title = string.format(
    "10ten  |  %s  |  Word %d/%d  |  Entry %d/%d",
    core.entry_scope(entry),
    word_index,
    word_count,
    entry_index,
    #word.entries
  )
  local footer = "Left/right: word  |  Up/down: entry  |  Enter: details  |  Esc: close"
  render_box(
    title,
    core.render_subtitle(response, word_index),
    core.entry_lines(entry, expanded, config.max_lines),
    footer
  )
end

local function remove_overlay_bindings()
  for _, name in ipairs({
    "10ten-mpv-close",
    "10ten-mpv-word-prev",
    "10ten-mpv-word-next",
    "10ten-mpv-entry-prev",
    "10ten-mpv-entry-next",
    "10ten-mpv-expand",
  }) do
    mp.remove_key_binding(name)
  end
end

local function close_overlay()
  request_generation = request_generation + 1
  if async_request then
    mp.abort_async_command(async_request)
    async_request = nil
  end
  remove_overlay_bindings()
  overlay:remove()
  overlay_open = false
  response = nil
  if paused_by_script then
    mp.set_property_native("pause", false)
    paused_by_script = false
  end
end

local function add_overlay_bindings()
  mp.add_forced_key_binding(config.close_key, "10ten-mpv-close", close_overlay)
  mp.add_forced_key_binding(config.word_prev_key, "10ten-mpv-word-prev", function()
    word_index = math.max(1, word_index - 1)
    entry_index = 1
    expanded = false
    render_current()
  end)
  mp.add_forced_key_binding(config.word_next_key, "10ten-mpv-word-next", function()
    word_index = math.min(core.word_count(response or {}), word_index + 1)
    entry_index = 1
    expanded = false
    render_current()
  end)
  mp.add_forced_key_binding(config.entry_prev_key, "10ten-mpv-entry-prev", function()
    entry_index = math.max(1, entry_index - 1)
    expanded = false
    render_current()
  end)
  mp.add_forced_key_binding(config.entry_next_key, "10ten-mpv-entry-next", function()
    local word = response and core.word_at(response, word_index)
    if word then
      entry_index = math.min(#word.entries, entry_index + 1)
    end
    expanded = false
    render_current()
  end)
  mp.add_forced_key_binding(config.expand_key, "10ten-mpv-expand", function()
    expanded = not expanded
    render_current()
  end)
end

local function open_overlay()
  current_text = core.normalize_subtitle(native_property("sub-text") or "")
  current_ass_text = core.normalize_subtitle(native_property("sub-text-ass") or "")
  if current_text == "" then
    show_transient("No text subtitle is currently visible.")
    return
  end

  if not overlay_open then
    overlay_open = true
    paused_by_script = native_property("pause") ~= true
    if paused_by_script then
      mp.set_property_native("pause", true)
    end
    add_overlay_bindings()
  end

  word_index = 1
  entry_index = 1
  expanded = false
  local cache_key = current_text .. string.char(31) .. current_ass_text
  response = cache[cache_key]
  if response then
    render_current()
    return
  end

  if async_request then
    mp.abort_async_command(async_request)
    async_request = nil
  end
  render_current()
  request_generation = request_generation + 1
  local generation = request_generation
  local request = utils.format_json({
    schemaVersion = 1,
    text = current_text,
    assText = current_ass_text,
  })
  local request_handle
  request_handle = mp.command_native_async({
    name = "subprocess",
    playback_only = false,
    capture_stdout = true,
    capture_stderr = true,
    stdin_data = request,
    args = { config.node_path, lookup_path, "--data-dir", data_directory },
  }, function(success, result, error)
    if generation ~= request_generation or not overlay_open then
      return
    end
    if async_request == request_handle then
      async_request = nil
    end
    if not success or not result or result.status ~= 0 then
      msg.warn(error or (result and result.stderr) or "10ten lookup failed")
      render_box("10ten Japanese Reader", core.escape_ass(current_text), { "Dictionary lookup failed." }, "Esc: close")
      return
    end

    local parsed = utils.parse_json(result.stdout or "")
    if not core.validate_response(parsed, current_text) then
      render_box("10ten Japanese Reader", core.escape_ass(current_text), { "The lookup process returned invalid data." }, "Esc: close")
      return
    end

    response = parsed
    cache[cache_key] = parsed
    render_current()
  end)
  async_request = request_handle
end

local function reset()
  cache = {}
  current_text = ""
  current_ass_text = ""
  if overlay_open then
    close_overlay()
  end
end

mp.observe_property("sub-text", "string", function(_, value)
  current_text = core.normalize_subtitle(value or "")
end)
mp.observe_property("path", "string", reset)
mp.observe_property("sid", "native", reset)
mp.add_key_binding(config.hotkey, "10ten-mpv-open", open_overlay)
