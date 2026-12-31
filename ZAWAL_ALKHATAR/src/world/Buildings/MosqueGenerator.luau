--!strict
-- جامع الحي: قاعة صلاة قابلة للدخول، محراب، قبة، منارة، صحن، ودورات وضوء. الأذان ليس مؤثرًا في اللعبة.
local PalmTreeGenerator = require(script.Parent.Parent.Environment.PalmTreeGenerator)
local Palette = require(script.Parent.Parent.Palette)
local Facade = require(script.Parent.Facade)

local MosqueGenerator = {}
local M = Enum.Material

-- اتجاه القبلة في الرياض 244 درجة من الشمال تقريبًا. المحراب في +Z المحلي، فالواجهة عكسه.
local QIBLA = math.rad(244)

function MosqueGenerator.qiblaTurn(lotYaw: number): number
	-- LookVector(yaw) = (-sin yaw, -cos yaw) يساوي عكس القبلة (-sin Q, cos Q) في محاور X شرق وZ جنوب
	local wanted = math.atan2(math.sin(QIBLA), -math.cos(QIBLA))
	local turn = wanted - math.rad(lotYaw)
	return math.atan2(math.sin(turn), math.cos(turn))
end

-- الجوامع الحقيقية الأخرى في الحي: قاعة على شكلها الفعلي، قبة، ومنارة.
function MosqueGenerator.small(b: any, lot: any, detail: number)
	local parts = Facade.parts(lot)
	local main = Facade.main(parts)
	local stone, trim = Color3.fromRGB(232, 222, 200), Palette.White
	local look = {
		wall = stone,
		accent = Color3.fromRGB(206, 188, 152),
		trim = trim,
		metal = Palette.Wood,
		frame = Color3.fromRGB(86, 70, 48),
		material = M.Limestone,
		accentMaterial = M.Limestone,
	}
	local h = 21
	Facade.yard(b, lot, Facade.parts(lot), Color3.fromRGB(206, 198, 184), M.Marble)
	for _, m in parts do
		Facade.mass(b, m, if m == main then h else 14, look, detail, 3)
	end
	local dome = math.clamp(math.min(main.w, main.d) * 0.4, 12, 34)
	b:Cylinder("Drum", dome, 5, Vector3.new(main.x, h + 2.5, main.z), trim, M.Marble)
	b:Ball("Dome", dome, Vector3.new(main.x, h + 5, main.z), Color3.fromRGB(196, 206, 196), M.Marble)
	local mx, mz = main.x - main.w / 2 + 6, main.z - main.d / 2 + 6
	b:Cylinder("MinaretShaft", 7, 62, Vector3.new(mx, 31, mz), stone, M.Limestone)
	b:Cylinder("MinaretBalcony", 10, 1.4, Vector3.new(mx, 56, mz), trim, M.Marble)
	b:Cylinder("MinaretTop", 4.6, 10, Vector3.new(mx, 66, mz), stone, M.Limestone)
	b:Ball("MinaretDome", 5.4, Vector3.new(mx, 72, mz), Palette.Gold, M.Metal)
	if detail == 1 then
		return
	end
	b:Part(
		"Light",
		Vector3.new(2.6, 1, 2.6),
		Vector3.new(mx, 60, mz),
		Color3.fromRGB(130, 255, 170),
		M.Neon,
		{
			collide = false,
			shadow = false,
			tags = { "NightWindow" },
		}
	)
	local rng = Random.new(lot.variant)
	local faces = Facade.faces(main)
	for _, face in
		if detail >= 3 then { faces.front, faces.left, faces.right, faces.back } else { faces.front }
	do
		Facade.row(b, lot, parts, main, face, 1, 0, look, detail, rng, {
			width = 4,
			height = 9,
			sill = 4.5,
			spacing = 11,
			night = 0.8,
			arched = true,
			skip = function(x: number): boolean
				return face.name == "front" and math.abs(x) < 7
			end,
		})
	end
	b:Part(
		"Portal",
		Vector3.new(13, 17, 1.4),
		faces.front.frame * CFrame.new(0, 8.5, 0),
		look.accent,
		M.Limestone
	)
	b:Part(
		"PortalDoor",
		Vector3.new(7, 11, 0.5),
		faces.front.frame * CFrame.new(0, 5.5, -0.6),
		Palette.Wood,
		M.Wood
	)
end

