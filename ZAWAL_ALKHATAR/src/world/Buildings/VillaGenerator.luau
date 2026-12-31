--!strict
-- فلل وبيوت الحزم: كل بيت على شكله ومكانه واتجاهه الحقيقي، والواجهة من تصميم اللعبة على طراز بيوت الرياض.
-- detail: 3 = قصة/قريب جدًا، 2 = قريب، 1 = بعيد. نفس الكتل والألوان في الدرجات الثلاث فلا يتغير الشكل عند الاقتراب.
local PalmTreeGenerator = require(script.Parent.Parent.Environment.PalmTreeGenerator)
local Palette = require(script.Parent.Parent.Palette)
local Facade = require(script.Parent.Facade)

local VillaGenerator = {}

local M = Enum.Material
local rgb = Color3.fromRGB
local pick = Facade.pick
local SMALL = Facade.SMALL
local FLOOR = Facade.FLOOR
local STYLES = { "modern", "plain", "stone", "classic", "modern", "najdi", "plain" }
local CLAY = { rgb(206, 178, 138), rgb(196, 164, 122), rgb(214, 190, 152) }
local DARK = { rgb(74, 66, 58), rgb(92, 78, 62), rgb(66, 68, 70), rgb(120, 96, 72) }

function VillaGenerator.traits(variant: number): any
	local rng = Random.new(variant * 7919 + 13)
	local style = pick(STYLES, variant)
	local wall = pick(Palette.Walls, rng:NextInteger(0, 90))
	local modern = style == "modern"
	return {
		style = style,
		wall = if style == "najdi" then pick(CLAY, rng:NextInteger(0, 60)) else wall,
		accent = if modern
			then pick(DARK, rng:NextInteger(0, 60))
			else pick(Palette.Stone, rng:NextInteger(0, 90)),
		trim = if modern then rgb(236, 232, 224) else pick(Palette.Trim, rng:NextInteger(0, 90)),
		metal = pick(Palette.Metal, rng:NextInteger(0, 90)),
		frame = if modern or rng:NextNumber() < 0.5 then rgb(52, 50, 48) else rgb(226, 222, 212),
		material = if style == "stone"
			then M.Limestone
			elseif style == "najdi" then M.Sandstone
			else M.Concrete,
		accentMaterial = if modern then M.Slate else M.Limestone,
		flip = if rng:NextNumber() < 0.5 then 1 else -1,
		upper = rng:NextNumber(),
		shade = rng:NextNumber(),
		seed = rng:NextInteger(1, 9999),
	}
end

