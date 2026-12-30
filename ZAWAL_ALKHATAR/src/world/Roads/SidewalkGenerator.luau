--!strict
-- أرصفة جانبية قُصّت مسبقًا عند التقاطعات حتى لا تقطع الأسفلت.
local Palette = require(script.Parent.Parent.Palette)

local SidewalkGenerator = {}

function SidewalkGenerator.build(b: any, strips: { string }, studs: number, height: number): number
	local groups: { [string]: any } = {}
	local count = 0
	for _, chunk in strips do
		for row in string.gmatch(chunk, "[^;]+") do
			local v = string.split(row, ",")
			local a = Vector3.new((tonumber(v[1]) :: number) * studs, 0, (tonumber(v[2]) :: number) * studs)
			local c = Vector3.new((tonumber(v[3]) :: number) * studs, 0, (tonumber(v[4]) :: number) * studs)
			local width = (tonumber(v[5]) :: number) * studs
			local length = (c - a).Magnitude
			local pieces = math.max(1, math.ceil(length / 600))
			for piece = 1, pieces do
				local p, q = a:Lerp(c, (piece - 1) / pieces), a:Lerp(c, piece / pieces)
				local key = `S_{math.floor(p.X / 1024)}_{math.floor(p.Z / 1024)}`
				if not groups[key] then
					groups[key] = b:Group(key)
				end
				groups[key]:Part(
					"Sidewalk",
					Vector3.new(width, 1, (q - p).Magnitude),
					CFrame.lookAt(p:Lerp(q, 0.5), q) * CFrame.new(0, height - 0.5, 0),
					Palette.Sidewalk,
					Enum.Material.Pavement,
					{ shadow = false }
				)
				count += 1
			end
		end
	end
	return count
end

return SidewalkGenerator