function MosqueGenerator.build(ground: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	local stone, trim = Color3.fromRGB(230, 218, 194), Palette.White
	-- الساحة على حدود الشارع، أما المبنى نفسه فمتجه إلى القبلة كالجامع الحقيقي في مكانه.
	local b = ground:At(CFrame.Angles(0, MosqueGenerator.qiblaTurn(lot.yaw), 0))
	ground:Part(
		"Plaza",
		Vector3.new(W, 1, D),
		Vector3.new(0, -0.5, 0),
		Color3.fromRGB(206, 198, 184),
		M.Marble,
		{ shadow = false }
	)
	local hw, hd, h = 92, 78, 24
	local z0 = -D / 2 + 58
	local zc = z0 + hd / 2
	b:Part(
		"Floor",
		Vector3.new(hw, 0.6, hd),
		Vector3.new(0, 0.3, zc),
		Color3.fromRGB(120, 28, 34),
		M.Carpet,
		{ shadow = false }
	)
	for index = 1, 12 do
		b:Part(
			"CarpetLine",
			Vector3.new(hw - 4, 0.04, 0.3),
			Vector3.new(0, 0.62, z0 + index * 6),
			Palette.Gold,
			M.Fabric,
			{ collide = false, shadow = false, tags = { "SmallProp" } }
		)
	end
	local openings = {}
	for index = -2, 2 do
		if index ~= 0 then
			table.insert(openings, { at = index * 17, width = 6, bottom = 5, top = 17 })
		end
	end
	table.insert(openings, { at = 0, width = 11, bottom = 0, top = 13 })
	b:Wall("Front", "x", z0, -hw / 2, hw / 2, 0, h, 1.4, stone, M.Limestone, openings)
	b:Part("Back", Vector3.new(hw, h, 1.4), Vector3.new(0, h / 2, z0 + hd), stone, M.Limestone)
	for _, side in { -1, 1 } do
		local list = {}
		for index = 1, 4 do
			table.insert(list, { at = z0 + hd * (index - 0.5) / 4, width = 6, bottom = 5, top = 17 })
		end
		b:Wall("Side", "z", side * hw / 2, z0, z0 + hd, 0, h, 1.4, stone, M.Limestone, list)
		for _, o in list do
			b:Part(
				"Window",
				Vector3.new(0.3, 12, 6),
				Vector3.new(side * hw / 2, 11, o.at),
				Color3.fromRGB(96, 150, 140),
				M.Glass,
				{ transparency = 0.3, tags = { "NightWindow" } }
			)
			b:Cylinder(
				"Arch",
				6,
				1.7,
				CFrame.new(side * hw / 2, 17, o.at) * CFrame.Angles(0, 0, math.rad(90)),
				Color3.fromRGB(96, 150, 140),
				M.Glass,
				{ collide = false, transparency = 0.2 }
			)
		end
	end
	for _, o in openings do
		if o.width == 6 then
			b:Part(
				"Window",
				Vector3.new(6, 12, 0.3),
				Vector3.new(o.at, 11, z0),
				Color3.fromRGB(96, 150, 140),
				M.Glass,
				{ transparency = 0.3, tags = { "NightWindow" } }
			)
			b:Cylinder(
				"Arch",
				6,
				1.7,
				CFrame.new(o.at, 17, z0) * CFrame.Angles(math.rad(90), 0, 0),
				Color3.fromRGB(96, 150, 140),
				M.Glass,
				{ collide = false, transparency = 0.2 }
			)
		end
	end
	b:Part("Roof", Vector3.new(hw + 2, 1.6, hd + 2), Vector3.new(0, h + 0.8, zc), stone, M.Concrete)
	for _, z in { z0 - 0.4, z0 + hd + 0.4 } do
		b:Part("Parapet", Vector3.new(hw + 2, 4, 1), Vector3.new(0, h + 3.4, z), stone, M.Limestone)
		for index = 0, 14 do
			b:Part(
				"Merlon",
				Vector3.new(2.6, 2.6, 0.9),
				CFrame.new(-hw / 2 + 4 + index * 6, h + 5.4, z) * CFrame.Angles(0, 0, math.rad(45)),
				trim,
				M.Limestone,
				{ collide = false, shadow = false }
			)
		end
	end
	-- القبة: رقبة ثم كرة نصفها داخل السقف وهلال
	b:Cylinder("Drum", 34, 7, Vector3.new(0, h + 5, zc), trim, M.Marble)
	b:Ball("Dome", 34, Vector3.new(0, h + 9, zc), Color3.fromRGB(196, 206, 196), M.Marble)
	b:Cylinder("Finial", 0.7, 7, Vector3.new(0, h + 29, zc), Palette.Gold, M.Metal, { collide = false })
	b:Ball("FinialBall", 1.8, Vector3.new(0, h + 28, zc), Palette.Gold, M.Metal, { collide = false })
	-- الأعمدة والثريا والمحراب
	for _, x in { -22, 22 } do
		for index = 1, 3 do
			local z = z0 + hd * index / 4
			b:Cylinder("Column", 3, h, Vector3.new(x, h / 2, z), trim, M.Marble)
			b:Part(
				"Capital",
				Vector3.new(4.4, 1.4, 4.4),
				Vector3.new(x, h - 1.4, z),
				Palette.Gold,
				M.Limestone
			)
		end
	end
	local chandelier = b:Cylinder(
		"Chandelier",
		14,
		0.7,
		Vector3.new(0, 17.5, zc),
		Palette.Gold,
		M.Metal,
		{ collide = false }
	)
	b:Cylinder("Chain", 0.2, 8, Vector3.new(0, 21.6, zc), Palette.Gold, M.Metal, { collide = false })
	b:Light(chandelier, "PointLight", 58, 1.3, Color3.fromRGB(255, 232, 190), true)
	for index = 1, 10 do
		local angle = index / 10 * math.pi * 2
		b:Ball(
			"Bulb",
			0.8,
			Vector3.new(math.cos(angle) * 6.6, 18.2, zc + math.sin(angle) * 6.6),
			Color3.fromRGB(255, 236, 200),
			M.Neon,
			{ collide = false, shadow = false, tags = { "SmallProp" } }
		)
	end
	b:Part(
		"Mihrab",
		Vector3.new(9, 14, 1),
		Vector3.new(0, 7.4, z0 + hd - 1),
		Color3.fromRGB(70, 118, 104),
		M.Marble
	)
	b:Part(
		"MihrabFrame",
		Vector3.new(12, 17, 0.6),
		Vector3.new(0, 8.8, z0 + hd - 0.8),
		Palette.Gold,
		M.Limestone
	)
	for step = 1, 4 do
		b:Part(
			"Minbar",
			Vector3.new(4, step * 1.2, 2),
			Vector3.new(11, step * 0.6 + 0.6, z0 + hd - 10 + step * 2),
			Palette.Wood,
			M.Wood
		)
	end
	for _, x in { -30, 30 } do
		b:Part("BookShelf", Vector3.new(8, 6, 1.4), Vector3.new(x, 3.6, z0 + hd - 2), Palette.Wood, M.Wood)
	end
	b:Door("DoorL", CFrame.new(-5.5, 0.6, z0), Vector3.new(5.4, 12, 0.5), Palette.Wood, M.Wood)
	b:Door(
		"DoorR",
		CFrame.new(5.5, 0.6, z0) * CFrame.Angles(0, math.pi, 0),
		Vector3.new(5.4, 12, 0.5),
		Palette.Wood,
		M.Wood,
		{ angle = -96 }
	)
	-- رواق أمامي
	for index = -3, 3 do
		b:Part(
			"ArcadePier",
			Vector3.new(2.4, 15, 2.4),
			Vector3.new(index * 14, 7.5, z0 - 13),
			stone,
			M.Limestone
		)
	end
	b:Part("ArcadeRoof", Vector3.new(90, 1.4, 16), Vector3.new(0, 15.6, z0 - 7), stone, M.Concrete)
	-- المنارة
	local mx, mz = -W / 2 + 22, -D / 2 + 34
	b:Part("MinaretBase", Vector3.new(11, 24, 11), Vector3.new(mx, 12, mz), stone, M.Limestone)
	b:Cylinder("MinaretShaft", 8, 46, Vector3.new(mx, 47, mz), stone, M.Limestone)
	b:Cylinder("MinaretBalcony", 12, 1.6, Vector3.new(mx, 70, mz), trim, M.Marble)
	for index = 1, 8 do
		local angle = index / 8 * math.pi * 2
		b:Part(
			"BalconyPost",
			Vector3.new(0.6, 3, 0.6),
			Vector3.new(mx + math.cos(angle) * 5.4, 72, mz + math.sin(angle) * 5.4),
			trim,
			M.Marble,
			{ collide = false, shadow = false }
		)
	end
	b:Cylinder("MinaretTop", 5.4, 14, Vector3.new(mx, 78, mz), stone, M.Limestone)
	b:Ball("MinaretDome", 6.4, Vector3.new(mx, 86, mz), Palette.Gold, M.Metal)
	b:Cylinder("MinaretFinial", 0.5, 6, Vector3.new(mx, 91, mz), Palette.Gold, M.Metal, { collide = false })
	local beacon = b:Part(
		"MinaretLight",
		Vector3.new(3, 1, 3),
		Vector3.new(mx, 74, mz),
		Color3.fromRGB(130, 255, 170),
		M.Neon,
		{ collide = false, shadow = false, tags = { "NightWindow" } }
	)
	b:Light(beacon, "PointLight", 40, 1.4, Color3.fromRGB(110, 255, 160), false)
	-- الوضوء والحديقة
	b:Part("Wudu", Vector3.new(26, 12, 20), Vector3.new(W / 2 - 17, 6, z0 + 14), stone, M.Limestone)
	local plate = b:Part(
		"NameBoard",
		Vector3.new(22, 3.4, 0.5),
		Vector3.new(0, 20, z0 - 1.2),
		Color3.fromRGB(24, 74, 58),
		M.Marble,
		{ collide = false }
	)
	b:Sign(plate, lot.name or "جامع الحي", Enum.NormalId.Front, Palette.Gold, false)
	for _, x in { -46, -28, 28, 46 } do
		PalmTreeGenerator.palm(b, CFrame.new(x, 0, -D / 2 + 18), 24, 2, x)
	end
	b:Spot("MosqueFront", CFrame.new(0, 3, z0 - 22))
	b:Spot("MosqueInside", CFrame.new(0, 3.6, zc + 20) * CFrame.Angles(0, math.pi, 0))
end

return MosqueGenerator
