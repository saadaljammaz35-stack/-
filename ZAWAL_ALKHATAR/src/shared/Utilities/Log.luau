--!strict
-- سجل موحد مع احتفاظ بآخر الرسائل لعرضها في أدوات التطوير.

local Log = {}

Log.Recent = {} :: { string }
Log.WarningCount = 0

local function push(level: string, scope: string, message: string)
	local line = `[{level}][{scope}] {message}`
	table.insert(Log.Recent, line)
	if #Log.Recent > 200 then
		table.remove(Log.Recent, 1)
	end
	return line
end

function Log.info(scope: string, message: string)
	print(push("INFO", scope, message))
end

function Log.warn(scope: string, message: string)
	Log.WarningCount += 1
	warn(push("WARN", scope, message))
end

return Log
