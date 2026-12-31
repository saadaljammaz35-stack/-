--!strict
-- بيت العائلة: دور أرضي (مدخل، مجلس، صالة، مطبخ، غرفة الأم، مكتب الأب، دورة مياه، درج) ودور أول (غرفة فهد، غرفة ريم، صالة علوية، حمام).
local Furniture = require(script.Parent.Parent.Props.Furniture)
local Palette = require(script.Parent.Parent.Palette)
local PalmTreeGenerator = require(script.Parent.Parent.Environment.PalmTreeGenerator)

local InteriorGenerator = {}
local M = Enum.Material
local rgb = Color3.fromRGB

local WALL = rgb(233, 222, 200)
local INNER = rgb(240, 234, 222)
local STONE = Palette.Stone[2]
local T = 0.8

local function pane(
	b: any,
	axis: string,
	fixed: number,
	at: number,
	w: number,
	bottom: number,
	top: number,
	y: number,
	curtain: Color3?,
	inward: number
)
	local cy, h = y + (bottom + top) / 2, top - bottom
	local frame = if axis == "x"
		then CFrame.new(at, cy, fixed)
		else CFrame.new(fixed, cy, at) * CFrame.Angles(0, math.rad(90), 0)
	b:Part(
		"Glass",
		Vector3.new(w, h, 0.2),
		frame,
		rgb(168, 196, 206),
		M.Glass,
		{ transparency = 0.6, shadow = false }
	)
	b:Part(
		"FrameV",
		Vector3.new(0.25, h, 0.35),
		frame,
		Palette.Metal[1],
		M.Metal,
		{ collide = false, shadow = false }
	)
	b:Part(
		"FrameH",
		Vector3.new(w, 0.25, 0.35),
		frame,
		Palette.Metal[1],
		M.Metal,
		{ collide = false, shadow = false }
	)
	b:Part(
		"Sill",
		Vector3.new(w + 1, 0.35, 1.5),
		frame * CFrame.new(0, -h / 2 - 0.1, 0),
		Palette.White,
		M.Marble,
		{ collide = false, shadow = false }
	)
	if curtain then
		Furniture.curtains(b, frame * CFrame.new(0, 0, inward * 0.8), w, h, curtain)
	end
end

