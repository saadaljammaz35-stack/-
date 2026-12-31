--!strict
-- العمائر والمباني التجارية والمستودعات والقاعات والمدارس على أشكالها الحقيقية. نفس درجات التفصيل 1..3.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Palette = require(script.Parent.Parent.Palette)
local Facade = require(script.Parent.Facade)
local ShopSigns = require(ReplicatedStorage.Shared.Config.ShopSigns)

local ApartmentGenerator = {}
local M = Enum.Material
local rgb = Color3.fromRGB
local pick = Facade.pick
local SMALL = Facade.SMALL

local function traits(variant: number, salt: number): (any, Random)
	local rng = Random.new(variant * 104729 + salt)
	local cladding = rng:NextNumber() < 0.45
	return {
		wall = pick(Palette.Walls, rng:NextInteger(0, 60)),
		accent = pick(Palette.Stone, rng:NextInteger(0, 60)),
		trim = pick(Palette.Trim, rng:NextInteger(0, 60)),
		metal = pick(Palette.Metal, rng:NextInteger(0, 60)),
		frame = if rng:NextNumber() < 0.6 then rgb(50, 50, 52) else rgb(220, 216, 206),
		material = if cladding then M.Limestone else M.Concrete,
		accentMaterial = M.Limestone,
	},
		rng
end

local function ground(b: any, lot: any, detail: number)
	Facade.yard(
		b,
		lot,
		Facade.parts(lot),
		pick(Palette.Tile, lot.variant),
		if detail >= 2 then M.Pavement else M.Concrete
	)
end

