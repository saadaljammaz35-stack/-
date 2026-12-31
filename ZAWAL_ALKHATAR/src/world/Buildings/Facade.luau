--!strict
-- أدوات الواجهات المشتركة: كتلة المبنى على شكلها الحقيقي (مستطيلات lot.parts)، والنوافذ، والدروة، والسطح، والسور.
-- كل وجه له إطار محلي: الأصل في منتصف الجدار عند الأرض، و-Z يتجه إلى الخارج.
local Palette = require(script.Parent.Parent.Palette)

local Facade = {}
local M = Enum.Material

export type Mass = { x: number, z: number, w: number, d: number }
export type Look = {
	wall: Color3,
	accent: Color3,
	trim: Color3,
	metal: Color3,
	frame: Color3,
	material: Enum.Material,
	accentMaterial: Enum.Material,
}
export type Face = { frame: CFrame, length: number, name: string }

Facade.FLOOR = 12.4 -- ارتفاع الدور بالـ studs (3.47 م)

function Facade.pick(list: { any }, n: number): any
	return list[n % #list + 1]
end

function Facade.parts(lot: any): { Mass }
	if lot.parts and #lot.parts > 0 then
		return lot.parts
	end
	return { { x = 0, z = lot.size.Z * 0.08, w = lot.size.X - 11, d = lot.size.Z * 0.68 } }
end

-- أرضية الأرض كلها، أو تحت المبنى فقط إذا كان شكله منحنيًا مع الشارع (العلامة x).
function Facade.yard(b: any, lot: any, parts: { Mass }, color: Color3, material: Enum.Material)
	if not Facade.bent(lot) then
		b:Part(
			"Yard",
			Vector3.new(lot.size.X, 1, lot.size.Z),
			Vector3.new(0, -0.5, 0),
			color,
			material,
			{ shadow = false }
		)
		return
	end
	for index, m in parts do
		b:Part(
			"Yard",
			Vector3.new(m.w + 0.6, 1, m.d + 0.6),
			Vector3.new(m.x, -0.5 - index * 0.01, m.z),
			color,
			material,
			{ shadow = false }
		)
	end
end

function Facade.bent(lot: any): boolean
	return lot.open ~= nil and string.find(lot.open, "x", 1, true) ~= nil
end

-- الكتلة الرئيسية: الأكبر مساحة، مع أفضلية لما يطل على الشارع.
function Facade.main(parts: { Mass }): Mass
	local best, score = parts[1], -math.huge
	for _, m in parts do
		local value = m.w * m.d - (m.z - m.d / 2) * m.w * 0.5
		if value > score then
			best, score = m, value
		end
	end
	return best
end

function Facade.inside(parts: { Mass }, x: number, z: number, except: Mass?): boolean
	for _, m in parts do
		if m ~= except and math.abs(x - m.x) < m.w / 2 + 0.3 and math.abs(z - m.z) < m.d / 2 + 0.3 then
			return true
		end
	end
	return false
end

function Facade.faces(m: Mass): { front: Face, back: Face, left: Face, right: Face }
	return {
		front = { frame = CFrame.new(m.x, 0, m.z - m.d / 2), length = m.w, name = "front" },
		back = {
			frame = CFrame.new(m.x, 0, m.z + m.d / 2) * CFrame.Angles(0, math.pi, 0),
			length = m.w,
			name = "back",
		},
		left = {
			frame = CFrame.new(m.x - m.w / 2, 0, m.z) * CFrame.Angles(0, math.rad(90), 0),
			length = m.d,
			name = "left",
		},
		right = {
			frame = CFrame.new(m.x + m.w / 2, 0, m.z) * CFrame.Angles(0, math.rad(-90), 0),
			length = m.d,
			name = "right",
		},
	}
end

local SOFT = { collide = false, shadow = false }
local SMALL = { collide = false, shadow = false, tags = { "SmallProp" } }
Facade.SMALL = SMALL

-- نافذة ألمنيوم غائرة: إطار، زجاج، قائم وعارضة، وعتبة حجرية.
function Facade.window(
	b: any,
	frame: CFrame,
	w: number,
	h: number,
	look: Look,
	detail: number,
	night: boolean,
	arched: boolean?
)
	b:Part("WindowFrame", Vector3.new(w + 0.7, h + 0.7, 0.3), frame, look.frame, M.Metal, SOFT)
	b:Part("Window", Vector3.new(w, h, 0.36), frame * CFrame.new(0, 0, -0.02), Palette.Glass, M.Glass, {
		collide = false,
		shadow = false,
		reflectance = 0.18,
		tags = if night then { "NightWindow" } else nil,
	})
	if arched then
		b:Cylinder(
			"WindowArch",
			w + 0.7,
			0.3,
			frame * CFrame.new(0, h / 2, 0) * CFrame.Angles(math.rad(90), 0, 0),
			look.frame,
			M.Metal,
			SOFT
		)
	end
	if detail >= 3 then
		b:Part("Mullion", Vector3.new(0.16, h, 0.46), frame, look.frame, M.Metal, SMALL)
		if h > 5.6 then
			b:Part(
				"Transom",
				Vector3.new(w, 0.16, 0.46),
				frame * CFrame.new(0, h * 0.22, 0),
				look.frame,
				M.Metal,
				SMALL
			)
		end
		b:Part(
			"Sill",
			Vector3.new(w + 1.6, 0.35, 0.9),
			frame * CFrame.new(0, -h / 2 - 0.45, -0.25),
			look.trim,
			M.Limestone,
			SMALL
		)
	end
end

export type RowOptions = {
	width: number?,
	height: number?,
	spacing: number?,
	sill: number?,
	night: number?,
	skip: ((x: number, floor: number) -> boolean)?,
	arched: boolean?,
	units: boolean?,
}

-- صف نوافذ على وجه كامل. لا توضع نافذة داخل كتلة مجاورة ولا على جدار ملاصق للجار.
function Facade.row(
	b: any,
	lot: any,
	parts: { Mass },
	m: Mass,
	face: Face,
	floor: number,
	y: number,
	look: Look,
	detail: number,
	rng: Random,
	options: RowOptions?
)
	local o: RowOptions = options or {}
	local w, h = o.width or 5, o.height or 5.4
	local usable = face.length - 5
	local count =
		math.clamp(math.floor(usable / (o.spacing or 13) + 0.35), if usable > w + 1 then 1 else 0, 9)
	for index = 1, count do
		local x = -usable / 2 + usable * (index - 0.5) / count
		local night = rng:NextNumber() < (o.night or 0.5)
		local cooled = rng:NextNumber() < 0.45
		if o.skip and o.skip(x, floor) then
			continue
		end
		local out = face.frame * Vector3.new(x, 0, -2.2)
		local beyond = if out.X > lot.size.X / 2
			then "r"
			elseif out.X < -lot.size.X / 2 then "l"
			elseif out.Z > lot.size.Z / 2 then "b"
			else nil
		if beyond and not (lot.open and string.find(lot.open, beyond, 1, true)) then
			continue -- جدار ملاصق للجار
		end
		if Facade.inside(parts, out.X, out.Z, m) then
			continue
		end
		Facade.window(
			b,
			face.frame * CFrame.new(x, y + (o.sill or 4) + h / 2, 0),
			w,
			h,
			look,
			detail,
			night,
			o.arched
		)
		if o.units and cooled and detail >= 3 then
			Facade.airConditioner(b, face.frame * CFrame.new(x + w / 2 + 2.6, y + 2.4, 0))
		end
	end
end

-- نوافذ الجوانب والخلف لكل الكتل، وواجهات الكتل الثانوية (التفصيل الكامل فقط يفتح الجوانب).
function Facade.others(
	b: any,
	lot: any,
	parts: { Mass },
	main: Mass,
	floors: number,
	floorHeight: number,
	base: number,
	look: Look,
	detail: number,
	rng: Random
)
	for _, m in parts do
		local faces = Facade.faces(m)
		local low = m ~= main and m.w * m.d < 290
		for floor = 1, if low then 1 else floors do
			local y = if floor == 1 then 0 else base + (floor - 2) * floorHeight
			if m ~= main then
				Facade.row(
					b,
					lot,
					parts,
					m,
					faces.front,
					floor,
					y,
					look,
					detail,
					rng,
					{ width = 4, height = 4.6, sill = 4.6 }
				)
			end
			if detail >= 3 then
				for _, face in { faces.left, faces.right, faces.back } do
					Facade.row(b, lot, parts, m, face, floor, y, look, detail, rng, {
						width = 3.4,
						height = 4.2,
						sill = 5,
						spacing = 17,
						night = 0.35,
						units = true,
					})
				end
			end
		end
	end
end

-- وحدة خارجية لمكيف سبليت على حامل.
function Facade.airConditioner(b: any, frame: CFrame)
	local shell = Color3.fromRGB(224, 222, 214)
	b:Part("ACUnit", Vector3.new(3, 2.2, 1.2), frame * CFrame.new(0, 0, -0.9), shell, M.Metal, {
		collide = false,
		tags = { "SmallProp" },
	})
	b:Cylinder(
		"ACFan",
		1.8,
		0.1,
		frame * CFrame.new(-0.4, 0, -1.53) * CFrame.Angles(math.rad(90), 0, 0),
		Color3.fromRGB(52, 54, 56),
		M.Metal,
		SMALL
	)
	b:Part(
		"ACPipe",
		Vector3.new(0.22, 3.4, 0.22),
		frame * CFrame.new(1.2, 2.4, -0.2),
		Color3.fromRGB(236, 234, 228),
		M.Plastic,
		SMALL
	)
end

-- كتلة مبنى بدروتها وحافتها.
function Facade.mass(b: any, m: Mass, height: number, look: Look, detail: number, parapet: number?)
	b:Part("Body", Vector3.new(m.w, height, m.d), Vector3.new(m.x, height / 2, m.z), look.wall, look.material)
	if detail < 2 then
		return
	end
	local p = parapet or 3.6
	local t = 0.8
	for _, side in { -1, 1 } do
		b:Part(
			"ParapetX",
			Vector3.new(m.w, p, t),
			Vector3.new(m.x, height + p / 2, m.z + side * (m.d / 2 - t / 2)),
			look.wall,
			look.material
		)
		b:Part(
			"ParapetZ",
			Vector3.new(t, p, m.d - t * 2),
			Vector3.new(m.x + side * (m.w / 2 - t / 2), height + p / 2, m.z),
			look.wall,
			look.material
		)
		if detail >= 3 then
			b:Part(
				"CopingX",
				Vector3.new(m.w + 0.4, 0.3, t + 0.4),
				Vector3.new(m.x, height + p + 0.15, m.z + side * (m.d / 2 - t / 2)),
				look.trim,
				M.Limestone,
				SOFT
			)
			b:Part(
				"CopingZ",
				Vector3.new(t + 0.4, 0.3, m.d - t * 2),
				Vector3.new(m.x + side * (m.w / 2 - t / 2), height + p + 0.15, m.z),
				look.trim,
				M.Limestone,
				SOFT
			)
		end
	end
end

-- سطح سعودي: بيت الدرج، خزانات بيضاء على قاعدة، وحدات تكييف، صحن لاقط.
function Facade.roof(b: any, m: Mass, height: number, look: Look, detail: number, rng: Random)
	local flip = if rng:NextNumber() < 0.5 then 1 else -1
	local sw, sd = math.min(13, m.w * 0.42), math.min(14, m.d * 0.42)
	local sx, sz = m.x + flip * (m.w / 2 - sw / 2 - 1.4), m.z + m.d / 2 - sd / 2 - 1.4
	b:Part("StairRoom", Vector3.new(sw, 9, sd), Vector3.new(sx, height + 4.5, sz), look.wall, look.material)
	if detail < 2 then
		return
	end
	local tank = math.min(5.6, m.w * 0.24)
	for index = 0, if m.w * m.d > 2600 then 1 else 0 do
		local x = sx - flip * (sw / 2 + tank * 0.75 + index * (tank + 1))
		b:Part(
			"TankStand",
			Vector3.new(tank, 1, tank),
			Vector3.new(x, height + 0.5, sz + sd / 2 - tank / 2),
			Palette.Concrete,
			M.Concrete,
			SOFT
		)
		b:Cylinder(
			"Tank",
			tank,
			tank * 1.05,
			Vector3.new(x, height + 1 + tank * 0.52, sz + sd / 2 - tank / 2),
			if rng:NextNumber() < 0.7 then Palette.White else Color3.fromRGB(214, 200, 168),
			M.SmoothPlastic
		)
		if detail >= 3 then
			b:Cylinder(
				"TankLid",
				tank * 0.42,
				0.5,
				Vector3.new(x, height + 1.2 + tank * 1.05, sz + sd / 2 - tank / 2),
				Color3.fromRGB(70, 110, 160),
				M.SmoothPlastic,
				SMALL
			)
		end
	end
	if detail < 3 then
		return
	end
	b:Part(
		"RoofDoor",
		Vector3.new(4, 7.4, 0.2),
		Vector3.new(sx, height + 3.8, sz - sd / 2 - 0.08),
		look.metal,
		M.Metal,
		SMALL
	)
	for index = 0, math.clamp(math.floor(m.w / 14), 1, 3) - 1 do
		local frame = CFrame.new(m.x - flip * (m.w * 0.3 - index * 4.6), height + 1.4, m.z - m.d * 0.12)
		b:Part("RoofAC", Vector3.new(3.2, 2.6, 1.6), frame, Color3.fromRGB(222, 220, 212), M.Metal, SMALL)
	end
	b:Cylinder(
		"Dish",
		3.2,
		0.2,
		CFrame.new(m.x - flip * m.w * 0.32, height + 5, m.z - m.d * 0.3)
			* CFrame.Angles(math.rad(52), math.rad(28), 0),
		Color3.fromRGB(226, 226, 222),
		M.Metal,
		SMALL
	)
	b:Part(
		"DishPole",
		Vector3.new(0.3, 4.6, 0.3),
		Vector3.new(m.x - flip * m.w * 0.32, height + 2.3, m.z - m.d * 0.3 + 0.6),
		Color3.fromRGB(150, 150, 150),
		M.Metal,
		SMALL
	)
end

export type FenceOptions = { gateX: number?, gateWidth: number?, doorX: number?, height: number? }

-- سور الأرض: خلفي وجانبي دائمًا، والأمامي ببوابة سيارة وباب مشاة بينهما أكتاف ولمبات.
function Facade.fence(b: any, lot: any, look: Look, detail: number, options: FenceOptions)
	if Facade.bent(lot) then
		return
	end
	local W, D = lot.size.X, lot.size.Z
	local h, t, e = options.height or 9.4, 0.8, 0.12
	local front = -D / 2 + e + t / 2
	b:Part(
		"WallBack",
		Vector3.new(W - e * 2, h, t),
		Vector3.new(0, h / 2, D / 2 - e - t / 2),
		look.wall,
		look.material
	)
	for _, side in { -1, 1 } do
		b:Part(
			"WallSide",
			Vector3.new(t, h, D - (e + t) * 2),
			Vector3.new(side * (W / 2 - e - t / 2), h / 2, 0),
			look.wall,
			look.material
		)
	end
	local gateX, gateW, doorX = options.gateX, options.gateWidth or 13, options.doorX
	if detail < 2 then
		b:Part(
			"WallFront",
			Vector3.new(W - e * 2, h, t),
			Vector3.new(0, h / 2, front),
			look.wall,
			look.material
		)
		if gateX then
			b:Part(
				"CarGate",
				Vector3.new(gateW - 0.6, h - 1, 0.2),
				Vector3.new(gateX, (h - 1) / 2, front - t / 2 - 0.1),
				look.metal,
				M.Metal,
				SOFT
			)
		end
		return
	end
	local openings = {}
	if gateX then
		table.insert(openings, { at = gateX, width = gateW, bottom = 0, top = h })
	end
	if doorX then
		table.insert(openings, { at = doorX, width = 4.6, bottom = 0, top = 8 })
	end
	b:Wall("WallFront", "x", front, -W / 2 + e, W / 2 - e, 0, h, t, look.wall, look.material, openings)
	b:Part(
		"WallBase",
		Vector3.new(W - e * 2, 0.9, 0.16),
		Vector3.new(0, 0.45, front - t / 2 - 0.08),
		look.accent,
		M.Slate,
		SOFT
	)
	if gateX then
		b:Part(
			"CarGate",
			Vector3.new(gateW - 0.3, h - 0.6, 0.3),
			Vector3.new(gateX, h / 2 - 0.1, front),
			look.metal,
			M.Metal
		)
		if not doorX or math.abs(doorX - gateX) > gateW / 2 + 2.4 then
			for _, side in { -1, 1 } do
				local x = gateX + side * (gateW / 2 + 0.7)
				if math.abs(x) < W / 2 - 0.8 then
					b:Part(
						"GatePillar",
						Vector3.new(1.4, h + 1.2, 1.4),
						Vector3.new(x, (h + 1.2) / 2, front),
						look.accent,
						look.accentMaterial
					)
					if detail >= 3 then
						local lamp = b:Part(
							"GateLamp",
							Vector3.new(0.9, 1.2, 0.9),
							Vector3.new(x, h + 1.8, front),
							Color3.fromRGB(255, 226, 176),
							M.Neon,
							{ collide = false, shadow = false, tags = { "NightWindow", "SmallProp" } }
						)
						if side < 0 then
							b:Light(lamp, "PointLight", 16, 0.9, Color3.fromRGB(255, 206, 140), false)
						end
					end
				end
			end
		end
	end
	if doorX then
		b:Part("WalkDoor", Vector3.new(4.4, 7.9, 0.3), Vector3.new(doorX, 3.95, front), look.metal, M.Metal)
	end
	if detail < 3 then
		return
	end
	if gateX then
		-- نقشة البوابة الحديدية: قوائم رفيعة وعارضتان بلون ذهبي مطفأ
		local bar = look.metal:Lerp(Palette.Gold, 0.35)
		for index = 0, math.floor(gateW / 1.7) - 1 do
			b:Part(
				"GateBar",
				Vector3.new(0.22, h - 1.6, 0.16),
				Vector3.new(gateX - gateW / 2 + 1 + index * 1.7, h / 2 - 0.1, front - 0.22),
				bar,
				M.Metal,
				SMALL
			)
		end
		for _, y in { 1.2, h * 0.72 } do
			b:Part(
				"GateRail",
				Vector3.new(gateW - 0.6, 0.36, 0.2),
				Vector3.new(gateX, y, front - 0.24),
				bar,
				M.Metal,
				SMALL
			)
		end
		b:Part(
			"Driveway",
			Vector3.new(gateW, 0.1, 5.4),
			CFrame.new(gateX, -0.18, -D / 2 - 2.5) * CFrame.Angles(math.rad(3.4), 0, 0),
			Color3.fromRGB(160, 154, 144),
			M.Concrete,
			SOFT
		)
	end
	local plateX = if doorX then doorX + (if doorX < 0 then 3.6 else -3.6) else 0
	b:Part(
		"HouseNumber",
		Vector3.new(1.7, 1.1, 0.12),
		Vector3.new(plateX, 6.2, front - t / 2 - 0.08),
		Color3.fromRGB(24, 92, 66),
		M.Metal,
		SOFT
	)
	b:Part(
		"MeterBox",
		Vector3.new(2.2, 3, 0.5),
		Vector3.new(plateX, 3.1, front - t / 2 - 0.2),
		Color3.fromRGB(196, 190, 176),
		M.Metal,
		SMALL
	)
end

return Facade