-- واجهة الشارع للكتلة الرئيسية.
local function street(
	b: any,
	lot: any,
	parts: any,
	m: any,
	t: any,
	floors: number,
	height: number,
	detail: number,
	rng: Random
)
	local face = Facade.faces(m).front
	local at = function(x: number, y: number, z: number): CFrame
		return face.frame * CFrame.new(x, y, z)
	end
	local half = m.w / 2
	local doorX = -t.flip * math.min(half - 4.4, half * 0.42)
	local wide = m.w > 30
	local function clear(x: number, floor: number): boolean
		return math.abs(x - doorX) < (if floor == 1 then 6.4 else 5.2)
	end
	-- المدخل
	b:Part("EntryDoor", Vector3.new(4.8, 9, 0.4), at(doorX, 5, -0.05), Palette.Wood, M.Wood)
	b:Part("EntryFrame", Vector3.new(6.2, 10.2, 0.3), at(doorX, 5.3, 0), t.accent, t.accentMaterial)
	b:Part("Porch", Vector3.new(9, 0.7, 4.6), at(doorX, 0.35, -2.3), t.accent, M.Marble)
	if t.style == "modern" then
		-- كتلة حجرية داكنة بارتفاع الواجهة ومظلة رفيعة وشريط إضاءة
		b:Part(
			"Fin",
			Vector3.new(7.4, height + 4.6, 1.1),
			at(doorX, (height + 4.6) / 2, 0.36),
			t.accent,
			M.Slate
		)
		b:Part("PorchRoof", Vector3.new(11, 0.6, 5), at(doorX, 11.2, -2.4), t.trim, M.Concrete)
		b:Part(
			"LightLine",
			Vector3.new(0.22, height - 1, 0.2),
			at(doorX + t.flip * 4, height / 2, -0.1),
			rgb(255, 220, 160),
			M.Neon,
			{
				collide = false,
				shadow = false,
				tags = { "NightWindow" },
			}
		)
		for floor = 1, floors do
			Facade.row(b, lot, parts, m, face, floor, (floor - 1) * FLOOR + 1, t, detail, rng, {
				width = if wide then 8.4 else 6,
				height = if floor == 1 then 5 else 6.4,
				sill = if floor == 1 then 4.4 else 2.8,
				spacing = 15,
				skip = clear,
			})
		end
		if floors >= 2 then
			b:Part(
				"SlabBand",
				Vector3.new(m.w + 0.4, 0.9, 1.2),
				at(0, FLOOR + 1, -0.3),
				t.trim,
				M.Concrete,
				{ shadow = false }
			)
		end
	elseif t.style == "classic" then
		for _, side in { -1, 1 } do
			b:Cylinder("Column", 1.3, 11, at(doorX + side * 3.8, 6, -3.9), Palette.White, M.Marble)
			b:Part(
				"Capital",
				Vector3.new(1.9, 0.8, 1.9),
				at(doorX + side * 3.8, 11.7, -3.9),
				Palette.White,
				M.Marble,
				SMALL
			)
		end
		b:Part("PorchRoof", Vector3.new(10.4, 1, 5.4), at(doorX, 12.5, -2.6), t.trim, M.Limestone)
		for floor = 1, floors do
			Facade.row(b, lot, parts, m, face, floor, (floor - 1) * FLOOR + 1, t, detail, rng, {
				width = 3.8,
				height = 6,
				sill = 3.2,
				spacing = 11,
				skip = clear,
				arched = floor == floors,
			})
			b:Part(
				"Cornice",
				Vector3.new(m.w + 0.6, 0.7, 1.1),
				at(0, floor * FLOOR + 1, -0.2),
				t.trim,
				M.Limestone,
				{ shadow = false }
			)
		end
		for _, side in { -1, 1 } do
			b:Part(
				"Quoin",
				Vector3.new(1.8, height, 0.5),
				at(side * (half - 0.8), height / 2, 0),
				t.trim,
				M.Limestone,
				{ shadow = false }
			)
		end
	elseif t.style == "najdi" then
		b:Part("PorchRoof", Vector3.new(8.4, 0.9, 4.4), at(doorX, 11.4, -2), t.accent, M.Sandstone)
		for floor = 1, floors do
			Facade.row(b, lot, parts, m, face, floor, (floor - 1) * FLOOR + 1, t, detail, rng, {
				width = 2.8,
				height = 5,
				sill = 3.6,
				spacing = 8.5,
				skip = clear,
			})
		end
		-- شرفات نجدية وفتحات مثلثة فوق النوافذ
		local count = math.max(3, math.floor(m.w / 4.4))
		for index = 1, count do
			local x = -half + m.w * (index - 0.5) / count
			b:Part(
				"Shurfa",
				Vector3.new(1.7, 1.7, 0.7),
				at(x, height + 3.7, 0.4) * CFrame.Angles(0, 0, math.rad(45)),
				t.wall,
				M.Sandstone,
				{
					collide = false,
					shadow = false,
				}
			)
			if detail >= 3 and index % 2 == 0 then
				b:Part(
					"Vent",
					Vector3.new(0.9, 0.9, 0.3),
					at(x, height - 1.4, 0) * CFrame.Angles(0, 0, math.rad(45)),
					rgb(70, 52, 38),
					M.Sandstone,
					SMALL
				)
			end
		end
	else
		local stone = t.style == "stone"
		b:Part("PorchRoof", Vector3.new(9.6, 0.8, 5), at(doorX, 11.8, -2.4), t.trim, M.Concrete)
		for _, side in { -1, 1 } do
			b:Part("Post", Vector3.new(1, 11, 1), at(doorX + side * 4, 5.9, -4.2), t.accent, t.accentMaterial)
		end
		for floor = 1, floors do
			Facade.row(b, lot, parts, m, face, floor, (floor - 1) * FLOOR + 1, t, detail, rng, {
				width = if stone then 4.4 else 5.4,
				height = if stone then 6 else 4.8,
				sill = if stone then 3.4 else 4.4,
				spacing = 12,
				skip = clear,
				units = not stone,
			})
			if stone then
				b:Part(
					"Band",
					Vector3.new(m.w + 0.4, 0.8, 0.8),
					at(0, floor * FLOOR + 0.8, -0.1),
					t.trim,
					M.Limestone,
					{ shadow = false }
				)
			end
		end
		if stone then
			b:Part(
				"Plinth",
				Vector3.new(m.w + 0.3, 3.4, 0.7),
				at(0, 1.7, 0),
				t.accent,
				M.Cobblestone,
				{ shadow = false }
			)
		end
	end
	-- نافذة طويلة أو شرفة فوق المدخل
	if floors >= 2 then
		if t.style == "classic" or t.style == "plain" then
			b:Part("Balcony", Vector3.new(9.4, 0.7, 4.4), at(doorX, FLOOR + 1.2, -2.2), t.trim, M.Concrete)
			b:Part(
				"BalconyRail",
				Vector3.new(9.4, 3, 0.24),
				at(doorX, FLOOR + 3, -4.3),
				t.metal,
				M.Metal,
				{ shadow = false }
			)
			for _, side in { -1, 1 } do
				b:Part(
					"BalconyRail",
					Vector3.new(0.24, 3, 4.2),
					at(doorX + side * 4.6, FLOOR + 3, -2.2),
					t.metal,
					M.Metal,
					{ shadow = false }
				)
			end
			b:Part(
				"BalconyDoor",
				Vector3.new(5, 7.6, 0.36),
				at(doorX, FLOOR + 5.2, 0),
				Palette.Glass,
				M.Glass,
				{
					collide = false,
					shadow = false,
					reflectance = 0.18,
					tags = { "NightWindow" },
				}
			)
		else
			Facade.window(
				b,
				at(doorX, FLOOR + 6.6, if t.style == "modern" then -0.24 else 0),
				2.6,
				7.6,
				t,
				detail,
				true
			)
		end
	end
	return doorX