function ApartmentGenerator.build(b: any, lot: any, detail: number, options: { shops: boolean? }?)
	local shops = options ~= nil and (options :: any).shops == true
	local t, rng = traits(lot.variant, 7)
	local floors = math.max(lot.floors or 3, if shops then 1 else 2)
	local fh = 11.8
	local base = if shops then 15 else 12.6
	local height = base + (floors - 1) * fh
	local parts = Facade.parts(lot)
	local main = Facade.main(parts)
	ground(b, lot, detail)
	for _, m in parts do
		local low = m ~= main and m.w * m.d < 330
		Facade.mass(b, m, if low then base else height, t, detail, 3.8)
	end
	Facade.roof(b, main, height, t, detail, rng)
	local front = Facade.faces(main).front
	local face, half = front.frame, main.w / 2
	if detail == 1 then
		for floor = 2, floors do
			b:Part(
				"WindowBand",
				Vector3.new(main.w * 0.8, 4.6, 0.2),
				face * CFrame.new(0, base + (floor - 1.5) * fh, -0.1),
				Palette.Glass,
				M.Glass,
				{ collide = false, shadow = false, tags = { "NightWindow" } }
			)
		end
		b:Part(
			"GroundBand",
			Vector3.new(main.w + 0.3, base, 0.5),
			face * CFrame.new(0, base / 2, 0),
			t.accent,
			M.Limestone,
			{
				shadow = false,
			}
		)
		return
	end

	local balconies = not shops and rng:NextNumber() < 0.7
	local wide = main.w > 34
	for floor = 2, floors do
		local y = base + (floor - 2) * fh
		b:Part(
			"Band",
			Vector3.new(main.w + 0.5, 0.7, 0.9),
			face * CFrame.new(0, y, -0.1),
			t.trim,
			M.Limestone,
			{ shadow = false }
		)
		Facade.row(b, lot, parts, main, front, floor, y, t, detail, rng, {
			width = if shops then 7 else 5.4,
			height = 5.6,
			sill = 3.6,
			spacing = 13,
			units = true,
			night = 0.55,
			skip = function(x: number): boolean
				return not shops and math.abs(x) < 4
			end,
		})
		if balconies and wide then
			for _, side in { -1, 1 } do
				local x = side * (half - 7.4)
				b:Part(
					"Balcony",
					Vector3.new(10, 0.7, 4),
					face * CFrame.new(x, y + 1, -2),
					t.trim,
					M.Concrete
				)
				b:Part(
					"BalconyRail",
					Vector3.new(10, 3.2, 0.3),
					face * CFrame.new(x, y + 2.8, -3.9),
					t.accent,
					M.Concrete
				)
				b:Part(
					"BalconyDoor",
					Vector3.new(4.6, 7.4, 0.36),
					face * CFrame.new(x, y + 5, 0),
					Palette.Glass,
					M.Glass,
					{
						collide = false,
						shadow = false,
						reflectance = 0.18,
					}
				)
			end
		end
	end
	Facade.others(b, lot, parts, main, floors, fh, base, t, detail, rng)
	if not shops then
		-- عمود الدرج: شريط زجاجي طويل فوق المدخل
		b:Part(
			"StairStrip",
			Vector3.new(5, height - base - 2, 0.5),
			face * CFrame.new(0, (height + base) / 2, 0),
			t.accent,
			M.Limestone,
			{
				shadow = false,
			}
		)
		b:Part(
			"StairGlass",
			Vector3.new(2.4, math.max(2, height - base - 5), 0.7),
			face * CFrame.new(0, (height + base) / 2, 0),
			Palette.Glass,
			M.Glass,
			{
				collide = false,
				shadow = false,
				tags = { "NightWindow" },
			}
		)
		b:Part(
			"Lobby",
			Vector3.new(math.min(15, main.w * 0.5), 11, 0.8),
			face * CFrame.new(0, 5.5, -0.1),
			t.accent,
			M.Marble
		)
		b:Part(
			"LobbyDoor",
			Vector3.new(math.min(8, main.w * 0.3), 8.8, 0.4),
			face * CFrame.new(0, 4.4, -0.5),
			Palette.Glass,
			M.Glass,
			{
				transparency = 0.25,
				tags = { "NightWindow" },
			}
		)
		b:Part(
			"LobbyCanopy",
			Vector3.new(math.min(17, main.w * 0.56), 0.8, 5),
			face * CFrame.new(0, 11.6, -2.4),
			t.trim,
			M.Concrete
		)
		Facade.row(b, lot, parts, main, front, 1, 0, t, detail, rng, {
			width = 5.4,
			height = 4.2,
			sill = 4.4,
			spacing = 13,
			skip = function(x: number): boolean
				return math.abs(x) < 10
			end,
		})
		if detail >= 3 and lot.name then
			local plate = b:Part(
				"NamePlate",
				Vector3.new(12, 1.8, 0.2),
				face * CFrame.new(0, 10, -0.7),
				rgb(40, 38, 36),
				M.Metal,
				{
					collide = false,
					shadow = false,
				}
			)
			b:Sign(plate, lot.name, Enum.NormalId.Front, Palette.Gold, true)
		end
		return
	end

	-- محلات الدور الأرضي بلوحاتها
	local units = math.clamp(math.floor(main.w / 17 + 0.3), 1, 7)
	local pitch = main.w / units
	for unit = 1, units do
		local x = -half + pitch * (unit - 0.5)
		local name, color = ShopSigns.For(lot.tags, unit, lot.variant)
		b:Part(
			"ShopGlass",
			Vector3.new(pitch - 2.2, 9.4, 0.4),
			face * CFrame.new(x, 5, -0.05),
			Palette.Glass,
			M.Glass,
			{
				reflectance = 0.2,
				tags = { "NightWindow" },
			}
		)
		b:Part(
			"ShopFrame",
			Vector3.new(pitch - 1.4, 0.7, 0.6),
			face * CFrame.new(x, 10, -0.05),
			t.frame,
			M.Metal,
			{ shadow = false }
		)
		local board = b:Part(
			"ShopBoard",
			Vector3.new(pitch - 1.2, 3.2, 0.9),
			face * CFrame.new(x, 12.2, -0.4),
			color,
			M.SmoothPlastic,
			{
				collide = false,
			}
		)
		if detail >= 3 then
			b:Sign(board, name, Enum.NormalId.Front, Palette.White, true)
			b:Part(
				"BoardLight",
				Vector3.new(pitch - 1.2, 0.14, 0.14),
				face * CFrame.new(x, 10.5, -0.86),
				rgb(255, 240, 210),
				M.Neon,
				{
					collide = false,
					shadow = false,
					tags = { "NightWindow", "SmallProp" },
				}
			)
			b:Part(
				"DoorSplit",
				Vector3.new(0.2, 9.4, 0.5),
				face * CFrame.new(x + pitch * 0.14, 5, -0.06),
				t.frame,
				M.Metal,
				SMALL
			)
			b:Part(
				"DoorSplit",
				Vector3.new(0.2, 9.4, 0.5),
				face * CFrame.new(x - pitch * 0.14, 5, -0.06),
				t.frame,
				M.Metal,
				SMALL
			)
		end
		b:Part(
			"ShopPier",
			Vector3.new(1.3, base - 1, 0.9),
			face * CFrame.new(-half + pitch * (unit - 1) + 0.5, (base - 1) / 2, -0.05),
			t.accent,
			M.Limestone,
			{
				shadow = false,
			}
		)
	end
end

