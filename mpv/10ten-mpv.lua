local mp = require("mp")
local msg = require("mp.msg")
local options = require("mp.options")

local source_path = debug.getinfo(1, "S").source:gsub("^@", "")
local script_directory = source_path:match("^(.*)/[^/]+$") or "."
local core = dofile(script_directory .. "/10ten-mpv-core.lua")

local config = {
  python_path = "/usr/bin/python3",
  hotkey = "Ctrl+d",
}
options.read_options(config, "10ten-mpv")

local client_path = script_directory .. "/../desktop/10ten-lookup.py"
local popup_request
local paused_by_script = false

local function native_property(name)
  local ok, value = pcall(mp.get_property_native, name)
  return ok and value or nil
end

local function resume_if_paused_by_script()
  -- Leave playback alone if the user already unpaused it themselves.
  if paused_by_script and native_property("pause") == true then
    mp.set_property_native("pause", false)
  end
  paused_by_script = false
end

local function open_popup()
  if popup_request then
    return
  end

  local text = core.normalize_subtitle(native_property("sub-text") or "")
  if text == "" then
    mp.osd_message("No text subtitle is currently visible.", 3)
    return
  end
  local ass_text = core.normalize_subtitle(
    native_property("sub-text/ass") or native_property("sub-text-ass") or ""
  )

  paused_by_script = native_property("pause") ~= true
  if paused_by_script then
    mp.set_property_native("pause", true)
  end

  local args = { config.python_path, client_path, "--text", text }
  if ass_text ~= "" then
    args[#args + 1] = "--ass-text"
    args[#args + 1] = ass_text
  end

  popup_request = mp.command_native_async({
    name = "subprocess",
    playback_only = false,
    capture_stderr = true,
    args = args,
  }, function(success, result, error)
    popup_request = nil
    resume_if_paused_by_script()

    local stderr = result and result.stderr or ""
    -- The client reports lookup errors in its own window, so a non-zero exit
    -- only counts as a failure when it also wrote to stderr (e.g. a traceback).
    if not success or not result or (result.status ~= 0 and stderr ~= "") then
      msg.warn(error or (stderr ~= "" and stderr) or "10ten popup failed to start")
      mp.osd_message("10ten: could not open the lookup popup (see mpv log).", 4)
    end
  end)
end

mp.add_key_binding(config.hotkey, "10ten-mpv-open", open_popup)
