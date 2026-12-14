local M = {}

function M.normalize_subtitle(text)
  if type(text) ~= "string" then
    return ""
  end
  return text:gsub("\r\n", "\n"):gsub("\r", "\n"):gsub("^%s+", ""):gsub("%s+$", "")
end

return M