-- قاعة أو مستودع أو سوق كبير: كتلة عالية بمدخل واسع وألواح معدنية.
function ApartmentGenerator.hall(b: any, lot: any, detail: number)
	local t, rng = traits(lot.variant, 19)
	local parts = Facade.parts(lot)
	local main = Facade.main(parts)
	local party = lot.tags ~= nil and string.find(lot.tags, "e") ~= nil
	local height = if party then 24 else 21 + rng:NextInteger(0, 5)
	ground(b, lot, detail)
	for _, m in parts do
		Facade.mass(b, m, if m == main then height else height * 0.72, t, detail, 2.6)
	end
	local front = Facade.faces(main).front
	local face = front.frame
	b:Part(
		"Entrance",
		Vector3.new(math.min(26, main.w * 0.6), height * 0.66, 1.2),
		face * CFrame.new(0, height * 0.33, 0),
		t.accent,
		M.Limestone,
		{
			shadow = false,
		}
	)
	if detail == 1 then
		return
	end
	b:Part(
		"Doors",
		Vector3.new(math.min(14, main.w * 0.34), 10.6, 0.4),
		face * CFrame.new(0, 5.3, -0.6),
		Palette.Glass,
		M.Glass,
		{
			reflectance = 0.18,
			tags = { "NightWindow" },
		}
	)
	local count = math.clamp(math.floor(main.w / 12), 2, 12)
	for index = 1, count do
		local x = -main.w / 2 + main.w * (index - 0.5) / count
		if math.abs(x) > math.min(15, main.w * 0.32) then
			b:Part(
				"Pilaster",
				Vector3.new(1.6, height, 0.7),
				face * CFrame.new(x, height / 2, 0),
				t.trim,
				M.Concrete,
				{ shadow = false }
			)
			b:Part(
				"HighWindow",
				Vector3.new(6, 3, 0.4),
				face * CFrame.new(x + 5, height * 0.72, 0),
				Palette.Glass,
				M.Glass,
				{
					collide = false,
					shadow = false,
					tags = { "NightWindow" },
				}
			)
		end
	end
	if detail >= 3 then
		local name, color = ShopSigns.For(lot.tags or "g", 1, lot.variant)
		if lot.tags or lot.variant % 3 == 0 then
			local board = b:Part(
				"HallBoard",
				Vector3.new(math.min(24, main.w * 0.5), 4, 0.5),
				face * CFrame.new(0, height * 0.66 - 3, -0.8),
				color,
				M.SmoothPlastic,
				{
					collide = false,
					shadow = false,
				}
			)
			b:Sign(board, name, Enum.NormalId.Front, Palette.White, true)
		end
		for index = 1, math.clamp(math.floor(main.w / 26), 1, 4) do
			b:Part(
				"PackageUnit",
				Vector3.new(8, 4.6, 5),
				Vector3.new(
					main.x - main.w / 2 + main.w * (index - 0.5) / math.clamp(math.floor(main.w / 26), 1, 4),
					height + 2.3,
					main.z
				),
				rgb(206, 204, 198),
				M.Metal,
				{ tags = { "SmallProp" } }
			)
		end
	end
end

-- مباني المدارس الحقيقية: صفوف نوافذ متساوية وسور ولوحة.
function ApartmentGenerator.school(b: any, lot: any, detail: number)
	local t, rng = traits(lot.variant, 5)
	t.wall, t.accent, t.trim, t.material =
		rgb(226, 206, 168), rgb(150, 84, 52), rgb(240, 232, 214), M.Concrete
	local parts = Facade.parts(lot)
	local floors = lot.floors or 2
	local height = floors * Facade.FLOOR + 1
	ground(b, lot, detail)
	for _, m in parts do
		Facade.mass(b, m, height, t, detail, 3.4)
		if detail >= 2 then
			local faces = Facade.faces(m)
			for floor = 1, floors do
				for _, face in
					if detail >= 3
						then { faces.front, faces.back, faces.left, faces.right }
						else { faces.front }
				do
					Facade.row(
						b,
						lot,
						parts,
						m,
						face,
						floor,
						(floor - 1) * Facade.FLOOR + 1,
						t,
						detail,
						rng,
						{
							width = 6,
							height = 4.6,
							sill = 4.4,
							spacing = 9.5,
							night = 0.1,
						}
					)
				end
			end
			b:Part(
				"SchoolBand",
				Vector3.new(m.w + 0.3, 1.6, m.d + 0.3),
				Vector3.new(m.x, Facade.FLOOR + 0.6, m.z),
				t.accent,
				M.Concrete,
				{
					shadow = false,
				}
			)
		end
	end
	local main = Facade.main(parts)
	local face = Facade.faces(main).front.frame
	b:Part(
		"Entry",
		Vector3.new(math.min(12, main.w * 0.4), 11, 1),
		face * CFrame.new(0, 5.5, 0),
		t.accent,
		M.Limestone,
		{ shadow = false }
	)
	if detail >= 3 then
		b:Part(
			"EntryDoor",
			Vector3.new(math.min(7, main.w * 0.25), 8.4, 0.4),
			face * CFrame.new(0, 4.2, -0.5),
			rgb(60, 76, 92),
			M.Metal,
			SMALL
		)
		local plate = b:Part(
			"SchoolPlate",
			Vector3.new(math.min(14, main.w * 0.46), 2.2, 0.2),
			face * CFrame.new(0, 12.4, -0.5),
			rgb(24, 92, 66),
			M.Metal,
			{
				collide = false,
				shadow = false,
			}
		)
		b:Sign(plate, "مدرسة", Enum.NormalId.Front, Palette.White, false)
	end
end

return ApartmentGenerator
