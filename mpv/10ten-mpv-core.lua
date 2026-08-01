local M = {}

local function is_non_empty_string(value)
  return type(value) == "string" and value ~= ""
end

local function is_array(value)
  return type(value) == "table"
end

function M.normalize_subtitle(text)
  if type(text) ~= "string" then
    return ""
  end
  return text:gsub("\r\n", "\n"):gsub("\r", "\n"):gsub("^%s+", ""):gsub("%s+$", "")
end

function M.escape_ass(text)
  local escaped = tostring(text or "")
  escaped = escaped:gsub("\\", "\\\\")
  escaped = escaped:gsub("{", "\\{"):gsub("}", "\\}")
  escaped = escaped:gsub("\r\n", "\n"):gsub("\r", "\n")
  return escaped:gsub("\n", "\\N")
end

function M.validate_response(response, expected_text)
  if type(response) ~= "table" or response.schemaVersion ~= 1 or response.ok ~= true
    or response.text ~= expected_text or not is_array(response.segments) then
    return false
  end

  for _, segment in ipairs(response.segments) do
    if type(segment) ~= "table" or not is_non_empty_string(segment.text) then
      return false
    end
    if segment.type == "word" then
      if not is_array(segment.entries) or #segment.entries == 0 then
        return false
      end
      for _, entry in ipairs(segment.entries) do
        if type(entry) ~= "table" or not is_non_empty_string(entry.headword)
          or not is_array(entry.partsOfSpeech) or not is_array(entry.senses) then
          return false
        end
        if entry.reading ~= nil and not is_non_empty_string(entry.reading) then
          return false
        end
        if entry.hanViet ~= nil and not is_non_empty_string(entry.hanViet) then
          return false
        end
        if entry.kanji ~= nil and not is_non_empty_string(entry.kanji) then
          return false
        end
        for _, part_of_speech in ipairs(entry.partsOfSpeech) do
          if not is_non_empty_string(part_of_speech) then
            return false
          end
        end
        for _, sense in ipairs(entry.senses) do
          if not is_array(sense) or #sense == 0 then
            return false
          end
          for _, gloss in ipairs(sense) do
            if not is_non_empty_string(gloss) then
              return false
            end
          end
        end
      end
    elseif segment.type ~= "text" then
      return false
    end
  end

  return true
end

function M.word_count(response)
  local count = 0
  for _, segment in ipairs(response.segments or {}) do
    if segment.type == "word" then
      count = count + 1
    end
  end
  return count
end

function M.word_at(response, word_index)
  local count = 0
  for _, segment in ipairs(response.segments or {}) do
    if segment.type == "word" then
      count = count + 1
      if count == word_index then
        return segment
      end
    end
  end
  return nil
end

function M.render_subtitle(response, selected_word_index)
  local parts = {}
  local word_index = 0

  for _, segment in ipairs(response.segments or {}) do
    if segment.type == "word" then
      word_index = word_index + 1
      if word_index == selected_word_index then
        parts[#parts + 1] = "{\\c&H4FD9FF&\\b1}"
      else
        parts[#parts + 1] = "{\\c&HFFFFFF&\\b0}"
      end
    end
    parts[#parts + 1] = M.escape_ass(segment.text)
  end

  parts[#parts + 1] = "{\\c&HFFFFFF&\\b0}"
  return table.concat(parts)
end

function M.entry_lines(entry, expanded, max_lines)
  max_lines = math.max(3, tonumber(max_lines) or 12)
  local lines = {}
  local reading = is_non_empty_string(entry.reading) and ("  [" .. entry.reading .. "]") or ""
  lines[#lines + 1] = entry.headword .. reading

  if is_non_empty_string(entry.hanViet) then
    lines[#lines + 1] = "Hán Việt: " .. entry.hanViet
  end

  if #entry.partsOfSpeech > 0 then
    lines[#lines + 1] = table.concat(entry.partsOfSpeech, ", ")
  end

  local sense_limit = expanded and #entry.senses or math.min(3, #entry.senses)
  for index = 1, sense_limit do
    if #lines >= max_lines then
      break
    end
    lines[#lines + 1] = tostring(index) .. ". " .. table.concat(entry.senses[index], "; ")
  end

  if not expanded and #entry.senses > sense_limit and #lines < max_lines then
    lines[#lines + 1] = "..."
  end

  return lines
end

function M.entry_scope(entry)
  return is_non_empty_string(entry.kanji) and ("Kanji " .. entry.kanji) or "Word"
end

return M
