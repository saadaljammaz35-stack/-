--!strict
-- فلل سعودية: سور، بوابة سيارة، باب مشاة، مدخل بارز، نوافذ بإطارات، كرانيش، مكيفات، خزان، وبيت درج.
-- detail: 3 = قصة/قريب جدًا، 2 = قريب، 1 = بعيد. نفس الأبعاد والألوان في الدرجات الثلاث فلا يتغير الشكل عند الاقتراب.
local PalmTreeGenerator = require(script.Parent.Parent.Environment.PalmTreeGenerator)
local Palette = require(script.Parent.Parent.Palette)

local VillaGenerator = {}

local M = Enum.Material
local STYLES = { "modern", "najdi", "classic", "stone", "plain" }

local function pick(list: { any }, n: number): any
	return list[n % #list + 1]
end

function VillaGenerator.traits(variant: number): any
	local rng = Random.new(variant * 7919 + 13)
	return {
		style = pick(STYLES, variant),
		wall = pick(Palette.Walls, rng:NextInteger(0, 90)),
		accent = pick(Palette.Stone, rng:NextInteger(0, 90)),
		trim = pick(Palette.Trim, rng:NextInteger(0, 90)),
		metal = pick(Palette.Metal, rng:NextInteger(0, 90)),
		floors = if rng:NextNumber() < 0.16 then 1 elseif rng:NextNumber() < 0.14 then 3 else 2,
		flip = if rng:NextNumber() < 0.5 then 1 else -1,
		front = rng:NextNumber(0.2, 0.25),
		annex = rng:NextNumber() < 0.55,
		seed = rng:NextInteger(1, 9999),
	}
end

local function window(b: any, frame: CFrame, w: number, h: number, t: any, detail: number, night: boolean)
	b:Part("Window", Vector3.new(w, h, 0.25), frame * CFrame.new(0, 0, -0.05), Palette.Glass, M.Glass, {
		collide = false,
		shadow = false,
		reflectance = 0.12,
		tags = if night then { "NightWindow" } else nil,
	})
	if detail >= 3 then
		b:Part(
			"Sill",
			Vector3.new(w + 1, 0.4, 0.8),
			frame * CFrame.new(0, -h / 2 - 0.2, -0.3),
			t.trim,
			M.Limestone,
			{ collide = false }
		)
		b:Part(
			"Lintel",
			Vector3.new(w + 1, 0.5, 0.6),
			frame * CFrame.new(0, h / 2 + 0.25, -0.25),
			t.trim,
			M.Limestone,
			{ collide = false }
		)
		b:Part(
			"Mullion",
			Vector3.new(0.18, h, 0.34),
			frame * CFrame.new(0, 0, -0.08),
			t.metal,
			M.Metal,
			{ collide = false, shadow = false }
		)
	elseif detail == 2 then
		b:Part(
			"Lintel",
			Vector3.new(w + 0.8, 0.45, 0.5),
			frame * CFrame.new(0, h / 2 + 0.22, -0.2),
			t.trim,
			M.Limestone,
			{ collide = false, shadow = false }
		)
	end
end

function VillaGenerator.build(b: any, lot: any, detail: number)
	local W, D = lot.size.X, lot.size.Z
	local t = VillaGenerator.traits(lot.variant)
	local rng = Random.new(t.seed)
	local floorHeight = 12.4
	local setback = math.max(10, D * t.front)
	local hw, hd = W - 11, D - setback - 7
	local z0 = -D / 2 + setback -- وجه المبنى الأمامي
	local zc = z0 + hd / 2
	local height = t.floors * floorHeight + 1
	local smooth = if t.style == "stone" then M.Limestone else M.Concrete

	b:Part(
		"Yard",
		Vector3.new(W, 1, D),
		Vector3.new(0, -0.5, 0),
		pick(Palette.Tile, lot.variant),
		if detail >= 2 then M.CeramicTiles else M.Concrete,
		{ shadow = false }
	)
	b:Part("Body", Vector3.new(hw, height, hd), Vector3.new(0, height / 2, zc), t.wall, smooth)

	-- السور
	local wh = 9.2
	local gateX = t.flip * (W / 2 - 10)
	local doorX = -t.flip * (W / 4 - 2)
	b:Part("WallBack", Vector3.new(W, wh, 0.9), Vector3.new(0, wh / 2, D / 2 - 0.45), t.wall, smooth)
	for _, side in { -1, 1 } do
		b:Part(
			"WallSide",
			Vector3.new(0.9, wh, D - 1.8),
			Vector3.new(side * (W / 2 - 0.45), wh / 2, 0),
			t.wall,
			smooth
		)
	end
	local front = -D / 2 + 0.45
	if detail == 1 then
		b:Part("WallFront", Vector3.new(W, wh, 0.9), Vector3.new(0, wh / 2, front), t.wall, smooth)
		b:Part(
			"CarGate",
			Vector3.new(13, 8.4, 0.2),
			Vector3.new(gateX, 4.2, front - 0.5),
			t.metal,
			M.Metal,
			{ shadow = false }
		)
		for floor = 1, t.floors do
			b:Part(
				"WindowBand",
				Vector3.new(hw * 0.72, 5, 0.2),
				Vector3.new(0, 1 + (floor - 0.45) * floorHeight, z0 - 0.1),
				Palette.Glass,
				M.Glass,
				{ collide = false, shadow = false, tags = { "NightWindow" } }
			)
		end
		b:Part(
			"StairRoom",
			Vector3.new(14, 9, 13),
			Vector3.new(t.flip * hw * 0.22, height + 4.5, zc + hd * 0.2),
			t.accent,
			smooth
		)
		return
	end
	b:Wall("WallFront", "x", front, -W / 2, W / 2, 0, wh, 0.9, t.wall, smooth, {
		{ at = gateX, width = 14, bottom = 0, top = wh },
		{ at = doorX, width = 4.6, bottom = 0, top = 8 },
	})
	b:Part(
		"Coping",
		Vector3.new(W + 0.4, 0.5, 1.5),
		Vector3.new(0, wh + 0.25, front),
		t.trim,
		M.Limestone,
		{ shadow = false }
	)
	b:Part("CarGate", Vector3.new(13.6, 8.6, 0.3), Vector3.new(gateX, 4.4, front), t.metal, M.Metal)
	b:Part("WalkDoor", Vector3.new(4.4, 7.8, 0.3), Vector3.new(doorX, 3.9, front), t.metal, M.Metal)

	-- النوافذ
	local columns = math.max(2, math.floor(hw / 15))
	for floor = 1, t.floors do
		local y = 1 + (floor - 1) * floorHeight + 6.4
		for column = 1, columns do
			local x = -hw / 2 + hw * (column - 0.5) / columns
			local isEntry = floor == 1 and math.abs(x - doorX) < 8
			if not isEntry then
				local tall = t.style == "classic" or t.style == "najdi"
				window(
					b,
					CFrame.new(x, y, z0),
					if tall then 4 else 6.4,
					if tall then 6.6 else 5,
					t,
					detail,
					rng:NextNumber() < 0.6
				)
			end
		end
	end

	-- المدخل البارز
	b:Part("Porch", Vector3.new(11, 1, 6), Vector3.new(doorX, 0.5, z0 - 3), t.accent, M.Marble)
	b:Part("PorchRoof", Vector3.new(12, 1, 6.6), Vector3.new(doorX, 12.4, z0 - 3.2), t.trim, M.Concrete)
	b:Part("EntryDoor", Vector3.new(5, 9, 0.35), Vector3.new(doorX, 5.5, z0 - 0.1), Palette.Wood, M.Wood)
	for _, side in { -1, 1 } do
		if t.style == "classic" then
			b:Cylinder(
				"Column",
				1.4,
				11,
				Vector3.new(doorX + side * 4.6, 6.4, z0 - 5.2),
				Palette.White,
				M.Marble
			)
		else
			b:Part(
				"Column",
				Vector3.new(1.3, 11, 1.3),
				Vector3.new(doorX + side * 4.8, 6.4, z0 - 5.4),
				t.accent,
				smooth
			)
		end
	end

	-- السطح: دروة بارتفاعات مختلفة وبيت الدرج والخزان
	local parapet = 3.6
	b:Part(
		"ParapetF",
		Vector3.new(hw + 1, parapet, 0.8),
		Vector3.new(0, height + parapet / 2, z0 - 0.1),
		t.wall,
		smooth
	)
	b:Part(
		"ParapetB",
		Vector3.new(hw + 1, parapet, 0.8),
		Vector3.new(0, height + parapet / 2, z0 + hd),
		t.wall,
		smooth
	)
	for _, side in { -1, 1 } do
		b:Part(
			"ParapetS",
			Vector3.new(0.8, parapet, hd),
			Vector3.new(side * hw / 2, height + parapet / 2, zc),
			t.wall,
			smooth
		)
	end
	b:Part(
		"StairRoom",
		Vector3.new(14, 9, 13),
		Vector3.new(t.flip * hw * 0.22, height + 4.5, zc + hd * 0.2),
		t.accent,
		smooth
	)
	b:Cylinder(
		"Tank",
		6.4,
		6.6,
		Vector3.new(-t.flip * hw * 0.28, height + 4.3, zc + hd * 0.25),
		Palette.White,
		M.SmoothPlastic
	)
	b:Part(
		"Cornice",
		Vector3.new(hw + 1.6, 0.7, 1.4),
		Vector3.new(0, height, z0 - 0.3),
		t.trim,
		M.Limestone,
		{ shadow = false }
	)

	-- لمسات الطراز
	if t.style == "najdi" then
		for index = 0, math.floor(hw / 5) - 1 do
			b:Part(
				"Shurfa",
				Vector3.new(1.9, 1.9, 0.8),
				CFrame.new(-hw / 2 + 2.5 + index * 5, height + parapet, z0 - 0.1)
					* CFrame.Angles(0, 0, math.rad(45)),
				t.trim,
				M.Sandstone,
				{ collide = false, shadow = false }
			)
		end
	elseif t.style == "modern" then
		b:Part(
			"Fin",
			Vector3.new(9, height + 6, 1.8),
			Vector3.new(t.flip * hw * 0.32, (height + 6) / 2, z0 - 0.8),
			t.accent,
			M.Slate
		)
		b:Part(
			"LightLine",
			Vector3.new(0.3, height, 0.2),
			Vector3.new(t.flip * hw * 0.32 - 4.8 * t.flip, height / 2, z0 - 1),
			Color3.fromRGB(255, 220, 160),
			M.Neon,
			{ collide = false, shadow = false, tags = { "NightWindow" } }
		)
	elseif t.style == "stone" then
		b:Part("Base", Vector3.new(hw + 0.5, 4, hd + 0.5), Vector3.new(0, 2, zc), t.accent, M.Cobblestone)
		b:Part(
			"Band",
			Vector3.new(hw + 0.6, 0.8, hd + 0.6),
			Vector3.new(0, floorHeight + 1, zc),
			t.trim,
			M.Limestone,
			{ shadow = false }
		)
	elseif t.style == "classic" then
		b:Part(
			"Band",
			Vector3.new(hw + 0.6, 0.9, hd + 0.6),
			Vector3.new(0, floorHeight + 1, zc),
			t.trim,
			M.Marble,
			{ shadow = false }
		)
	end
	if t.floors >= 2 then
		b:Part(
			"Balcony",
			Vector3.new(11, 0.8, 5),
			Vector3.new(doorX, floorHeight + 1.4, z0 - 2.6),
			t.trim,
			M.Concrete
		)
		b:Part(
			"BalconyRail",
			Vector3.new(11, 3, 0.3),
			Vector3.new(doorX, floorHeight + 3.2, z0 - 5),
			if t.style == "modern" then Palette.Glass else t.metal,
			if t.style == "modern" then M.Glass else M.Metal,
			{ transparency = if t.style == "modern" then 0.5 else 0 }
		)
	end
	if t.annex then
		-- ملحق خارجي (مجلس أو غرفة سائق) بارتفاع أقل
		b:Part(
			"Annex",
			Vector3.new(W * 0.3, 10.4, math.max(8, setback - 6)),
			Vector3.new(-t.flip * (W * 0.35 - 1), 5.2, -D / 2 + math.max(8, setback - 6) / 2 + 1),
			t.accent,
			smooth
		)
	end

	if detail < 3 then
		return
	end
	-- تفاصيل القرب
	for side = -1, 1, 2 do
		for floor = 1, t.floors do
			for index = 0, 1 do
				window(
					b,
					CFrame.new(
						side * hw / 2,
						1 + (floor - 1) * floorHeight + 6.6,
						zc - hd * 0.22 + index * hd * 0.42
					) * CFrame.Angles(0, math.rad(-90 * side), 0),
					4.4,
					4.4,
					t,
					detail,
					rng:NextNumber() < 0.4
				)
			end
			local ac = CFrame.new(side * (hw / 2 + 0.8), 1 + (floor - 1) * floorHeight + 3, zc + hd * 0.02)
			b:Part(
				"ACUnit",
				Vector3.new(1.4, 2.4, 3.6),
				ac,
				Color3.fromRGB(222, 220, 212),
				M.Metal,
				{ collide = false, tags = { "SmallProp" } }
			)
			b:Cylinder(
				"ACFan",
				1.9,
				0.1,
				ac * CFrame.new(side * 0.72, 0, 0) * CFrame.Angles(0, 0, math.rad(90)),
				Palette.Black,
				M.Metal,
				{ collide = false, shadow = false, tags = { "SmallProp" } }
			)
		end
	end
	for index = 0, 6 do
		b:Part(
			"GateBar",
			Vector3.new(0.35, 8, 0.24),
			Vector3.new(gateX - 6 + index * 2, 4.4, front - 0.24),
			t.trim,
			M.Metal,
			{ collide = false, shadow = false, tags = { "SmallProp" } }
		)
	end
	for _, y in { 1.4, 7.6 } do
		b:Part(
			"GateRail",
			Vector3.new(13.4, 0.4, 0.3),
			Vector3.new(gateX, y, front - 0.3),
			t.trim,
			M.Metal,
			{ collide = false, shadow = false, tags = { "SmallProp" } }
		)
	end
	for _, x in { gateX - 7.8, gateX + 7.8, doorX - 3.2, doorX + 3.2 } do
		if math.abs(x) < W / 2 - 0.6 then
			b:Part(
				"GatePillar",
				Vector3.new(1.5, wh + 1.4, 1.5),
				Vector3.new(x, (wh + 1.4) / 2, front),
				t.accent,
				M.Limestone
			)
			local lamp = b:Part(
				"GateLamp",
				Vector3.new(0.9, 1.3, 0.9),
				Vector3.new(x, wh + 2, front),
				Color3.fromRGB(255, 226, 176),
				M.Neon,
				{ collide = false, shadow = false, tags = { "NightWindow", "SmallProp" } }
			)
			if x == doorX - 3.2 then
				b:Light(lamp, "PointLight", 16, 0.9, Color3.fromRGB(255, 206, 140), false)
			end
		end
	end
	b:Part(
		"HouseNumber",
		Vector3.new(1.8, 1.2, 0.12),
		Vector3.new(doorX + 4.6, 6, front - 0.55),
		Color3.fromRGB(24, 70, 120),
		M.Metal,
		{ collide = false, shadow = false }
	)
	b:Part(
		"Intercom",
		Vector3.new(0.5, 0.8, 0.2),
		Vector3.new(doorX - 2.6, 4.6, front - 0.6),
		Palette.Black,
		M.SmoothPlastic,
		{ collide = false, shadow = false }
	)
	b:Cylinder(
		"Dish",
		3.4,
		0.25,
		CFrame.new(t.flip * hw * 0.36, height + 3, zc - hd * 0.2)
			* CFrame.Angles(math.rad(50), math.rad(30), 0),
		Color3.fromRGB(226, 226, 222),
		M.Metal,
		{ collide = false, tags = { "SmallProp" } }
	)
	b:Part(
		"Path",
		Vector3.new(5, 0.12, setback - 6),
		Vector3.new(doorX, 0.06, -D / 2 + (setback - 6) / 2 + 1),
		t.accent,
		M.Pavement,
		{ shadow = false }
	)
	if not t.annex or rng:NextNumber() < 0.5 then
		PalmTreeGenerator.palm(b, CFrame.new(t.flip * 3, 0, -D / 2 + 6), rng:NextNumber(17, 24), 2, t.seed)
	end
	for index = 1, 3 do
		PalmTreeGenerator.bush(
			b,
			Vector3.new(doorX + t.flip * (4 + index * 3.4), 0, -D / 2 + 3),
			rng:NextNumber(2, 3.2)
		)
	end
	b:Part(
		"Bin",
		Vector3.new(2.6, 3.6, 2.4),
		Vector3.new(doorX - t.flip * 7, 1.8, front - 2.2),
		Color3.fromRGB(40, 84, 58),
		M.Plastic,
		{ tags = { "SmallProp" } }
	)
end

return VillaGenerator
