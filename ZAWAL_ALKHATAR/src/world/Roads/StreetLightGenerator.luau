--!strict
-- مواقع الإنارة وخطوط المسارات تُحسب من الشوارع الحقيقية، وتُبنى حول اللاعب فقط (وعند البناء قرب البيت).
local RoadNetworkOffset = 3.2

local StreetLightGenerator = {}

export type Item = { kind: "lamp" | "dash" | "palm", frame: CFrame, twin: boolean, length: number }

-- عناصر الشارع المتكررة لمقطع واحد، حتمية ولا تعتمد على العشوائية.
function StreetLightGenerator.itemsFor(road: any, class: any): { Item }
	local items: { Item } = {}
	if road.bus or road.layer ~= 0 then
		return items
	end
	local lampEvery = if class.rank >= 6 then 128 elseif class.rank >= 3 then 118 else 100
	local travelled = lampEvery / 2
	local dash = 20
	local side = 1
	for index = 2, #road.points do
		local a, c = road.points[index - 1], road.points[index]
		local span = c - a
		local length = span.Magnitude
		if length > 0.5 and math.abs(a.Y) < 0.05 and math.abs(c.Y) < 0.05 then
			local frame = CFrame.lookAt(a, c)
			if class.lit then
				while travelled <= length do
					if travelled > 26 and length - travelled > 26 then
						table.insert(items :: { any }, {
							kind = "lamp",
							frame = frame
								* CFrame.new(side * (road.width / 2 + RoadNetworkOffset), 0.5, -travelled)
								* CFrame.Angles(0, if side > 0 then math.rad(90) else math.rad(-90), 0),
							twin = class.rank >= 6,
							length = 0,
						})
						if class.rank >= 6 and road.oneway and travelled + 60 < length then
							table.insert(items :: { any }, {
								kind = "palm",
								frame = frame * CFrame.new(-road.width / 2 - 4, 0.5, -travelled - 60),
								twin = false,
								length = 0,
							})
						end
						if class.rank < 6 then
							side = -side
						end
					end
					travelled += lampEvery
				end
				travelled -= length
			end
			if class.marked then
				local lanes = if road.oneway
					then math.max(1, math.floor(road.width / (class.laneWidth / 0.28) + 0.15))
					else 2
				local spacing = road.width / lanes
				while dash <= length - 6 do
					if dash > 24 and length - dash > 24 then
						for lane = 1, lanes - 1 do
							table.insert(items :: { any }, {
								kind = "dash",
								frame = frame * CFrame.new(-road.width / 2 + lane * spacing, 0.13, -dash),
								twin = false,
								length = 11,
							})
						end
					end
					dash += 43
				end
				dash -= length
				if dash < 0 then
					dash = 20
				end
			end
		end
	end
	return items
end

function StreetLightGenerator.lamp(b: any, frame: CFrame, tall: boolean)
	local h = if tall then 34 else 25
	local g = b:Group("StreetLight", frame)
	local steel = Color3.fromRGB(128, 130, 132)
	g:Cylinder("Base", 1.6, 1, Vector3.new(0, 0.5, 0), Color3.fromRGB(110, 108, 104), Enum.Material.Concrete)
	g:Cylinder("Pole", 0.7, h, Vector3.new(0, h / 2, 0), steel, Enum.Material.Metal)
	-- +X يشير إلى الشارع بعد تدوير الإطار
	g:Part(
		"Arm",
		Vector3.new(0.35, 0.35, 8),
		CFrame.new(0, h - 0.2, -3.6) * CFrame.Angles(math.rad(6), 0, 0),
		steel,
		Enum.Material.Metal,
		{ collide = false }
	)
	local head = g:Part(
		"Lamp",
		Vector3.new(1.1, 0.35, 3),
		Vector3.new(0, h + 0.1, -7.6),
		Color3.fromRGB(230, 226, 214),
		Enum.Material.SmoothPlastic,
		{ collide = false, shadow = false, tags = { "StreetLight" } }
	)
	b:Light(head, "SpotLight", 52, 2.2, Color3.fromRGB(255, 214, 158), false, 120)
	return g.Parent
end

return StreetLightGenerator
