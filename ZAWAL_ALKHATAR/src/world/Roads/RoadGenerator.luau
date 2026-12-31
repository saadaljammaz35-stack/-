--!strict
-- يبني أسفلت الحزم من الإحداثيات الحقيقية: قطعة لكل مقطع بين نقطتين متتاليتين، وقرص عند كل انحناء.
-- لا يضيف أي شارع ولا يحرك أي نقطة. الأسطح على مستويات متقاربة حسب أهمية الشارع لمنع الوميض.

local Palette = require(script.Parent.Parent.Palette)

local RoadGenerator = {}

local MAX_LENGTH = 512
local THICKNESS = 1

function RoadGenerator.surfaceOffset(rank: number): number
	return rank * 0.012
end

-- أسفلت الشوارع الرئيسية أغمق، وشوارع الحارة باهتة من الشمس والغبار كما في الواقع.
function RoadGenerator.color(rank: number): Color3
	return if rank >= 6 then Palette.Asphalt elseif rank >= 2 then Palette.AsphaltOld else Palette.AsphaltDusty
end

local function folderFor(b: any, cells: { [string]: any }, point: Vector3): any
	-- مجموعات مكانية حتى يسهل التعديل اليدوي في Studio.
	local key = `R_{math.floor(point.X / 1024)}_{math.floor(point.Z / 1024)}`
	if not cells[key] then
		cells[key] = b:Group(key)
	end
	return cells[key]
end

function RoadGenerator.build(b: any, mapData: any): { segments: number, joints: number }
	local cells = {}
	local segments, joints = 0, 0
	local vertex: { [string]: { width: number, rank: number, position: Vector3, uses: number, bend: boolean } } =
		{}
	for _, road in mapData.Roads do
		local rank = mapData.RoadClasses[road.class].rank
		local lift = RoadGenerator.surfaceOffset(rank)
		for index, point in road.points do
			local key = string.format("%.2f,%.2f", point.X, point.Z)
			local entry = vertex[key]
			if not entry then
				entry = { width = 0, rank = rank, position = point, uses = 0, bend = false }
				vertex[key] = entry
			end
			local isEnd = index == 1 or index == #road.points
			entry.uses += 1
			if isEnd then
				entry.bend = true
				entry.width = math.max(entry.width, road.width)
				entry.rank = math.min(entry.rank, rank)
			else
				local d1 = (point - road.points[index - 1]).Unit
				local d2 = (road.points[index + 1] - point).Unit
				if d1:Dot(d2) < 0.9985 then
					entry.bend = true
					entry.width = math.max(entry.width, road.width)
				end
			end
			if index > 1 then
				local from = road.points[index - 1]
				local span = point - from
				local pieces = math.max(1, math.ceil(span.Magnitude / MAX_LENGTH))
				local sloped = math.abs(span.Y) > 0.01
				for piece = 1, pieces do
					local a, c = from + span * ((piece - 1) / pieces), from + span * (piece / pieces)
					local frame = CFrame.lookAt(a:Lerp(c, 0.5), c)
					local group = folderFor(b, cells, frame.Position)
					local part = group:Part(
						road.name or road.class,
						Vector3.new(road.width, THICKNESS, (c - a).Magnitude + (if sloped then 0.6 else 0)),
						frame * CFrame.new(0, lift - THICKNESS / 2, 0),
						RoadGenerator.color(rank),
						Enum.Material.Asphalt,
						{ shadow = false }
					)
					part:SetAttribute("Way", road.index)
					segments += 1
				end
			end
		end
	end
	for _, entry in vertex do
		if entry.bend and entry.width > 0 then
			local lift = RoadGenerator.surfaceOffset(entry.rank) - 0.006
			folderFor(b, cells, entry.position):Cylinder(
				"Joint",
				entry.width,
				THICKNESS,
				entry.position + Vector3.new(0, lift - THICKNESS / 2, 0),
				RoadGenerator.color(entry.rank),
				Enum.Material.Asphalt,
				{ shadow = false }
			)
			joints += 1
		end
	end
	return { segments = segments, joints = joints }
end

-- جدران الأنفاق ومنحدراتها، وحواجز الجسور وأعمدتها.
function RoadGenerator.structures(b: any, mapData: any)
	local group = b:Group("TunnelsAndBridges")
	for _, road in mapData.Roads do
		for index = 2, #road.points do
			local a, c = road.points[index - 1], road.points[index]
			local low, high = math.min(a.Y, c.Y), math.max(a.Y, c.Y)
			if low < -0.05 or high > 0.05 then
				local length = (c - a).Magnitude
				local pieces = math.max(1, math.ceil(length / 180))
				for piece = 1, pieces do
					local p, q = a:Lerp(c, (piece - 1) / pieces), a:Lerp(c, piece / pieces)
					local flatFrame = CFrame.lookAt(
						Vector3.new((p.X + q.X) / 2, 0, (p.Z + q.Z) / 2),
						Vector3.new(q.X, 0, q.Z) + (q - p) * Vector3.new(1, 0, 1)
					)
					local span = ((q - p) * Vector3.new(1, 0, 1)).Magnitude + 0.4
					for _, side in { -1, 1 } do
						if high <= 0.05 then
							local bottom = math.min(p.Y, q.Y) - 1.5
							local top = if road.layer < 0 then -0.2 else 2.6
							group:Part(
								"RetainingWall",
								Vector3.new(1.6, top - bottom, span),
								flatFrame * CFrame.new(side * (road.width / 2 + 0.8), (top + bottom) / 2, 0),
								Palette.Concrete,
								Enum.Material.Concrete
							)
							if road.layer < 0 then
								local lamp = group:Part(
									"TunnelLamp",
									Vector3.new(0.3, 0.6, 10),
									flatFrame * CFrame.new(side * (road.width / 2 - 0.2), -5, 0),
									Color3.fromRGB(255, 226, 170),
									Enum.Material.Neon,
									{ collide = false, shadow = false, tags = { "StreetLight" } }
								)
								lamp:SetAttribute("Always", true)
								b:Light(lamp, "PointLight", 34, 1.4, Color3.fromRGB(255, 214, 150))
							end
						else
							local frame = CFrame.lookAt(p:Lerp(q, 0.5), q)
							group:Part(
								"Parapet",
								Vector3.new(1, 3.4, (q - p).Magnitude + 0.4),
								frame * CFrame.new(side * (road.width / 2 + 0.3), 1.2, 0),
								Palette.Concrete,
								Enum.Material.Concrete
							)
						end
					end
					if high > 0.05 then
						local frame = CFrame.lookAt(p:Lerp(q, 0.5), q)
						group:Part(
							"Deck",
							Vector3.new(road.width + 2, 2.4, (q - p).Magnitude + 0.4),
							frame * CFrame.new(0, -2.1, 0),
							Palette.Concrete,
							Enum.Material.Concrete
						)
						local y = (p.Y + q.Y) / 2
						if y > 9 then
							group:Cylinder(
								"Pier",
								6,
								y - 3,
								Vector3.new(flatFrame.X, (y - 3) / 2, flatFrame.Z),
								Palette.Concrete,
								Enum.Material.Concrete
							)
						end
					end
				end
			end
		end
	end
end

return RoadGenerator