function InteriorGenerator.home(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	local G, U = 1, 14 -- منسوب الدور الأرضي والأول
	b:Part(
		"Yard",
		Vector3.new(W, 1, D),
		Vector3.new(0, -0.5, 0),
		rgb(196, 184, 164),
		M.CeramicTiles,
		{ shadow = false }
	)

	----------------------------------------------------------------- السور
	local front = -D / 2 + 0.45
	b:Wall(
		"WallFront",
		"x",
		front,
		-W / 2,
		W / 2,
		0,
		9.4,
		0.9,
		WALL,
		M.Concrete,
		{ { at = -4, width = 5, bottom = 0, top = 8.4 }, { at = 31, width = 17, bottom = 0, top = 9.4 } }
	)
	b:Part("WallBack", Vector3.new(W, 9.4, 0.9), Vector3.new(0, 4.7, D / 2 - 0.45), WALL, M.Concrete)
	for _, side in { -1, 1 } do
		b:Part(
			"WallSide",
			Vector3.new(0.9, 9.4, D),
			Vector3.new(side * (W / 2 - 0.45), 4.7, 0),
			WALL,
			M.Concrete
		)
	end
	b:Part(
		"Coping",
		Vector3.new(63, 0.5, 1.5),
		Vector3.new(-10, 9.6, front),
		Palette.White,
		M.Limestone,
		{ shadow = false }
	)
	for _, x in { -7.4, -0.6, 21.6, 40.6 } do
		b:Part("GatePillar", Vector3.new(1.7, 11, 1.7), Vector3.new(x, 5.5, front), STONE, M.Limestone)
		b:Part(
			"GateLamp",
			Vector3.new(1, 1.4, 1),
			Vector3.new(x, 11.7, front),
			rgb(255, 226, 176),
			M.Neon,
			{ collide = false, shadow = false, tags = { "NightWindow" } }
		)
	end
	local street = b:Door(
		"StreetDoor",
		CFrame.new(-6.5, 0, front),
		Vector3.new(5, 8.3, 0.35),
		Palette.Metal[1],
		M.Metal,
		{ prompt = "باب الشارع", id = "street_door" }
	)
	street:SetAttribute("Angle", 92)
	b:Spot("HomeFront", CFrame.new(-4, 3, -D / 2 - 5))
	b:Spot("HomeYard", CFrame.new(-4, 3, -30))
	b:Spot("HomeSidewalk", CFrame.new(10, 3, -D / 2 - 6))

	----------------------------------------------------------------- هيكل البيت
	local floorTile = rgb(222, 212, 194)
	b:Part(
		"GroundSlab",
		Vector3.new(54, 1, 54),
		Vector3.new(-9, 0.5, 7),
		floorTile,
		M.Marble,
		{ shadow = false }
	)
	b:Part("UpperSlab", Vector3.new(54, 1, 46.6), Vector3.new(-9, 13.5, 3.3), INNER, M.Concrete)
	b:Part("UpperSlab", Vector3.new(30, 1, 7.4), Vector3.new(-21, 13.5, 30.3), INNER, M.Concrete)
	b:Part("UpperSlab", Vector3.new(2.5, 1, 7.4), Vector3.new(16.75, 13.5, 30.3), INNER, M.Concrete)
	b:Part("StairBeam", Vector3.new(22, 1, 0.8), Vector3.new(4.75, 13.5, 34), WALL, M.Concrete)
	b:Part(
		"UpperFloor",
		Vector3.new(53, 0.12, 45.6),
		Vector3.new(-9, 14.03, 3.3),
		rgb(168, 130, 92),
		M.WoodPlanks,
		{ shadow = false }
	)
	b:Part("RoofSlab", Vector3.new(55, 1, 55), Vector3.new(-9, 26.5, 7), Palette.Concrete, M.Concrete)
	b:Part("RoofParapetF", Vector3.new(55, 4, 0.8), Vector3.new(-9, 29, -20.1), WALL, M.Concrete)
	b:Part("RoofParapetB", Vector3.new(55, 4, 0.8), Vector3.new(-9, 29, 34.1), WALL, M.Concrete)
	for _, x in { -36.1, 18.1 } do
		b:Part("RoofParapetS", Vector3.new(0.8, 4, 54), Vector3.new(x, 29, 7), WALL, M.Concrete)
	end
	b:Part("RoofRoom", Vector3.new(16, 9, 12), Vector3.new(6, 31.5, 26), STONE, M.Concrete)
	b:Cylinder("Tank", 6.4, 6.6, Vector3.new(-26, 30.4, 24), Palette.White, M.SmoothPlastic)
	b:Cylinder(
		"Dish",
		3.4,
		0.25,
		CFrame.new(-14, 30, 26) * CFrame.Angles(math.rad(50), math.rad(30), 0),
		rgb(226, 226, 222),
		M.Metal,
		{ collide = false }
	)
	b:Part(
		"Cornice",
		Vector3.new(56, 0.8, 1.6),
		Vector3.new(-9, 13.4, -20.6),
		Palette.White,
		M.Limestone,
		{ shadow = false }
	)
	b:Part(
		"StoneBase",
		Vector3.new(28, 3.4, 0.5),
		Vector3.new(-22.4, 1.7, -20.6),
		STONE,
		M.Cobblestone,
		{ shadow = false }
	)
	b:Part(
		"StoneBase",
		Vector3.new(18.6, 3.4, 0.5),
		Vector3.new(8.8, 1.7, -20.6),
		STONE,
		M.Cobblestone,
		{ shadow = false }
	)

	-- الجدران الخارجية: كل فتحة نافذة لها زجاج وإطار وستارة
	local maroon, sand, blue = rgb(120, 40, 44), rgb(204, 184, 150), rgb(70, 92, 120)
	local shell = {
		{
			axis = "x",
			fixed = -20,
			from = -36.4,
			to = 18.4,
			y = G,
			list = {
				{ at = -4, width = 5.2, bottom = 0, top = 9, door = true },
				{ at = -29, width = 6, bottom = 3, top = 9.6, curtain = maroon },
				{ at = -18, width = 6, bottom = 3, top = 9.6, curtain = maroon },
				{ at = 10, width = 6, bottom = 4.4, top = 9.4 },
			},
		},
		{
			axis = "x",
			fixed = 34,
			from = -36.4,
			to = 18.4,
			y = G,
			list = { { at = -23, width = 6, bottom = 3.4, top = 9.4, curtain = sand } },
		},
		{
			axis = "z",
			fixed = -36,
			from = -19.6,
			to = 33.6,
			y = G,
			list = {
				{ at = -10, width = 6, bottom = 3, top = 9.6, curtain = maroon },
				{ at = 6, width = 5, bottom = 3, top = 9, curtain = sand },
				{ at = 24, width = 5, bottom = 3.4, top = 9.4 },
			},
		},
		{
			axis = "z",
			fixed = 18,
			from = -19.6,
			to = 33.6,
			y = G,
			list = {
				{ at = -12, width = 5, bottom = 4.4, top = 9.4 },
				{ at = 6, width = 9, bottom = 2.6, top = 10, curtain = sand },
			},
		},
		{
			axis = "x",
			fixed = -20,
			from = -36.4,
			to = 18.4,
			y = U,
			list = {
				{ at = -23, width = 8, bottom = 3, top = 9.6, curtain = rgb(190, 130, 150) },
				{ at = -3, width = 6, bottom = 3, top = 9.6, curtain = blue },
				{ at = 9.5, width = 6, bottom = 3, top = 9.6, curtain = blue },
			},
		},
		{
			axis = "x",
			fixed = 34,
			from = -36.4,
			to = 18.4,
			y = U,
			list = { { at = 4, width = 8, bottom = 4, top = 9.6 } },
		},
		{
			axis = "z",
			fixed = -36,
			from = -19.6,
			to = 33.6,
			y = U,
			list = {
				{ at = -9, width = 6, bottom = 3, top = 9.6 },
				{ at = 19, width = 3, bottom = 6, top = 9 },
			},
		},
		{
			axis = "z",
			fixed = 18,
			from = -19.6,
			to = 33.6,
			y = U,
			list = {
				{ at = -9, width = 6, bottom = 3, top = 9.6, curtain = blue },
				{ at = 15, width = 9, bottom = 2.6, top = 10, curtain = sand },
			},
		},
	}
	for _, s in shell do
		b:Wall("Exterior", s.axis, s.fixed, s.from, s.to, s.y, 12, T, WALL, M.Concrete, s.list)
		for _, o in s.list :: { any } do
			if not o.door then
				local inward = if s.axis == "x"
					then (if s.fixed < 0 then 1 else -1)
					else (if s.fixed < 0 then 1 else -1)
				pane(b, s.axis, s.fixed, o.at, o.width, o.bottom, o.top, s.y, o.curtain, inward)
			end
		end
	end

	-- الجدران الداخلية
	local doors: { { axis: string, fixed: number, at: number, y: number, id: string, prompt: string, locked: boolean? } } =
		{}
	local function inner(
		axis: "x" | "z",
		fixed: number,
		from: number,
		to: number,
		y: number,
		openings: { any }?
	)
		b:Wall("Interior", axis, fixed, from, to, y, 12, 0.6, INNER, M.SmoothPlastic, openings)
		for _, o in openings or {} do
			if o.id then
				table.insert(doors, {
					axis = axis,
					fixed = fixed,
					at = o.at,
					y = y,
					id = o.id,
					prompt = o.prompt,
					locked = o.locked,
				})
			end
		end
	end
	local function doorway(at: number, id: string, prompt: string, locked: boolean?)
		return { at = at, width = 4.2, bottom = 0, top = 8.2, id = id, prompt = prompt, locked = locked }
	end
	inner("z", -10.5, -19.6, 33.6, G, {
		doorway(-10, "majlis_door", "باب المجلس"),
		doorway(6, "mother_door", "غرفة أمي"),
		doorway(15, "office_door", "مكتب أبوي", true),
	})
	inner("x", -0.5, -35.6, -10.8, G)
	inner("x", 12.5, -35.6, -10.8, G)
	inner(
		"x",
		-4.5,
		-10.2,
		17.6,
		G,
		{ { at = -4, width = 9, bottom = 0, top = 10 }, { at = 10, width = 5.4, bottom = 0, top = 9 } }
	)
	inner("z", 2.5, -19.6, -4.8, G)
	inner("x", 17.5, -10.2, 17.6, G, { { at = 9, width = 11, bottom = 0, top = 10 } })
	inner("z", -1.5, 17.8, 26.4, G, { doorway(22, "wc_door", "دورة المياه") })
	inner("x", 26.7, -10.2, -1.2, G)
	inner(
		"x",
		3.5,
		-35.6,
		17.6,
		U,
		{ doorway(-20, "reem_door", "غرفة ريم"), doorway(0, "fahd_door", "باب غرفتي") }
	)
	inner("z", -10.5, -19.6, 3.2, U)
	inner("z", -23.5, 10.8, 26.3, U, { doorway(15, "bath_door", "الحمام") })
	inner("x", 10.5, -35.6, -23.2, U)
	inner("x", 26.7, -35.6, -10.5, U)
	for _, d in doors do
		local hinge = if d.axis == "x"
			then CFrame.new(d.at - 2.05, d.y, d.fixed)
			else CFrame.new(d.fixed, d.y, d.at + 2.05) * CFrame.Angles(0, math.rad(90), 0)
		b:Door("Door", hinge, Vector3.new(4.1, 8.1, 0.3), Palette.Wood, M.Wood, {
			prompt = d.prompt,
			id = d.id,
			attributes = if d.locked
				then { Locked = "office_key", LockedText = "مقفل... المفتاح عند أمي" }
				else nil,
		})
	end
	-- باب المدخل الرئيسي
	b:Door(
		"FrontDoor",
		CFrame.new(-6.6, G, -20),
		Vector3.new(5.2, 8.9, 0.4),
		rgb(92, 56, 34),
		M.Wood,
		{ prompt = "باب البيت", id = "front_door" }
	)
	b:Part("Porch", Vector3.new(13, 1, 6), Vector3.new(-4, 0.5, -23.4), STONE, M.Marble)
	b:Part("PorchStep", Vector3.new(13, 0.5, 2), Vector3.new(-4, 0.25, -27.2), STONE, M.Marble)
	b:Part("PorchRoof", Vector3.new(14, 1, 7), Vector3.new(-4, 12.8, -23.6), Palette.White, M.Concrete)
	for _, x in { -9.6, 1.6 } do
		b:Part("PorchColumn", Vector3.new(1.4, 11.8, 1.4), Vector3.new(x, 6.6, -26), STONE, M.Limestone)
	end
	local porchLamp = b:Part(
		"PorchLamp",
		Vector3.new(2, 0.3, 2),
		Vector3.new(-4, 12.2, -23.6),
		rgb(255, 226, 176),
		M.Neon,
		{ collide = false, shadow = false, tags = { "NightWindow" } }
	)
	b:Light(porchLamp, "PointLight", 24, 1.2, rgb(255, 210, 150), false)

	----------------------------------------------------------------- الدرج
	for step = 1, 13 do
		b:Part(
			"Stair",
			Vector3.new(1.6, step, 6),
			Vector3.new(14.25 - step * 1.5, G + step / 2, 30.6),
			rgb(206, 194, 174),
			M.Marble,
			{ shadow = false }
		)
	end
	b:Part(
		"StairRail",
		Vector3.new(24.6, 0.3, 0.3),
		CFrame.new(3.75, 11.6, 27.4) * CFrame.Angles(0, 0, math.rad(-33.7)),
		Palette.Wood,
		M.Wood,
		{ collide = false }
	)
	for step = 2, 12, 2 do
		b:Part(
			"Baluster",
			Vector3.new(0.2, 3.6, 0.2),
			Vector3.new(14.25 - step * 1.5, G + step + 1.8, 27.4),
			Palette.Metal[1],
			M.Metal,
			{ collide = false, shadow = false }
		)
	end
	b:Part(
		"UpperRail",
		Vector3.new(21.5, 3.2, 0.3),
		Vector3.new(4.75, U + 1.6, 26.7),
		Palette.Metal[1],
		M.Metal,
		{ transparency = 0.15 }
	)

	----------------------------------------------------------------- أثاث الأرضي
	Furniture.majlis(b, CFrame.new(-23.2, G, -10), 24.4, 18.4)
	Furniture.picture(b, CFrame.new(-23, 8.5, -0.95), 5, 3.2, rgb(60, 92, 70))
	-- المدخل: علاقة المفاتيح
	local console =
		b:Part("Console", Vector3.new(1.4, 3, 5), Vector3.new(1.4, 2.5, -14), Palette.Wood, M.Wood)
	console:AddTag("DetailProp")
	local keys = b:Part(
		"CarKeys",
		Vector3.new(0.4, 0.15, 0.7),
		Vector3.new(1.4, 4.1, -13),
		Palette.Gold,
		M.Metal,
		{ collide = false, attributes = { InteractId = "keys_home" } }
	)
	b:Interact(keys, "TakeKeys", "خذ المفاتيح", { Item = "car_keys" })
	b:Part(
		"HallMirror",
		Vector3.new(0.12, 4.6, 3.4),
		Vector3.new(2.1, 7.6, -14),
		rgb(200, 214, 220),
		M.Glass,
		{ reflectance = 0.5, collide = false }
	)
	b:Part(
		"HallRug",
		Vector3.new(6, 0.08, 9),
		Vector3.new(-4, G + 0.05, -12),
		Palette.Sadu,
		M.Fabric,
		{ collide = false, shadow = false }
	)
	b:Spot("HomeHall", CFrame.new(-4, G + 3, -13) * CFrame.Angles(0, math.pi, 0))
	-- الصالة
	b:Part(
		"LivingRug",
		Vector3.new(14, 0.1, 10),
		Vector3.new(4, G + 0.05, 6),
		rgb(150, 108, 76),
		M.Fabric,
		{ collide = false, shadow = false, attributes = { FurnitureSlot = "LivingRug" } }
	):AddTag("FurnitureSlot")
	Furniture.sofa(b, CFrame.new(4, G, 13.4), 11, rgb(116, 104, 92))
	Furniture.sofa(b, CFrame.new(-7.4, G, 6) * CFrame.Angles(0, math.rad(-90), 0), 7, rgb(116, 104, 92))
	Furniture.tvUnit(b, CFrame.new(4, G, -2.8) * CFrame.Angles(0, math.pi, 0), "tv_home")
	b:Part("TeaTable", Vector3.new(5, 0.3, 2.6), Vector3.new(4, G + 1.6, 7), Palette.WoodLight, M.Wood)
	b:Part("TeaTableLeg", Vector3.new(4, 1.5, 1.6), Vector3.new(4, G + 0.75, 7), Palette.Wood, M.Wood)
	Furniture.plant(b, Vector3.new(15.6, G, 14.6))
	Furniture.picture(b, CFrame.new(-2.6, 9, 17.1), 3, 4, rgb(140, 120, 90)) -- صورة الأب
	b:Spot("LivingCenter", CFrame.new(3, G + 3, 3.4) * CFrame.Angles(0, math.pi, 0))
	b:Spot("LivingSofa", CFrame.new(4, G + 3, 12.6))
	b:Spot("LivingDoor", CFrame.new(-4, G + 3, -1.6))
	b:Spot("LivingTV", CFrame.new(4, G + 4, -2))
	Furniture.kitchen(b, CFrame.new(10.2, G, -12.2) * CFrame.Angles(0, math.pi, 0))
	b:Spot("KitchenStand", CFrame.new(8.6, G + 3, -14.7) * CFrame.Angles(0, math.rad(12), 0))
	b:Spot("KitchenStove", CFrame.new(12, G + 3, -15.4))
	-- غرفة الأم
	Furniture.wardrobe(b, CFrame.new(-18, G, 1.2) * CFrame.Angles(0, math.pi, 0), 9)
	Furniture.bed(b, CFrame.new(-31, G, 6) * CFrame.Angles(0, math.rad(-90), 0), 6, rgb(150, 110, 126))
	b:Part(
		"PrayerMat",
		Vector3.new(2.6, 0.06, 4.6),
		CFrame.new(-16, G + 0.04, 8.4) * CFrame.Angles(0, math.rad(70), 0),
		rgb(40, 96, 82),
		M.Fabric,
		{ collide = false, shadow = false }
	)
	b:Spot("MotherRoom", CFrame.new(-16, G + 3, 7) * CFrame.Angles(0, math.rad(90), 0))
	b:Spot("MotherBed", CFrame.new(-31, G + 3, 6) * CFrame.Angles(0, math.rad(-90), 0))
	-- مكتب الأب المقفل: الرسالة والوسام
	Furniture.bookshelf(b, CFrame.new(-30, G, 14) * CFrame.Angles(0, math.pi, 0), 4)
	Furniture.bookshelf(b, CFrame.new(-23, G, 14) * CFrame.Angles(0, math.pi, 0), 9)
	Furniture.desk(b, CFrame.new(-24, G, 28) * CFrame.Angles(0, math.pi, 0))
	Furniture.chair(b, CFrame.new(-24, G, 31), Palette.Wood)
	local letter = b:Part(
		"FatherLetter",
		Vector3.new(0.9, 0.04, 1.2),
		CFrame.new(-25.6, G + 3.06, 28) * CFrame.Angles(0, 0.3, 0),
		rgb(240, 230, 206),
		M.SmoothPlastic,
		{ collide = false, shadow = false, attributes = { InteractId = "father_letter" } }
	)
	b:Interact(letter, "ReadLetter", "رسالة أبوي", { StoryOnly = true })
	Furniture.picture(b, CFrame.new(-35.4, 8, 19) * CFrame.Angles(0, math.rad(-90), 0), 4, 3, rgb(90, 96, 70))
	b:Part(
		"MedalCase",
		Vector3.new(3, 0.6, 2),
		Vector3.new(-13.6, G + 3.4, 30),
		Palette.Gold,
		M.Glass,
		{ transparency = 0.2 }
	)
	b:Part("MedalStand", Vector3.new(3.2, 3, 2.2), Vector3.new(-13.6, G + 1.5, 30), Palette.Wood, M.Wood)
	b:Spot("FatherOffice", CFrame.new(-22, G + 3, 22) * CFrame.Angles(0, math.pi, 0))
	Furniture.bathroom(b, CFrame.new(-6, G, 23.2))

	----------------------------------------------------------------- أثاث الأول
	local bed = Furniture.bed(b, CFrame.new(-5.6, U, -11) * CFrame.Angles(0, math.rad(-90), 0), 4.6, blue)
	bed:SetAttribute("InteractId", "bed_fahd")
	b:Interact(bed, "Sleep", "نم", { Range = 8 })
	Furniture.nightstand(b, CFrame.new(-8.9, U, -6.8) * CFrame.Angles(0, math.rad(-90), 0))
	local phone = b:Part(
		"BedPhone",
		Vector3.new(0.45, 0.06, 0.9),
		Vector3.new(-8.9, U + 2.34, -7.4),
		Palette.Black,
		M.Glass,
		{ collide = false, shadow = false, attributes = { InteractId = "alarm_fahd" } }
	)
	b:Interact(phone, "UsePhone", "الجوال", {})
	local wardrobe = Furniture.wardrobe(b, CFrame.new(13, U, 2), 8)
	wardrobe:SetAttribute("InteractId", "wardrobe_fahd")
	b:Interact(wardrobe, "ChangeClothes", "غيّر ملابسك", {})
	Furniture.desk(b, CFrame.new(3, U, -17.6) * CFrame.Angles(0, math.pi, 0))
	Furniture.chair(b, CFrame.new(3, U, -14.8) * CFrame.Angles(0, 0, 0), rgb(50, 56, 66))
	b:Part(
		"RoomRug",
		Vector3.new(8, 0.08, 6),
		Vector3.new(4, U + 0.12, -7),
		rgb(70, 92, 120),
		M.Fabric,
		{ collide = false, shadow = false }
	)
	Furniture.picture(
		b,
		CFrame.new(-10.1, U + 7, -11) * CFrame.Angles(0, math.rad(-90), 0),
		3.6,
		2.6,
		Palette.Leaf
	)
	b:Spot("FahdBed", CFrame.new(-5.6, U + 3, -11) * CFrame.Angles(0, math.rad(-90), 0))
	b:Spot("FahdBedSide", CFrame.new(0.6, U + 3, -9) * CFrame.Angles(0, math.rad(180), 0))
	b:Spot("FahdRoom", CFrame.new(5, U + 3, -6) * CFrame.Angles(0, math.pi, 0))
	Furniture.bed(b, CFrame.new(-31, U, -12) * CFrame.Angles(0, math.rad(-90), 0), 4.6, rgb(190, 130, 150))
	Furniture.desk(b, CFrame.new(-22, U, -17.6) * CFrame.Angles(0, math.pi, 0))
	Furniture.chair(b, CFrame.new(-22, U, -14.8), rgb(180, 120, 140))
	Furniture.bookshelf(b, CFrame.new(-30, U, 2), 21)
	b:Spot("ReemBed", CFrame.new(-31, U + 3, -12) * CFrame.Angles(0, math.rad(-90), 0))
	b:Spot("ReemRoom", CFrame.new(-20, U + 3, -6) * CFrame.Angles(0, math.pi, 0))
	Furniture.sofa(b, CFrame.new(-2, U, 23), 10, rgb(92, 100, 104))
	Furniture.bookshelf(b, CFrame.new(16.6, U, 6) * CFrame.Angles(0, math.rad(90), 0), 33)
	Furniture.bathroom(b, CFrame.new(-31, U, 23))
	b:Spot("UpperHall", CFrame.new(-4, U + 3, 12))

	----------------------------------------------------------------- الإنارة والمفاتيح
	for _, light in
		{
			{ "hall", -4, G + 11.7, -12, 20 },
			{ "majlis", -23, G + 11.7, -10, 28 },
			{ "living", 4, G + 11.7, 6, 32 },
			{ "kitchen", 10, G + 11.7, -12, 22 },
			{ "mother", -23, G + 11.7, 6, 24 },
			{ "office", -23, G + 11.7, 23, 24 },
			{ "stairs", 8, G + 11.7, 22, 24 },
			{ "wc", -6, G + 11.7, 22, 14 },
			{ "fahd", 4, U + 11.7, -8, 28 },
			{ "reem", -23, U + 11.7, -8, 26 },
			{ "upper", -2, U + 11.7, 15, 34 },
			{ "bath", -30, U + 11.7, 19, 16 },
		} :: { any }
	do
		Furniture.ceilingLight(b, Vector3.new(light[2], light[3], light[4]), light[1], light[5])
	end
	Furniture.switch(b, CFrame.new(-1, G + 4.6, -19.5), "hall")
	Furniture.switch(b, CFrame.new(-10.9, G + 4.6, -13.4) * CFrame.Angles(0, math.rad(90), 0), "majlis")
	Furniture.switch(b, CFrame.new(1.6, G + 4.6, -4.1), "living")
	Furniture.switch(b, CFrame.new(6, G + 4.6, -4.9), "kitchen")
	Furniture.switch(b, CFrame.new(-10.9, G + 4.6, 9.4) * CFrame.Angles(0, math.rad(90), 0), "mother")
	Furniture.switch(b, CFrame.new(-10.9, G + 4.6, 18.6) * CFrame.Angles(0, math.rad(90), 0), "office")
	Furniture.switch(b, CFrame.new(16, G + 4.6, 17.9), "stairs")
	Furniture.switch(b, CFrame.new(-1.1, G + 4.6, 25.2) * CFrame.Angles(0, math.rad(90), 0), "wc")
	Furniture.switch(b, CFrame.new(3.2, U + 4.6, 3.1), "fahd")
	Furniture.switch(b, CFrame.new(-16.8, U + 4.6, 3.1), "reem")
	Furniture.switch(b, CFrame.new(3.2, U + 4.6, 3.9), "upper")
	Furniture.switch(b, CFrame.new(-23.1, U + 4.6, 18.4) * CFrame.Angles(0, math.rad(90), 0), "bath")

	----------------------------------------------------------------- الكراج
	b:Part(
		"GarageFloor",
		Vector3.new(18.6, 0.3, 30),
		Vector3.new(31, 0.15, -26.6),
		Palette.Concrete,
		M.Concrete,
		{ shadow = false }
	)
	-- مدخل الكراج من الحوش
	b:Wall(
		"GarageSide",
		"z",
		21.6,
		-41.6,
		-11.6,
		0,
		12,
		0.8,
		WALL,
		M.Concrete,
		{ { at = -24, width = 5, bottom = 0, top = 9 } }
	)
	b:Part("GarageBack", Vector3.new(19, 12, 0.8), Vector3.new(31, 6, -11.6), WALL, M.Concrete)
	b:Part("GarageOuter", Vector3.new(0.8, 3, 30), Vector3.new(41.4, 10.8, -26.6), WALL, M.Concrete)
	b:Part(
		"GarageRoof",
		Vector3.new(20.4, 1, 30.8),
		Vector3.new(31.2, 12.5, -26.6),
		Palette.Concrete,
		M.Concrete
	)
	b:Part("GarageLintel", Vector3.new(18, 1.4, 1), Vector3.new(31, 11.4, front), WALL, M.Concrete)
	-- أصل المجموعة عند الحافة العليا: الباب يدور للداخل ويستقر تحت السقف
	local garage = b:Group("GarageDoor", CFrame.new(31.1, 10.4, front + 0.4))
	local main =
		garage:Part("Panel", Vector3.new(17, 10.2, 0.3), Vector3.new(0, -5.1, 0), rgb(206, 200, 188), M.Metal)
	for index = 0, 6 do
		garage:Part(
			"Rib",
			Vector3.new(16.8, 0.12, 0.42),
			Vector3.new(0, -9.3 + index * 1.4, 0),
			rgb(170, 164, 152),
			M.Metal,
			{ collide = false, shadow = false }
		)
	end
	garage.Parent.PrimaryPart = main
	main.PivotOffset = main.CFrame:ToObjectSpace(garage.Origin)
	garage.Parent:SetAttribute("InteractId", "garage_home")
	garage.Parent:SetAttribute("Sound", "garage")
	b:Slider(
		garage.Parent,
		Vector3.zero,
		2.4,
		"OpenGarage",
		"افتح الكراج",
		{ Range = 14, Mover = "Lift", Angle = -88 }
	)
	local button = b:Part(
		"GarageButton",
		Vector3.new(0.2, 1, 0.8),
		Vector3.new(22.1, 5, -20),
		rgb(60, 160, 90),
		M.SmoothPlastic,
		{ collide = false }
	)
	b:Interact(button, "OpenGarage", "زر الكراج", { LinkedId = "garage_home" })
	local garageLamp = b:Part(
		"GarageLamp",
		Vector3.new(6, 0.2, 1),
		Vector3.new(31, 11.8, -26),
		Palette.White,
		M.Neon,
		{ collide = false, shadow = false }
	)
	b:Light(garageLamp, "PointLight", 24, 0.9, rgb(235, 242, 255), true)
	b:Part(
		"ToolBoard",
		Vector3.new(8, 4, 0.2),
		Vector3.new(34, 6, -12.2),
		Palette.Wood,
		M.Wood,
		{ collide = false }
	)
	for index = 1, 5 do
		b:Part(
			"Tool",
			Vector3.new(0.3, 2, 0.2),
			Vector3.new(30.6 + index * 1.2, 6, -12.4),
			rgb(140, 144, 150),
			M.Metal,
			{ collide = false, shadow = false, tags = { "SmallProp" } }
		)
	end
	b:Spot("GarageCar", CFrame.new(32.4, 2.4, -25.4))
	b:Spot("GarageInside", CFrame.new(24.6, 3, -24) * CFrame.Angles(0, math.rad(-90), 0))
	b:Spot("GarageStand", CFrame.new(24.6, 3, -17) * CFrame.Angles(0, math.rad(-90), 0))
	b:Spot("HomeDriveway", CFrame.new(31.4, 2.4, -D / 2 - 14))

	----------------------------------------------------------------- الحوش
	PalmTreeGenerator.palm(b, CFrame.new(-34, 0, -34), 22, 2, 3)
	PalmTreeGenerator.palm(b, CFrame.new(-20, 0, -36), 18, 2, 8)
	for index = 0, 5 do
		PalmTreeGenerator.bush(b, Vector3.new(-37 + index * 3, 0, -26), 2.6)
	end
	b:Part(
		"GardenBed",
		Vector3.new(24, 0.7, 14),
		Vector3.new(-28, 0.2, -33),
		Palette.Grass,
		M.Grass,
		{ shadow = false }
	)
	local bench =
		b:Part("YardBench", Vector3.new(7, 0.6, 2.4), Vector3.new(10, 1.6, -37), Palette.WoodLight, M.Wood)
	b:Interact(bench, "Sit", "اجلس بالحوش", {})
	for _, spot in { Vector3.new(-37, 0, 0), Vector3.new(-37, 0, 18) } do
		b:Part(
			"ACUnit",
			Vector3.new(1.6, 2.6, 3.8),
			spot + Vector3.new(-0.1, 4, 0),
			rgb(222, 220, 212),
			M.Metal,
			{ collide = false }
		)
	end
end

return InteriorGenerator