end

function VillaGenerator.build(b: any, lot: any, detail: number)
	local W, D = lot.size.X, lot.size.Z
	local t = VillaGenerator.traits(lot.variant)
	local rng = Random.new(t.seed)
	local floors = lot.floors or 2
	local parts = Facade.parts(lot)
	local main = Facade.main(parts)
	local height = floors * FLOOR + 1

	Facade.yard(
		b,
		lot,
		Facade.parts(lot),
		pick(Palette.Tile, lot.variant),
		if detail >= 2 then M.CeramicTiles else M.Concrete,
		{
			shadow = false,
		}
	)
	for _, m in parts do
		local low = m ~= main and m.w * m.d < 290 -- ملحق صغير: مجلس أو غرفة سائق بدور واحد
		local h = if low then 11.4 else height
		Facade.mass(b, m, h, t, detail, if low then 1.6 else nil)
	end
	-- ملحق علوي متراجع عن الواجهة
	local roofY = height
	if floors == 2 and t.upper < 0.42 and main.d > 26 then
		local up = { x = main.x, z = main.z + main.d * 0.2, w = main.w - 5, d = main.d * 0.52 }
		b:Part(
			"UpperAnnex",
			Vector3.new(up.w, 11, up.d),
			Vector3.new(up.x, height + 5.5, up.z),
			t.wall,
			t.material
		)
		if detail >= 2 then
			Facade.row(
				b,
				lot,
				{},
				up,
				Facade.faces(up).front,
				3,
				height,
				t,
				detail,
				rng,
				{ width = 5, height = 4.6, sill = 3.6, spacing = 14 }
			)
			b:Part(
				"AnnexEdge",
				Vector3.new(up.w + 0.8, 0.6, up.d + 0.8),
				Vector3.new(up.x, height + 11.2, up.z),
				t.trim,
				M.Limestone
			)
			b:Cylinder(
				"Tank",
				5,
				5.2,
				Vector3.new(up.x - t.flip * up.w * 0.25, height + 14.2, up.z),
				Palette.White,
				M.SmoothPlastic
			)
		end
		roofY = height + 11
	else
		Facade.roof(b, main, height, t, detail, rng)
	end

	local yard = (main.z - main.d / 2) + D / 2
	local gateW = if W > 46 then 13.5 elseif W > 30 then 11.5 else 0
	local gateX = t.flip * (W / 2 - 2 - gateW / 2)
	local walkX = if gateW > 0 then gateX - t.flip * (gateW / 2 + 4.6) else 0
	Facade.fence(b, lot, t, detail, {
		gateX = if gateW > 0 then gateX else nil,
		gateWidth = gateW,
		doorX = if math.abs(walkX) < W / 2 - 3 then walkX else nil,
	})
	if detail == 1 then
		for floor = 1, floors do
			b:Part(
				"WindowBand",
				Vector3.new(main.w * 0.62, 4.6, 0.2),
				Vector3.new(
					main.x + t.flip * main.w * 0.06,
					1 + (floor - 0.48) * FLOOR,
					main.z - main.d / 2 - 0.1
				),
				Palette.Glass,
				M.Glass,
				{
					collide = false,
					shadow = false,
					tags = { "NightWindow" },
				}
			)
		end
		return
	end

	street(b, lot, parts, main, t, floors, height, detail, rng)
	Facade.others(b, lot, parts, main, floors, FLOOR, FLOOR + 1, t, detail, rng)
	if t.shade < 0.5 and yard > 17 and gateW > 0 then
		-- مظلة سيارات قماشية فوق المدخل
		local depth = yard - 3
		for index = 0, 2 do
			local tilt = (index - 1) * 14
			b:Part(
				"CarShade",
				Vector3.new((gateW + 1) / 3 + 0.2, 0.16, depth),
				CFrame.new(
					gateX + (index - 1) * (gateW + 1) / 3,
					11 - math.abs(index - 1) * 0.55,
					-D / 2 + 1.6 + depth / 2
				) * CFrame.Angles(0, 0, math.rad(-tilt)),
				if t.shade < 0.25 then rgb(206, 190, 156) else rgb(120, 104, 84),
				M.Fabric,
				{ collide = false }
			)
		end
		for _, side in { -1, 1 } do
			b:Part(
				"ShadePost",
				Vector3.new(0.4, 10.6, 0.4),
				Vector3.new(gateX + side * gateW * 0.46, 5.3, -D / 2 + 2 + depth),
				rgb(90, 88, 84),
				M.Metal,
				SMALL
			)
		end
	end

	if detail < 3 then
		return
	end
	if yard > 9 then
		local planted = -t.flip * (W / 2 - 4.4)
		if rng:NextNumber() < 0.6 and math.abs(planted - walkX) > 5 then
			PalmTreeGenerator.palm(
				b,
				CFrame.new(planted, 0, -D / 2 + math.min(5, yard / 2)),
				rng:NextNumber(17, 24),
				2,
				t.seed
			)
		end
		for index = 1, 2 do
			PalmTreeGenerator.bush(
				b,
				Vector3.new(planted + t.flip * index * 3.2, 0, -D / 2 + 3),
				rng:NextNumber(1.8, 2.8)
			)
		end
	end
	if roofY > height then
		b:Part(
			"RoofRail",
			Vector3.new(main.w - 2, 0.2, 0.2),
			Vector3.new(main.x, height + 4.8, main.z - main.d / 2 + 0.6),
			rgb(120, 118, 114),
			M.Metal,
			SMALL
		)
	end
