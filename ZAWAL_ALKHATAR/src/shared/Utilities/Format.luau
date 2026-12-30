--!strict
-- تنسيق الأرقام والوقت بالعربية.

local Format = {}

local DIGITS = {
	["0"] = "٠",
	["1"] = "١",
	["2"] = "٢",
	["3"] = "٣",
	["4"] = "٤",
	["5"] = "٥",
	["6"] = "٦",
	["7"] = "٧",
	["8"] = "٨",
	["9"] = "٩",
}

function Format.arabicDigits(text: string): string
	return (string.gsub(text, "%d", DIGITS))
end

function Format.number(value: number): string
	local rounded = math.floor(math.abs(value) + 0.5)
	local text = tostring(rounded)
	local grouped = string.reverse((string.gsub(string.reverse(text), "(%d%d%d)", "%1,")))
	grouped = string.gsub(grouped, "^,", "")
	return Format.arabicDigits((if value < 0 then "-" else "") .. grouped)
end

function Format.money(value: number): string
	return Format.number(value) .. " ريال"
end

function Format.clock(hours: number): string
	local total = math.floor((hours % 24) * 60 + 0.5) % 1440
	local hour, minute = total // 60, total % 60
	local suffix = if hour < 12 then "ص" else "م"
	local display = hour % 12
	if display == 0 then
		display = 12
	end
	return Format.arabicDigits(string.format("%d:%02d", display, minute)) .. " " .. suffix
end

function Format.percent(value: number): string
	return Format.arabicDigits(tostring(math.floor(value + 0.5))) .. "٪"
end

-- مسافة بوحدات Roblox (0.28 متر) إلى نص: "٤٢٠ م" أو "١.٣ كم".
function Format.distance(studs: number): string
	local meters = studs * 0.28
	return Format.arabicDigits(
		if meters >= 1000 then string.format("%.1f كم", meters / 1000) else string.format("%d م", meters)
	)
end

return Format
