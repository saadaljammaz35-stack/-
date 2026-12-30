--!strict
-- عمائر سكنية وتجارية وبيوت شعبية. نفس درجات التفصيل 1..3.
local Palette = require(script.Parent.Parent.Palette)

local ApartmentGenerator = {}
local M = Enum.Material

local function pick(list: { any }, n: number): any
	return list[n % #list + 1]
end

function ApartmentGenerator.build(
	b: any,
	lot: any,
	detail: number,
	options: { floors: number?, shops: boolean? }?
)
	local o = options or {} :: any
	local W, D = lot.size.X, lot.size.Z
	local rng = Random.new(lot.variant * 104729 + 7)
	local wall, accent, trim =
		pick(Palette.Walls, rng:NextInteger(0, 60)),
		pick(Palette.Stone, rng:NextInteger(0, 60)),
		pick(Palette.Trim, rng:NextInteger(0, 60))
	local floors = o.floors or rng:NextInteger(3, 5)
	local fh = 11.6
	local ground = if o.shops then 14 else 12.5
	local setback = if o.shops then 3 else 8
	local hw, hd = W - 5, D - setback - 6
	local z0 = -D / 2 + setback
	local zc = z0 + hd / 2
	local height = ground + (floors - 1) * fh
	b:Part(
		"Yard",
		Vector3.new(W, 1, D),
		Vector3.new(0, -0.5, 0),
		pick(Palette.Tile, lot.variant),
		M.Pavement,
		{ shadow = false }
	)
	b:Part("Body", Vector3.new(hw, height, hd), Vector3.new(0, height / 2, zc), wall, M.Concrete)
	b:Part("StairRoom", Vector3.new(16, 9, 15), Vector3.new(0, height + 4.5, zc), accent, M.Concrete)
	if detail == 1 then
		for floor = 2, floors do
			b:Part(
				"WindowBand",
				Vector3.new(hw * 0.86, 4.6, 0.2),
				Vector3.new(0, ground + (floor - 1.5) * fh, z0 - 0.1),
				Palette.Glass,
				M.Glass,
				{ collide = false, shadow = false, tags = { "NightWindow" } }
			)
		end
		b:Part(
			"GroundBand",
			Vector3.new(hw + 0.4, ground, 0.6),
			Vector3.new(0, ground / 2, z0 - 0.2),
			accent,
			M.Limestone,
			{ shadow = false }
		)
		return
	end
	-- شرائط وكرانيش بين الأدوار
	for floor = 1, floors do
		b:Part(
			"Band",
			Vector3.new(hw + 0.8, 0.8, hd + 0.8),
			Vector3.new(0, ground + (floor - 1) * fh, zc),
			trim,
			M.Limestone,
			{ shadow = false }
		)
	end
	for _, side in { -1, 1 } do
		b:Part(
			"Pilaster",
			Vector3.new(4, height + 4, 1.2),
			Vector3.new(side * (hw / 2 - 2), (height + 4) / 2, z0 - 0.4),
			accent,
			M.Limestone
		)
		b:Part(
			"ParapetS",
			Vector3.new(0.8, 4, hd),
			Vector3.new(side * hw / 2, height + 2, zc),
			wall,
			M.Concrete
		)
	end
	b:Part("ParapetF", Vector3.new(hw, 4, 0.8), Vector3.new(0, height + 2, z0), wall, M.Concrete)
	b:Part("ParapetB", Vector3.new(hw, 4, 0.8), Vector3.new(0, height + 2, z0 + hd), wall, M.Concrete)
	local bays = math.max(2, math.floor((hw - 10) / 17))
	for floor = 2, floors do
		local y = ground + (floor - 2) * fh
		for bay = 1, bays do
			local x = -hw / 2 + 5 + (hw - 10) * (bay - 0.5) / bays
			b:Part(
				"Window",
				Vector3.new(6.4, 5.4, 0.25),
				Vector3.new(x, y + 6, z0 - 0.1),
				Palette.Glass,
				M.Glass,
				{
					collide = false,
					shadow = false,
					reflectance = 0.12,
					tags = if rng:NextNumber() < 0.55 then { "NightWindow" } else nil,
				}
			)
			if (bay + floor) % 2 == 0 then
				b:Part(
					"Balcony",
					Vector3.new(9, 0.7, 4.4),
					Vector3.new(x, y + 1.2, z0 - 2.2),
					trim,
					M.Concrete
				)
				b:Part(
					"BalconyRail",
					Vector3.new(9, 3.2, 0.3),
					Vector3.new(x, y + 3, z0 - 4.3),
					accent,
					M.Metal
				)
			elseif detail >= 3 then
				b:Part(
					"ACUnit",
					Vector3.new(3.4, 2.2, 1.4),
					Vector3.new(x, y + 1.6, z0 - 0.8),
					Color3.fromRGB(222, 220, 212),
					M.Metal,
					{ collide = false, tags = { "SmallProp" } }
				)
			end
		end
		if detail >= 3 then
			for _, side in { -1, 1 } do
				for index = 1, 3 do
					b:Part(
						"Window",
						Vector3.new(0.25, 4.6, 4.6),
						Vector3.new(side * (hw / 2 + 0.08), y + 6, z0 + hd * (index - 0.5) / 3),
						Palette.Glass,
						M.Glass,
						{
							collide = false,
							shadow = false,
							tags = if rng:NextNumber() < 0.4 then { "NightWindow" } else nil,
						}
					)
				end
			end
		end
	end
	if o.shops then
		local units = math.max(2, math.floor(hw / 18))
		for unit = 1, units do
			local x = -hw / 2 + hw * (unit - 0.5) / units
			b:Part(
				"ShopGlass",
				Vector3.new(hw / units - 2.4, 9, 0.3),
				Vector3.new(x, 4.8, z0 - 0.3),
				Palette.Glass,
				M.Glass,
				{ reflectance = 0.15, tags = { "NightWindow" } }
			)
			b:Part(
				"ShopBoard",
				Vector3.new(hw / units - 1.6, 2.6, 0.7),
				Vector3.new(x, 11.2, z0 - 0.7),
				pick({
					Color3.fromRGB(150, 36, 32),
					Color3.fromRGB(26, 92, 70),
					Color3.fromRGB(28, 64, 120),
					Color3.fromRGB(196, 140, 40),
					Color3.fromRGB(70, 50, 90),
				}, lot.variant + unit),
				M.SmoothPlastic,
				{ tags = { "NightWindow" } }
			)
			b:Part(
				"Awning",
				Vector3.new(hw / units - 1.6, 0.3, 4),
				CFrame.new(x, 9.8, z0 - 2.2) * CFrame.Angles(math.rad(-12), 0, 0),
				accent,
				M.Fabric,
				{ collide = false }
			)
		end
	else
		b:Part("Lobby", Vector3.new(16, 11, 2), Vector3.new(0, 5.5, z0 - 0.9), accent, M.Marble)
		b:Part(
			"LobbyDoor",
			Vector3.new(9, 8.6, 0.3),
			Vector3.new(0, 4.3, z0 - 2),
			Palette.Glass,
			M.Glass,
			{ transparency = 0.3, tags = { "NightWindow" } }
		)
		b:Part("LobbyCanopy", Vector3.new(18, 0.8, 6), Vector3.new(0, 11.4, z0 - 3.4), trim, M.Concrete)
		for _, side in { -1, 1 } do
			for index = 1, 2 do
				b:Part(
					"GroundWindow",
					Vector3.new(7, 4.6, 0.25),
					Vector3.new(side * (8 + (hw / 2 - 12) * index / 2), 6.4, z0 - 0.1),
					Palette.Glass,
					M.Glass,
					{ collide = false, shadow = false, tags = { "NightWindow" } }
				)
			end
		end
	end
	if detail >= 3 then
		if lot.name and not o.shops then
			local plate = b:Part(
				"NamePlate",
				Vector3.new(14, 2, 0.2),
				Vector3.new(0, 12.6, z0 - 1.95),
				Color3.fromRGB(40, 38, 36),
				M.Metal,
				{ collide = false, shadow = false }
			)
			b:Sign(plate, lot.name, Enum.NormalId.Front, Palette.Gold, true)
		end
		for index = 1, 3 do
			b:Cylinder(
				"Tank",
				6,
				6,
				Vector3.new(-hw / 2 + 8 + index * 8, height + 3.4, zc + hd * 0.3),
				Palette.White,
				M.SmoothPlastic,
				{ tags = { "SmallProp" } }
			)
		end
	end
end

-- بيت شعبي متلاصق في الحواري القديمة (living_street).
function ApartmentGenerator.house(b: any, lot: any, detail: number)
	local W, D = lot.size.X, lot.size.Z
	local rng = Random.new(lot.variant * 31337 + 3)
	local wall, trim, metal =
		pick(Palette.Walls, rng:NextInteger(0, 60)),
		pick(Palette.Trim, rng:NextInteger(0, 60)),
		pick(Palette.Metal, rng:NextInteger(0, 60))
	local floors = if rng:NextNumber() < 0.6 then 2 else 1
	local height = floors * 11.6 + 1
	b:Part(
		"Body",
		Vector3.new(W - 0.3, height, D - 1),
		Vector3.new(0, height / 2 - 0.5, 0.5),
		wall,
		M.Concrete
	)
	b:Part(
		"StairRoom",
		Vector3.new(11, 8, 11),
		Vector3.new(W * 0.18, height + 3.4, D * 0.16),
		wall,
		M.Concrete
	)
	local z0 = -D / 2 + 1
	b:Part(
		"Door",
		Vector3.new(5, 8, 0.4),
		Vector3.new(-W * 0.26, 4, z0 - 0.15),
		metal,
		M.Metal,
		{ shadow = false }
	)
	if detail >= 2 then
		b:Part("Parapet", Vector3.new(W - 0.3, 3.4, 0.7), Vector3.new(0, height + 1.2, z0), trim, M.Concrete)
		b:Part(
			"CarDoor",
			Vector3.new(11, 8.6, 0.35),
			Vector3.new(W * 0.2, 4.3, z0 - 0.15),
			metal,
			M.CorrodedMetal,
			{ shadow = false }
		)
		for floor = 1, floors do
			for _, side in { -1, 1 } do
				b:Part(
					"Window",
					Vector3.new(3.8, 4, 0.2),
					Vector3.new(
						side * W * 0.27,
						(floor - 1) * 11.6 + (if floor == 1 then 10.2 else 6),
						z0 - 0.12
					),
					Palette.Glass,
					M.Glass,
					{
						collide = false,
						shadow = false,
						tags = if rng:NextNumber() < 0.5 then { "NightWindow" } else nil,
					}
				)
			end
		end
		b:Cylinder(
			"Tank",
			5,
			5,
			Vector3.new(-W * 0.22, height + 2.4, D * 0.2),
			Palette.White,
			M.SmoothPlastic,
			{ shadow = false }
		)
	end
end

return ApartmentGenerator
