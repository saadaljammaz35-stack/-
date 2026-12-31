--!strict
-- المدرسة، المستوصف، المحطة، المغسلة، المعرض، الحديقة، الملعب، ومحطة الكهرباء.
local PalmTreeGenerator = require(script.Parent.Parent.Environment.PalmTreeGenerator)
local Palette = require(script.Parent.Parent.Palette)
local StreetLightGenerator = require(script.Parent.Parent.Roads.StreetLightGenerator)

local Civic = {}
local M = Enum.Material

local function yard(b: any, lot: any, color: Color3, material: Enum.Material)
	b:Part(
		"Yard",
		Vector3.new(lot.size.X, 1, lot.size.Z),
		Vector3.new(0, -0.5, 0),
		color,
		material,
		{ shadow = false }
	)
end

local function fence(b: any, W: number, D: number, h: number, color: Color3, gate: number)
	b:Wall(
		"FenceF",
		"x",
		-D / 2 + 0.5,
		-W / 2,
		W / 2,
		0,
		h,
		0.9,
		color,
		M.Concrete,
		{ { at = 0, width = gate, bottom = 0, top = h } }
	)
	b:Part("FenceB", Vector3.new(W, h, 0.9), Vector3.new(0, h / 2, D / 2 - 0.5), color, M.Concrete)
	for _, side in { -1, 1 } do
		b:Part(
			"FenceS",
			Vector3.new(0.9, h, D),
			Vector3.new(side * (W / 2 - 0.5), h / 2, 0),
			color,
			M.Concrete
		)
	end
end