end

-- بيت على حد الرصيف مباشرة: الباب والكراج في واجهة المبنى نفسه.
function VillaGenerator.house(b: any, lot: any, detail: number)
	local W, D = lot.size.X, lot.size.Z
	local t = VillaGenerator.traits(lot.variant)
	local rng = Random.new(t.seed)
	local floors = lot.floors or 2
	local parts = Facade.parts(lot)
	local main = Facade.main(parts)
	local height = floors * FLOOR + 1
	Facade.yard(b, lot, Facade.parts(lot), pick(Palette.Tile, lot.variant), M.Concrete)
	for _, m in parts do
		local low = m ~= main and m.w * m.d < 290
		Facade.mass(b, m, if low then 11.4 else height, t, detail, if low then 1.4 else 3.2)
	end
	-- الأحواش الجانبية والخلفية بينه وبين الجيران
	Facade.fence(b, lot, t, 1, {})
	Facade.roof(b, main, height, t, detail, rng)
	local front = Facade.faces(main).front
	local z = -D / 2 - 0.02
	local flush = main.z - main.d / 2 + D / 2 < 3
	local face = if flush then front.frame else CFrame.new(0, 0, z)
	local half = (if flush then main.w else W) / 2
	local garage = half * 2 > 27
	local garageX = t.flip * (half - 7.4)
	local doorX = if garage then garageX - t.flip * 10.4 else -t.flip * half * 0.3
	if garage then
		b:Part(
			"CarDoor",
			Vector3.new(11.4, 8.8, 0.5),
			face * CFrame.new(garageX, 4.4, 0),
			t.metal,
			M.Metal,
			{ shadow = false }
		)
	end
	b:Part(
		"Door",
		Vector3.new(4.6, 8, 0.5),
		face * CFrame.new(doorX, 4, 0),
		t.metal,
		M.Metal,
		{ shadow = false }
	)
	if detail == 1 then
		for floor = 1, floors do
			b:Part(
				"WindowBand",
				Vector3.new(main.w * 0.6, 4.2, 0.2),
				front.frame * CFrame.new(0, 1 + (floor - 0.4) * FLOOR, -0.1),
				Palette.Glass,
				M.Glass,
				{
					collide = false,
					shadow = false,
					tags = { "NightWindow" },
				}
			)
		end
		return
	end
	for floor = 1, floors do
		Facade.row(b, lot, parts, main, front, floor, (floor - 1) * FLOOR + 1, t, detail, rng, {
			width = if t.style == "modern" then 6 else 4,
			height = if floor == 1 and flush then 2.6 else 4.8,
			sill = if floor == 1 and flush then 8.6 else 4.2,
			spacing = 11,
			units = floor > 1,
		})
		if t.style ~= "plain" and floor < floors then
			b:Part(
				"Band",
				Vector3.new(main.w + 0.3, 0.7, 0.7),
				front.frame * CFrame.new(0, floor * FLOOR + 1, -0.1),
				t.trim,
				M.Limestone,
				{ shadow = false }
			)
		end
	end
	Facade.others(b, lot, parts, main, floors, FLOOR, FLOOR + 1, t, detail, rng)
	if t.style == "modern" or t.style == "stone" then
		b:Part(
			"Cladding",
			Vector3.new(6.4, height + 3.2, 0.5),
			front.frame * CFrame.new(-t.flip * (main.w / 2 - 3.2), (height + 3.2) / 2, 0),
			t.accent,
			t.accentMaterial,
			{ shadow = false }
		)
	end
	if detail < 3 then
		return
	end
	b:Part(
		"DoorHood",
		Vector3.new(6.4, 0.4, 2.6),
		face * CFrame.new(doorX, 9, -1.2),
		t.trim,
		M.Concrete,
		SMALL
	)
	if garage then
		for index = 1, 5 do
			b:Part(
				"Slat",
				Vector3.new(11.2, 0.12, 0.1),
				face * CFrame.new(garageX, index * 1.6, -0.28),
				t.metal:Lerp(Color3.new(), 0.3),
				M.Metal,
				SMALL
			)
		end
	end
	local lamp = b:Part(
		"DoorLamp",
		Vector3.new(0.7, 1.1, 0.6),
		face * CFrame.new(doorX + t.flip * 3.4, 8, -0.4),
		rgb(255, 226, 176),
		M.Neon,
		{
			collide = false,
			shadow = false,
			tags = { "NightWindow", "SmallProp" },
		}
	)
	b:Light(lamp, "PointLight", 14, 0.8, rgb(255, 206, 140), false)
	b:Part(
		"MeterBox",
		Vector3.new(2, 2.8, 0.6),
		face * CFrame.new(doorX - t.flip * 3.6, 3, -0.1),
		rgb(196, 190, 176),
		M.Metal,
		SMALL
	)
	b:Part(
		"HouseNumber",
		Vector3.new(1.6, 1, 0.12),
		face * CFrame.new(doorX - t.flip * 3.6, 6, -0.12),
		rgb(24, 92, 66),
		M.Metal,
		SMALL
	)
