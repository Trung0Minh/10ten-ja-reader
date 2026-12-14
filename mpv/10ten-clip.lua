local mp = require('mp')
local utils = require('mp.utils')
local options = require('mp.options')
local directory = debug.getinfo(1, 'S').source:gsub('^@', ''):match('^(.*)/')
local config = { hotkey = 'Ctrl+Shift+x', output_dir = '~/Videos/Clips', python_path = 'python3' }
options.read_options(config, '10ten-clip')
local start_time, end_time, source
local busy = false
local function stamp(t)
    return string.format('%02d:%02d:%06.3f', math.floor(t / 3600), math.floor(t / 60) % 60, t % 60)
end
local function clear()
    start_time, end_time, source = nil, nil, nil
    for _, key in ipairs({'cancel', 'subs', 'plain'}) do mp.remove_key_binding('10ten-clip-' .. key) end
    mp.osd_message('')
end
local function selected(kind)
    for _, track in ipairs(mp.get_property_native('track-list', {})) do
        if track.type == kind and track.selected then return track end
    end
end
local function export(subtitles)
    if busy or not end_time then return end
    local sub = selected('sub')
    if subtitles and not sub then
        mp.osd_message('Select a subtitle track first, then press S.', 5)
        return
    end
    local request = {
        path = source, start = start_time, finish = end_time,
        output = mp.command_native({'expand-path', config.output_dir}),
        video = selected('video'), audio = selected('audio'),
        subtitle = subtitles and sub or nil,
        sub_delay = mp.get_property_number('sub-delay', 0),
    }
    clear()
    busy = true
    mp.osd_message('Exporting clip in background...', 5)
    mp.command_native_async({
        name = 'subprocess', playback_only = false, capture_stdout = true, capture_stderr = true,
        args = {config.python_path, directory .. '/export-clip.py'},
        stdin_data = utils.format_json(request),
    }, function(success, result, error)
        busy = false
        if success and result.status == 0 then
            mp.osd_message('Clip saved: ' .. result.stdout, 12)
        else
            local detail = result and result.stderr or error or 'Unknown error'
            mp.msg.error(detail)
            mp.osd_message('Clip export failed: ' .. detail:sub(-600), 12)
        end
    end)
end
local function mark()
    if busy then mp.osd_message('A clip is still exporting.', 3); return end
    if end_time then
        mp.osd_message('S: with subtitles | N: no subtitles | Esc: cancel', 30)
        return
    end
    local position = mp.get_property_number('time-pos')
    local path = mp.get_property('path')
    if not position or not path then return end
    if not start_time then
        source = utils.join_path(mp.get_property('working-directory'), path)
        start_time = position
        mp.add_forced_key_binding('ESC', '10ten-clip-cancel', clear)
        mp.osd_message('Clip start: ' .. stamp(position) .. '\nPress ' .. config.hotkey .. ' again for end; Esc cancels.', 5)
    elseif position <= start_time then
        mp.osd_message('End must be after start. Seek forward and mark again.', 5)
    else
        end_time = position
        mp.add_forced_key_binding('s', '10ten-clip-subs', function() export(true) end)
        mp.add_forced_key_binding('n', '10ten-clip-plain', function() export(false) end)
        mp.osd_message('Clip: ' .. stamp(start_time) .. ' - ' .. stamp(end_time)
            .. '\nS: with subtitles | N: no subtitles | Esc: cancel', 60)
    end
end
mp.add_key_binding(config.hotkey, '10ten-clip-mark', mark)
mp.register_event('start-file', clear)
