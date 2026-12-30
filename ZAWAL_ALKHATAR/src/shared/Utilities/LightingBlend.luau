--!strict
-- مزج مفاتيح الإضاءة بين فترتين مع الالتفاف عند منتصف الليل.

local LightingBlend = {}

function LightingBlend.at(keys: { any }, clock: number): (any, string)
	local count = #keys
	local a, b = keys[count], keys[1]
	for index = 1, count do
		if keys[index].clock > clock then
			b = keys[index]
			a = keys[if index == 1 then count else index - 1]
			break
		end
	end
	local span = (b.clock - a.clock) % 24
	local t = if span == 0 then 0 else ((clock - a.clock) % 24) / span
	t = t * t * (3 - 2 * t)
	local result = {}
	for name, value in a do
		local other = b[name]
		if type(value) == "number" and name ~= "clock" then
			result[name] = value + (other - value) * t
		elseif typeof(value) == "Color3" then
			result[name] = (value :: any):Lerp(other, t)
		end
	end
	return result, if t < 0.5 then a.name else b.name
end

return LightingBlend