function Civic.school(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	yard(b, lot, Color3.fromRGB(196, 178, 146), M.Concrete)
	fence(b, W, D, 10, Palette.Walls[3], 20)
	local z = 14
	for floor = 0, 2 do
		b:Part(
			"Wing",
			Vector3.new(W - 40, 12, 34),
			Vector3.new(0, 6 + floor * 12, z),
			Palette.Walls[2],
			M.Concrete
		)
		b:Part(
			"Band",
			Vector3.new(W - 38, 1, 36),
			Vector3.new(0, 12 + floor * 12, z),
			Color3.fromRGB(40, 96, 120),
			M.Concrete,
			{ shadow = false }
		)
		for index = 0, 11 do
			b:Part(
				"Window",
				Vector3.new(8, 5.4, 0.3),
				Vector3.new(-W / 2 + 31 + index * (W - 62) / 11, 7 + floor * 12, z - 17.1),
				Palette.Glass,
				M.Glass,
				{ collide = false, shadow = false, reflectance = 0.1 }
			)
		end
	end
	b:Part(
		"Entrance",
		Vector3.new(26, 40, 8),
		Vector3.new(0, 20, z - 19),
		Color3.fromRGB(40, 96, 120),
		M.Concrete
	)
	local plate =
		b:Part("Name", Vector3.new(24, 4, 0.4), Vector3.new(0, 30, z - 23.3), Palette.White, M.SmoothPlastic)
	b:Sign(plate, lot.name, Enum.NormalId.Front, Color3.fromRGB(30, 70, 90), false)
	b:Part(
		"Doors",
		Vector3.new(12, 10, 0.4),
		Vector3.new(0, 5, z - 23.2),
		Palette.Glass,
		M.Glass,
		{ transparency = 0.3 }
	)
	b:Part(
		"Court",
		Vector3.new(80, 0.1, 44),
		Vector3.new(-10, 0.06, -D / 2 + 34),
		Color3.fromRGB(70, 118, 92),
		M.Concrete,
		{ shadow = false }
	)
	for _, side in { -1, 1 } do
		b:Cylinder(
			"HoopPole",
			0.8,
			11,
			Vector3.new(-10 + side * 38, 5.5, -D / 2 + 34),
			Color3.fromRGB(90, 90, 94),
			M.Metal
		)
		b:Part(
			"Backboard",
			Vector3.new(0.3, 4, 6),
			Vector3.new(-10 + side * 36.4, 11, -D / 2 + 34),
			Palette.White,
			M.SmoothPlastic
		)
	end
	b:Cylinder("FlagPole", 0.6, 34, Vector3.new(44, 17, -D / 2 + 16), Color3.fromRGB(200, 200, 200), M.Metal)
	for index = 1, 5 do
		PalmTreeGenerator.palm(b, CFrame.new(-W / 2 + 12 + index * 10, 0, D / 2 - 12), 20, 2, index)
	end
	b:Spot("SchoolFront", CFrame.new(0, 3, -D / 2 - 6))
	b:Spot("SchoolYard", CFrame.new(20, 3, -D / 2 + 30))
end

function Civic.clinic(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	yard(b, lot, Color3.fromRGB(172, 168, 162), M.Pavement)
	local w, d, z0 = W - 14, D - 36, -D / 2 + 28
	local wall = Color3.fromRGB(236, 238, 236)
	b:Part(
		"Floor",
		Vector3.new(w, 0.4, d),
		Vector3.new(0, 0.2, z0 + d / 2),
		Color3.fromRGB(214, 224, 226),
		M.Marble,
		{ shadow = false }
	)
	b:Wall("Front", "x", z0, -w / 2, w / 2, 0, 14, 1, wall, M.Concrete, {
		{ at = 0, width = 12, bottom = 0, top = 10 },
		{ at = -28, width = 16, bottom = 3, top = 9 },
		{ at = 28, width = 16, bottom = 3, top = 9 },
	})
	b:Part("Back", Vector3.new(w, 14, 1), Vector3.new(0, 7, z0 + d), wall, M.Concrete)
	for _, side in { -1, 1 } do
		b:Part("Side", Vector3.new(1, 14, d), Vector3.new(side * w / 2, 7, z0 + d / 2), wall, M.Concrete)
		b:Part(
			"Glass",
			Vector3.new(16, 6, 0.3),
			Vector3.new(side * 28, 6, z0),
			Palette.Glass,
			M.Glass,
			{ transparency = 0.4, tags = { "NightWindow" } }
		)
	end
	b:Part("Upper", Vector3.new(w, 13, d), Vector3.new(0, 20.8, z0 + d / 2), wall, M.Concrete)
	b:Part("Ceiling", Vector3.new(w, 0.6, d), Vector3.new(0, 14.2, z0 + d / 2), wall, M.Concrete)
	for index = 0, 5 do
		b:Part(
			"Window",
			Vector3.new(9, 6, 0.3),
			Vector3.new(-w / 2 + 9 + index * (w - 18) / 5, 21, z0 - 0.4),
			Palette.Glass,
			M.Glass,
			{ collide = false, shadow = false, tags = { "NightWindow" } }
		)
	end
	b:Part("Canopy", Vector3.new(24, 1, 16), Vector3.new(0, 12, z0 - 8), Color3.fromRGB(186, 44, 40), M.Metal)
	for _, side in { -1, 1 } do
		b:Cylinder("CanopyPole", 0.9, 11.6, Vector3.new(side * 11, 5.8, z0 - 15), Palette.White, M.Metal)
	end
	local board = b:Part(
		"Board",
		Vector3.new(34, 4, 0.6),
		Vector3.new(0, 25.6, z0 - 0.8),
		Color3.fromRGB(20, 110, 120),
		M.SmoothPlastic,
		{ tags = { "NightWindow" }, attributes = { Emissive = true } }
	)
	b:Sign(board, lot.name, Enum.NormalId.Front, Palette.White, true)
	b:Part(
		"Reception",
		Vector3.new(16, 3.8, 3),
		Vector3.new(0, 2.2, z0 + d * 0.55),
		Color3.fromRGB(70, 150, 150),
		M.Marble
	)
	for index = 0, 3 do
		local bed = b:Part(
			"ClinicBed",
			Vector3.new(3.4, 1, 7.4),
			Vector3.new(-w / 2 + 7 + index * 6, 2.6, z0 + d - 6),
			Palette.White,
			M.Fabric
		)
		b:Part(
			"BedLeg",
			Vector3.new(3, 1.8, 6.6),
			Vector3.new(-w / 2 + 7 + index * 6, 1.2, z0 + d - 6),
			Color3.fromRGB(150, 160, 166),
			M.Metal
		)
		b:Part(
			"Curtain",
			Vector3.new(0.2, 8, 8),
			Vector3.new(-w / 2 + 10 + index * 6, 5, z0 + d - 6),
			Color3.fromRGB(150, 206, 206),
			M.Fabric,
			{ collide = false }
		)
		if index == 0 then
			b:Interact(bed, "Rest", "ارتح شوي", {})
		end
	end
	for index = 0, 4 do
		b:Interact(
			b:Part(
				"WaitChair",
				Vector3.new(2.4, 0.5, 2.4),
				Vector3.new(w / 2 - 4, 2, z0 + 6 + index * 3),
				Color3.fromRGB(60, 120, 130),
				M.Fabric
			),
			"Sit",
			"اجلس",
			{ FaceYaw = 90 }
		)
	end
	local lamp = b:Part(
		"CeilingLight",
		Vector3.new(30, 0.2, 2),
		Vector3.new(0, 13.7, z0 + d / 2),
		Palette.White,
		M.Neon,
		{ collide = false, shadow = false }
	)
	b:Light(lamp, "PointLight", 50, 1, Color3.fromRGB(230, 244, 255), true)
	b:Spot("ClinicFront", CFrame.new(0, 3, z0 - 12))
	b:Spot("ClinicInside", CFrame.new(0, 3.4, z0 + d * 0.3) * CFrame.Angles(0, math.pi, 0))
	b:Spot("ClinicBed", CFrame.new(-w / 2 + 13, 3.4, z0 + d - 11) * CFrame.Angles(0, math.pi, 0))
	b:Spot("ClinicPatient", CFrame.new(-w / 2 + 13, 3.4, z0 + d - 6))
	b:Spot("ClinicDoctor", CFrame.new(-w / 2 + 16, 3.4, z0 + d - 8) * CFrame.Angles(0, math.rad(90), 0))
end

function Civic.station(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	b:Part(
		"Apron",
		Vector3.new(W, 1, D),
		Vector3.new(0, -0.48, 0),
		Color3.fromRGB(120, 118, 114),
		M.Concrete,
		{ shadow = false }
	)
	local cz = -D / 2 + 42
	b:Part("Canopy", Vector3.new(86, 2.6, 44), Vector3.new(0, 20, cz), Palette.White, M.Metal)
	b:Part(
		"CanopyBand",
		Vector3.new(87, 1.6, 45),
		Vector3.new(0, 20.2, cz),
		Color3.fromRGB(20, 120, 92),
		M.Neon,
		{ shadow = false, tags = { "NightWindow" } }
	)
	for _, x in { -28, 28 } do
		b:Part(
			"CanopyPost",
			Vector3.new(2.4, 19, 2.4),
			Vector3.new(x, 9.5, cz),
			Color3.fromRGB(220, 220, 216),
			M.Metal
		)
	end
	for index, x in { -28, 0, 28 } do
		b:Part(
			"Island",
			Vector3.new(5, 0.8, 22),
			Vector3.new(x, 0.4, cz),
			Color3.fromRGB(196, 190, 180),
			M.Concrete
		)
		for _, dz in { -6, 6 } do
			local pump = b:Part(
				"Pump",
				Vector3.new(2.6, 6.4, 3),
				Vector3.new(x, 4, cz + dz),
				Color3.fromRGB(20, 120, 92),
				M.Metal,
				{ tags = { "FuelPump" } }
			)
			b:Part(
				"PumpScreen",
				Vector3.new(0.1, 1.6, 2),
				Vector3.new(x + 1.36, 5.6, cz + dz),
				Color3.fromRGB(150, 220, 255),
				M.Neon,
				{ collide = false, shadow = false }
			)
			b:Part(
				"Nozzle",
				Vector3.new(0.4, 1.4, 0.4),
				Vector3.new(x - 1.5, 3.6, cz + dz),
				Palette.Black,
				M.Plastic,
				{ collide = false }
			)
			b:Interact(pump, "Refuel", "عبّ بنزين", { Range = 22 })
		end
		if index ~= 2 then
			local lamp = b:Part(
				"CanopyLight",
				Vector3.new(5, 0.2, 5),
				Vector3.new(x + (if index == 1 then 14 else -14), 18.6, cz),
				Palette.White,
				M.Neon,
				{ collide = false, shadow = false, tags = { "NightWindow" } }
			)
			b:Light(lamp, "SpotLight", 44, 2, Color3.fromRGB(240, 248, 255), false, 130)
		end
	end
	b:Part("Mart", Vector3.new(60, 14, 28), Vector3.new(0, 7, D / 2 - 18), Palette.Walls[2], M.Concrete)
	b:Part(
		"MartGlass",
		Vector3.new(50, 9, 0.4),
		Vector3.new(0, 5, D / 2 - 32.2),
		Palette.Glass,
		M.Glass,
		{ reflectance = 0.15, tags = { "NightWindow" } }
	)
	local board = b:Part(
		"MartBoard",
		Vector3.new(44, 3.4, 0.6),
		Vector3.new(0, 12, D / 2 - 32.4),
		Color3.fromRGB(20, 120, 92),
		M.SmoothPlastic,
		{ tags = { "NightWindow" }, attributes = { Emissive = true } }
	)
	b:Sign(board, lot.name, Enum.NormalId.Front, Palette.White, true)
	b:Part(
		"Totem",
		Vector3.new(9, 28, 2),
		Vector3.new(-W / 2 + 10, 14, -D / 2 + 8),
		Color3.fromRGB(20, 120, 92),
		M.Metal
	)
	local price = b:Part(
		"Prices",
		Vector3.new(7.6, 9, 0.3),
		Vector3.new(-W / 2 + 10, 20, -D / 2 + 6.8),
		Palette.Black,
		M.SmoothPlastic,
		{ tags = { "NightWindow" } }
	)
	b:Sign(price, "واحة\n٢٫٢٠", Enum.NormalId.Front, Color3.fromRGB(255, 214, 90), true)
	b:Spot("StationPump", CFrame.new(13, 3, cz))
end

function Civic.carwash(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	b:Part(
		"Apron",
		Vector3.new(W, 1, D),
		Vector3.new(0, -0.48, 0),
		Color3.fromRGB(128, 128, 126),
		M.Concrete,
		{ shadow = false }
	)
	local z = 6
	for _, side in { -1, 1 } do
		b:Part(
			"BayWall",
			Vector3.new(1.2, 14, 44),
			Vector3.new(side * 11, 7, z),
			Color3.fromRGB(40, 110, 160),
			M.Metal
		)
		for index = -1, 1 do
			b:Cylinder(
				"Brush",
				3.4,
				9,
				Vector3.new(side * 8.4, 5, z + index * 13),
				Color3.fromRGB(40, 150, 210),
				M.Fabric,
				{ collide = false }
			)
		end
	end
	b:Part("BayRoof", Vector3.new(26, 1, 46), Vector3.new(0, 14.5, z), Palette.White, M.Metal)
	local board = b:Part(
		"Board",
		Vector3.new(22, 3.6, 0.6),
		Vector3.new(0, 16.8, z - 22.6),
		Color3.fromRGB(20, 100, 170),
		M.SmoothPlastic,
		{ tags = { "NightWindow" }, attributes = { Emissive = true } }
	)
	b:Sign(board, lot.name, Enum.NormalId.Front, Palette.White, true)
	b:Part(
		"Office",
		Vector3.new(12, 11, 14),
		Vector3.new(W / 2 - 8, 5.5, D / 2 - 12),
		Palette.Walls[2],
		M.Concrete
	)
	local button = b:Part(
		"WashButton",
		Vector3.new(1.4, 4, 1.2),
		Vector3.new(-13.4, 2, z - 24),
		Color3.fromRGB(240, 180, 40),
		M.Metal
	)
	b:Interact(button, "CarWash", "غسّل السيارة", { Range = 24 })
	b:Spot("CarWash", CFrame.new(0, 3, z))
	b:Spot("CarWashFront", CFrame.new(0, 3, -D / 2 + 10))
end

function Civic.dealer(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	yard(b, lot, Color3.fromRGB(150, 148, 144), M.Concrete)
	local w, d, z0 = W - 30, 56, -D / 2 + 46
	b:Part(
		"Floor",
		Vector3.new(w, 0.5, d),
		Vector3.new(0, 0.25, z0 + d / 2),
		Color3.fromRGB(226, 226, 224),
		M.Marble,
		{ reflectance = 0.12, shadow = false }
	)
	b:Part("Back", Vector3.new(w, 22, 1), Vector3.new(0, 11, z0 + d), Palette.White, M.Concrete)
	for _, side in { -1, 1 } do
		b:Part(
			"Side",
			Vector3.new(1, 22, d),
			Vector3.new(side * w / 2, 11, z0 + d / 2),
			Palette.White,
			M.Concrete
		)
		b:Part(
			"GlassFront",
			Vector3.new(w / 2 - 10, 18, 0.4),
			Vector3.new(side * (w / 4 + 5), 9, z0),
			Color3.fromRGB(180, 204, 214),
			M.Glass,
			{ transparency = 0.6, reflectance = 0.1 }
		)
	end
	b:Part(
		"Roof",
		Vector3.new(w + 6, 2, d + 12),
		Vector3.new(0, 23, z0 + d / 2 - 4),
		Color3.fromRGB(40, 44, 50),
		M.Metal
	)
	local board = b:Part(
		"Board",
		Vector3.new(56, 5, 0.8),
		Vector3.new(0, 26, z0 - 6),
		Color3.fromRGB(24, 28, 34),
		M.SmoothPlastic,
		{ tags = { "NightWindow" }, attributes = { Emissive = true } }
	)
	b:Sign(board, lot.name, Enum.NormalId.Front, Palette.Gold, true)
	for index = -1, 1 do
		b:Cylinder(
			"Podium",
			24,
			0.6,
			Vector3.new(index * 34, 0.7, z0 + 24),
			Color3.fromRGB(60, 62, 66),
			M.Marble
		)
		b:Spot(
			`DealerDisplay{index + 2}`,
			CFrame.new(index * 34, 1, z0 + 24) * CFrame.Angles(0, math.rad(index * 25 + 15), 0)
		)
		local lamp = b:Part(
			"ShowLight",
			Vector3.new(10, 0.3, 10),
			Vector3.new(index * 34, 21.7, z0 + 24),
			Palette.White,
			M.Neon,
			{ collide = false, shadow = false }
		)
		b:Light(lamp, "SpotLight", 40, 1.6, Palette.White, true, 90)
	end
	local desk =
		b:Part("Desk", Vector3.new(10, 3.4, 4), Vector3.new(0, 2.2, z0 + d - 8), Palette.Wood, M.Wood)
	b:Interact(desk, "OpenDealer", "شف السيارات", {})
	b:Spot("DealerFront", CFrame.new(0, 3, z0 - 14))
	b:Spot("DealerDesk", CFrame.new(0, 3.4, z0 + d - 14) * CFrame.Angles(0, math.pi, 0))
	b:Spot("DealerDelivery", CFrame.new(-W / 2 + 30, 3, -D / 2 + 18))
end

function Civic.park(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	yard(b, lot, Palette.Grass, M.Grass)
	for _, spec in { { W, 9, 0, 0 }, { 9, D, 0, 0 } } do
		b:Part(
			"Walk",
			Vector3.new(spec[1], 0.16, spec[2]),
			Vector3.new(spec[3], 0.08, spec[4]),
			Color3.fromRGB(196, 182, 158),
			M.Cobblestone,
			{ shadow = false }
		)
	end
	b:Cylinder(
		"Plaza",
		44,
		0.2,
		Vector3.new(0, 0.12, 0),
		Color3.fromRGB(206, 194, 172),
		M.Cobblestone,
		{ shadow = false }
	)
	b:Cylinder("FountainRim", 20, 2, Vector3.new(0, 1, 0), Palette.Stone[2], M.Limestone)
	b:Cylinder(
		"FountainWater",
		17,
		2.1,
		Vector3.new(0, 1.05, 0),
		Color3.fromRGB(70, 150, 170),
		M.Glass,
		{ transparency = 0.2, collide = false }
	)
	b:Cylinder("FountainCore", 3, 7, Vector3.new(0, 3.5, 0), Palette.Stone[2], M.Limestone)
	b:Cylinder("FountainBowl", 8, 0.8, Vector3.new(0, 6.6, 0), Palette.Stone[2], M.Limestone)
	local rng = Random.new(5)
	for index = 1, 12 do
		local angle = index / 12 * math.pi * 2 + 0.26
		local position = Vector3.new(math.cos(angle) * W * 0.38, 0, math.sin(angle) * D * 0.38)
		if index % 3 == 0 then
			PalmTreeGenerator.palm(b, CFrame.new(position), rng:NextNumber(20, 26), 2, index)
		else
			PalmTreeGenerator.tree(b, CFrame.new(position), rng:NextNumber(14, 20))
		end
	end
	for index = 0, 3 do
		local g = b:At(CFrame.Angles(0, index * math.pi / 2 + math.pi / 4, 0) * CFrame.new(0, 0, -26))
		local seat =
			g:Part("Bench", Vector3.new(8, 0.5, 2.4), Vector3.new(0, 2, 0), Palette.WoodLight, M.Wood)
		g:Part("BenchBack", Vector3.new(8, 2.4, 0.4), Vector3.new(0, 3.4, -1.1), Palette.WoodLight, M.Wood)
		g:Part("BenchLeg", Vector3.new(7, 1.8, 1.6), Vector3.new(0, 0.9, 0), Palette.Black, M.Metal)
		g:Interact(seat, "Sit", "اجلس", { FaceYaw = 180 })
	end
	-- ألعاب أطفال
	local px, pz = W * 0.27, D * 0.26
	b:Part(
		"PlayFloor",
		Vector3.new(36, 0.2, 30),
		Vector3.new(px, 0.1, pz),
		Color3.fromRGB(196, 96, 66),
		M.Rubber,
		{ shadow = false }
	)
	b:Part(
		"SlideTower",
		Vector3.new(6, 8, 6),
		Vector3.new(px - 8, 4, pz),
		Color3.fromRGB(240, 186, 40),
		M.Plastic
	)
	b:Part(
		"Slide",
		Vector3.new(3.4, 0.4, 13),
		CFrame.new(px + 1.4, 4.4, pz) * CFrame.Angles(0, math.rad(90), 0) * CFrame.Angles(math.rad(-36), 0, 0),
		Color3.fromRGB(214, 60, 50),
		M.Plastic
	)
	b:Part(
		"SwingBar",
		Vector3.new(14, 0.5, 0.5),
		Vector3.new(px + 6, 9.4, pz + 10),
		Color3.fromRGB(60, 130, 190),
		M.Metal
	)
	for _, x in { -1, 1 } do
		b:Part(
			"SwingLeg",
			Vector3.new(0.5, 9.4, 0.5),
			Vector3.new(px + 6 + x * 7, 4.7, pz + 10),
			Color3.fromRGB(60, 130, 190),
			M.Metal
		)
		b:Part(
			"SwingSeat",
			Vector3.new(2.4, 0.3, 1),
			Vector3.new(px + 6 + x * 3, 2.6, pz + 10),
			Palette.Black,
			M.Rubber
		)
		b:Part(
			"SwingRope",
			Vector3.new(0.1, 6.8, 0.1),
			Vector3.new(px + 6 + x * 3, 6, pz + 10),
			Palette.Black,
			M.Metal,
			{ collide = false }
		)
	end
	for _, spot in { Vector3.new(-24, 0, -24), Vector3.new(24, 0, 24) } do
		StreetLightGenerator.lamp(b, CFrame.new(spot), false)
	end
	b:Spot("ParkCenter", CFrame.new(0, 3, -16))
	b:Spot(
		"ParkBench",
		CFrame.Angles(0, math.pi / 4, 0) * CFrame.new(0, 3, -25.8) * CFrame.Angles(0, math.pi, 0)
	)
	b:Spot("ParkPlay", CFrame.new(px, 3, pz - 10))
end

function Civic.pitch(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	yard(b, lot, Color3.fromRGB(186, 152, 106), M.Ground)
	for _, side in { -1, 1 } do
		local x = side * (W / 2 - 12)
		b:Part("Post", Vector3.new(0.6, 9, 0.6), Vector3.new(x, 4.5, -12), Palette.White, M.Metal)
		b:Part("Post", Vector3.new(0.6, 9, 0.6), Vector3.new(x, 4.5, 12), Palette.White, M.Metal)
		b:Part("Bar", Vector3.new(0.6, 0.6, 24.6), Vector3.new(x, 9, 0), Palette.White, M.Metal)
		b:Part(
			"Net",
			Vector3.new(0.1, 9, 24),
			Vector3.new(x + side * 5, 4.5, 0),
			Palette.White,
			M.Fabric,
			{ transparency = 0.7, collide = false, shadow = false }
		)
		b:Part(
			"Line",
			Vector3.new(W - 24, 0.05, 0.6),
			Vector3.new(0, 0.03, side * (D / 2 - 12)),
			Palette.White,
			M.Sand,
			{ collide = false, shadow = false }
		)
		StreetLightGenerator.lamp(
			b,
			CFrame.new(0, 0, side * (D / 2 - 5)) * CFrame.Angles(0, if side > 0 then 0 else math.pi, 0),
			true
		)
	end
	b:Cylinder(
		"CenterCircle",
		30,
		0.05,
		Vector3.new(0, 0.02, 0),
		Color3.fromRGB(206, 172, 126),
		M.Ground,
		{ collide = false, shadow = false }
	)
	b:Ball("Ball", 1.7, Vector3.new(4, 0.85, 3), Palette.White, M.SmoothPlastic)
	b:Spot("PitchCenter", CFrame.new(0, 3, 0))
end

function Civic.substation(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	yard(b, lot, Color3.fromRGB(150, 144, 134), M.Slate)
	fence(b, W, D, 9, Color3.fromRGB(188, 182, 170), 18)
	b:Part(
		"Control",
		Vector3.new(34, 13, 20),
		Vector3.new(-W / 2 + 24, 6.5, D / 2 - 18),
		Palette.Walls[4],
		M.Concrete
	)
	for column = 0, 2 do
		for row = 0, 1 do
			local x, z = -6 + column * 22, -14 + row * 30
			b:Part(
				"Transformer",
				Vector3.new(9, 9, 7),
				Vector3.new(x, 5, z),
				Color3.fromRGB(120, 132, 126),
				M.Metal
			)
			for fin = -1, 1, 2 do
				b:Part(
					"Fins",
					Vector3.new(8, 7, 1.4),
					Vector3.new(x, 5, z + fin * 4.4),
					Color3.fromRGB(96, 108, 102),
					M.DiamondPlate
				)
			end
			for index = -1, 1 do
				b:Cylinder(
					"Insulator",
					0.9,
					4,
					Vector3.new(x + index * 2.8, 11.4, z),
					Color3.fromRGB(150, 90, 60),
					M.Marble,
					{ collide = false }
				)
			end
		end
	end
	for index = -1, 1, 2 do
		b:Part(
			"Gantry",
			Vector3.new(1, 26, 1),
			Vector3.new(16 + index * 30, 13, 2),
			Color3.fromRGB(140, 144, 146),
			M.Metal
		)
	end
	b:Part(
		"GantryBeam",
		Vector3.new(62, 1, 1),
		Vector3.new(16, 26, 2),
		Color3.fromRGB(140, 144, 146),
		M.Metal
	)
	for index = 1, 3 do
		local box = b:Part(
			"PowerBox",
			Vector3.new(4, 6, 2.4),
			Vector3.new(-W / 2 + 12 + index * 9, 3, D / 2 - 30),
			Color3.fromRGB(196, 190, 176),
			M.Metal,
			{ tags = { "PowerBox" }, attributes = { PowerId = `box{index}` } }
		)
		b:Part(
			"Indicator",
			Vector3.new(0.6, 0.6, 0.1),
			Vector3.new(-W / 2 + 12 + index * 9, 5, D / 2 - 31.3),
			Color3.fromRGB(80, 220, 110),
			M.Neon,
			{ collide = false, shadow = false }
		)
		b:Interact(box, "RepairPower", "صلّح اللوحة", { PowerId = `box{index}` })
		b:Spot(
			`PowerBox{index}`,
			CFrame.new(-W / 2 + 12 + index * 9, 3, D / 2 - 35) * CFrame.Angles(0, math.pi, 0)
		)
	end
	b:Spot("SubstationFront", CFrame.new(0, 3, -D / 2 - 4))
end

return Civic