end

-- مبانٍ صغيرة حقيقية بين البيوت: غرف كهرباء الشارع وغرف الحراسة والملاحق.
function VillaGenerator.shed(b: any, lot: any, detail: number)
	local t = VillaGenerator.traits(lot.variant)
	local m = Facade.main(Facade.parts(lot))
	local kiosk = m.w * m.d < 260
	local height = if kiosk then 8.6 else 10.8
	local color = if kiosk then rgb(204, 194, 172) else t.wall
	Facade.yard(b, lot, Facade.parts(lot), Palette.Concrete, M.Concrete)
	b:Part(
		"Body",
		Vector3.new(m.w, height, m.d),
		Vector3.new(m.x, height / 2, m.z),
		color,
		if kiosk then M.Metal else M.Concrete
	)
	b:Part(
		"RoofSlab",
		Vector3.new(m.w + 0.8, 0.5, m.d + 0.8),
		Vector3.new(m.x, height + 0.25, m.z),
		t.trim,
		M.Concrete,
		{ shadow = false }
	)
	if detail == 1 then
		return
	end
	local face = Facade.faces(m).front.frame
	if kiosk then
		for index = -1, 1, 2 do
			b:Part(
				"Hatch",
				Vector3.new(m.w * 0.42, height - 1.8, 0.24),
				face * CFrame.new(index * m.w * 0.22, height / 2, 0),
				rgb(186, 176, 152),
				M.Metal,
				SMALL
			)
			for row = 1, if detail >= 3 then 4 else 0 do
				b:Part(
					"Louver",
					Vector3.new(m.w * 0.32, 0.2, 0.1),
					face * CFrame.new(index * m.w * 0.22, 1.6 + row * 0.7, -0.16),
					rgb(128, 120, 104),
					M.Metal,
					SMALL
				)
			end
		end
		b:Part(
			"Warning",
			Vector3.new(1.4, 1.4, 0.1),
			face * CFrame.new(-m.w * 0.22, height * 0.72, -0.18) * CFrame.Angles(0, 0, math.rad(45)),
			rgb(240, 196, 30),
			M.SmoothPlastic,
			SMALL
		)
	else
		b:Part(
			"Door",
			Vector3.new(math.min(4.4, m.w * 0.4), 7.6, 0.3),
			face * CFrame.new(-m.w * 0.2, 3.8, 0),
			t.metal,
			M.Metal,
			{ shadow = false }
		)
		if m.w > 13 then
			Facade.window(b, face * CFrame.new(m.w * 0.22, 6, 0), 3.4, 3.4, t, detail, false)
		end
	end
end

return VillaGenerator
