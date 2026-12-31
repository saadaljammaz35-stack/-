--!strict
-- الأرصفة: أشرطة مستقيمة مقصوصة عند التقاطعات (تُبنى مع العالم)، وحجر الرصيف والزوايا المنحنية (تُبنى حول اللاعب).
local Palette = require(script.Parent.Parent.Palette)
local RoadGenerator = require(script.Parent.RoadGenerator)

local SidewalkGenerator = {}
local KERB = 0.55
local KERB_TOP = 0.58
local PIECE = 84

export type Kerb = { kind: string, frame: CFrame, length: number, side: number }

function SidewalkGenerator.build(b: any, walks: { any }, height: number): number
	local groups: { [string]: any } = {}
	local count = 0
	for _, walk in walks do
		local length = (walk.to - walk.from).Magnitude
		local pieces = math.max(1, math.ceil(length / 600))
		for piece = 1, pieces do
			local p = walk.from:Lerp(walk.to, (piece - 1) / pieces)
			local q = walk.from:Lerp(walk.to, piece / pieces)
			local key = `S_{math.floor(p.X / 1024)}_{math.floor(p.Z / 1024)}`
			if not groups[key] then
				groups[key] = b:Group(key)
			end
			groups[key]:Part(
				"Sidewalk",
				Vector3.new(walk.width, 1, (q - p).Magnitude),
				CFrame.lookAt(p:Lerp(q, 0.5), q) * CFrame.new(0, height - 0.5, 0),
				Palette.Sidewalk,
				Enum.Material.Pavement,
				{ shadow = false }
			)
			count += 1
		end
	end
	return count
end

-- قطع حجر الرصيف على جهة الشارع من كل شريط.
function SidewalkGenerator.kerbs(walks: { any }): { Kerb }
	local items: { Kerb } = {}
	for _, walk in walks do
		local length = (walk.to - walk.from).Magnitude
		local pieces = math.max(1, math.ceil(length / PIECE))
		for _, side in { 1, -1 } do
			if walk.kerb == "b" or (walk.kerb == "r") == (side == 1) and walk.kerb ~= "" then
				for piece = 1, pieces do
					local p = walk.from:Lerp(walk.to, (piece - 1) / pieces)
					local q = walk.from:Lerp(walk.to, piece / pieces)
					table.insert(items, {
						kind = "kerb",
						frame = CFrame.lookAt(p:Lerp(q, 0.5), q)
							* CFrame.new(side * (walk.width / 2 - KERB / 2 + 0.06), 0, 0),
						length = (q - p).Magnitude,
						side = side,
					})
				end
			end
		end
	end
	return items
end

function SidewalkGenerator.kerb(b: any, item: Kerb)
	b:Part(
		"Kerb",
		Vector3.new(KERB, 1, item.length),
		item.frame * CFrame.new(0, KERB_TOP - 0.5, 0),
		Palette.Kerb,
		Enum.Material.Concrete,
		{ shadow = false }
	)
	-- غبار الرمل المتجمع بمحاذاة الرصيف
	b:Part(
		"GutterDust",
		Vector3.new(1.5, 0.05, item.length),
		item.frame * CFrame.new(item.side * (KERB / 2 + 0.7), 0.1, 0),
		Palette.Sand,
		Enum.Material.Sand,
		{ collide = false, shadow = false, transparency = 0.62, query = false }
	)
end

-- زاوية التقاطع: أسفلت يملأ الركن، ثم حجر رصيف ورصيف على المنحنى.
function SidewalkGenerator.corner(b: any, corner: any, height: number)
	local lift = RoadGenerator.surfaceOffset(corner.rank) - 0.004
	b:Part(
		"CornerAsphalt",
		corner.size,
		corner.frame * CFrame.new(0, lift - 0.5, 0),
		RoadGenerator.color(corner.rank),
		Enum.Material.Asphalt,
		{ shadow = false }
	)
	local painted = corner.rank >= 6 or corner.walk > 8
	for index = 2, #corner.points do
		local p, q = corner.points[index - 1], corner.points[index]
		local frame = CFrame.lookAt(p:Lerp(q, 0.5), q)
		local length = (q - p).Magnitude
		if corner.walk > 1 then
			b:Part(
				"CornerWalk",
				Vector3.new(corner.walk, 1, length + corner.walk * 0.52),
				frame * CFrame.new(-corner.walk / 2, height - 0.492, 0),
				Palette.Sidewalk,
				Enum.Material.Pavement,
				{ shadow = false }
			)
		end
		b:Part(
			"CornerKerb",
			Vector3.new(KERB, 1, length + 0.16),
			frame * CFrame.new(-KERB / 2 + 0.06, KERB_TOP - 0.49, 0),
			if painted then (if index % 2 == 0 then Palette.RoadYellow else Palette.Black) else Palette.Kerb,
			Enum.Material.Concrete,
			{ shadow = false }
		)
	end
end

return SidewalkGenerator
