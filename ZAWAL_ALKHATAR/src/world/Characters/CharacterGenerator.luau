--!strict
-- شخصيات R15 بمفاصل قياسية (تعمل عليها حركات Roblox الافتراضية) ومقاسات بشرية، مع ملابس سعودية مبنية بالقطع كبديل.
local CharacterGenerator = {}
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local BodyRig = require(ReplicatedStorage.Shared.Config.BodyRig)

local M = Enum.Material
local rgb = Color3.fromRGB

export type Look = {
	skin: Color3?,
	hair: Color3?,
	beard: string?,
	outfit: string?,
	accent: Color3?,
	scale: number?,
	glasses: boolean?,
	female: boolean?,
	face: string?, -- اسم الرأس في Shared/Meshes/People
}

-- القطع المبنية مرسومة على هيكل مكعبات قياسي، وهذي النسب تقيسها على الهيكل البشري.
-- تظهر فقط إذا تعذر تحميل الشبكات الناعمة على جهاز اللاعب.
local FIT: { [string]: Vector3 } = {
	Head = Vector3.new(0.6, 0.62, 0.62),
	UpperTorso = Vector3.new(0.7, 0.98, 0.72),
	LowerTorso = Vector3.new(0.7, 1.1, 0.74),
	UpperArm = Vector3.new(0.6, 1.14, 0.6),
	LowerArm = Vector3.new(0.62, 1.15, 0.62),
	Hand = Vector3.new(0.6, 1.06, 0.66),
	UpperLeg = Vector3.new(0.68, 1.7, 0.68),
	LowerLeg = Vector3.new(0.68, 1.56, 0.68),
	Foot = Vector3.new(0.6, 1, 0.84),
}
local function fit(limb: string): Vector3
	return FIT[limb] or FIT[(string.gsub(string.gsub(limb, "^Left", ""), "^Right", ""))]
end

CharacterGenerator.Outfits =
	{ "thobe", "military", "sport", "sleep", "abaya", "home", "child", "doctor", "worker" }

local function piece(
	model: Instance,
	limb: string,
	group: string,
	size: Vector3,
	cf: CFrame,
	color: Color3,
	material: Enum.Material?,
	shape: string?
): any
	local base = model:FindFirstChild(limb) :: any
	if not base then
		return nil
	end
	local scale: number = (model:GetAttribute("BodyScale") or 1) :: any
	local part = Instance.new("Part")
	part.Name = group
	-- القطعة قد تكون مدارة، فنقيس كل محور من محاورها بنسبته على الطرف.
	local ratio = fit(limb)
	local along = cf:VectorToObjectSpace(Vector3.xAxis * ratio.X):Abs()
		+ cf:VectorToObjectSpace(Vector3.yAxis * ratio.Y):Abs()
		+ cf:VectorToObjectSpace(Vector3.zAxis * ratio.Z):Abs()
	part.Size = size * along * scale
	part.Color = color
	part.Material = material or M.SmoothPlastic
	part.TopSurface, part.BottomSurface = Enum.SurfaceType.Smooth, Enum.SurfaceType.Smooth
	if shape == "ball" then
		-- Ball parts are always round in Roblox, so a sphere mesh carries the head's ellipsoid.
		local mesh = Instance.new("SpecialMesh")
		mesh.MeshType = Enum.MeshType.Sphere
		mesh.Parent = part
	elseif shape == "cylinder" then
		part.Shape = Enum.PartType.Cylinder
	end
	part.CanCollide = false
	part.CanTouch = false
	part.CanQuery = false
	part.Massless = true
	part.Anchored = false
	local offset = CFrame.new(cf.Position * ratio * scale) * cf.Rotation
	part.CFrame = base.CFrame * offset
	part:SetAttribute("Limb", limb)
	local weld = Instance.new("Weld")
	weld.Part0 = base
	weld.Part1 = part
	weld.C0 = offset
	weld.Parent = part
	part.Parent = model:FindFirstChild(group) or model
	return part
end

local UP = CFrame.Angles(0, 0, math.rad(90))

local function folder(model: Instance, name: string): Folder
	local existing = model:FindFirstChild(name)
	if existing then
		existing:Destroy()
	end
	local f = Instance.new("Folder")
	f.Name = name
	f.Parent = model
	return f
end

-- الجسم والوجه (لا يتغيران مع الملابس).
local function buildBody(model: Model, look: Look)
	local skin = look.skin or rgb(196, 150, 112)
	local hair = look.hair or rgb(28, 22, 18)
	folder(model, "Body")
	local function p(
		limb: string,
		size: Vector3,
		cf: CFrame,
		color: Color3,
		material: Enum.Material?,
		shape: string?
	)
		return piece(model, limb, "Body", size, cf, color, material, shape)
	end
	p("Head", Vector3.new(1.12, 1.24, 1.12), CFrame.new(0, 0, 0), skin, nil, "ball")
	p("Head", Vector3.new(0.82, 0.5, 0.84), CFrame.new(0, -0.36, -0.08), skin)
	p("Head", Vector3.new(0.5, 0.56, 0.5), CFrame.new(0, -0.66, 0.04) * UP, skin, nil, "cylinder")
	p("Head", Vector3.new(0.16, 0.26, 0.2), CFrame.new(0, -0.04, -0.6), skin:Lerp(Color3.new(), 0.06))
	for _, side in { -1, 1 } do
		p("Head", Vector3.new(0.17, 0.12, 0.05), CFrame.new(side * 0.22, 0.1, -0.535), rgb(244, 244, 240))
		p("Head", Vector3.new(0.09, 0.11, 0.05), CFrame.new(side * 0.22, 0.1, -0.555), rgb(48, 30, 18))
		p(
			"Head",
			Vector3.new(0.26, 0.055, 0.06),
			CFrame.new(side * 0.22, 0.24, -0.54) * CFrame.Angles(0, 0, math.rad(side * -5)),
			hair
		)
		p("Head", Vector3.new(0.1, 0.26, 0.18), CFrame.new(side * 0.57, 0, 0.02), skin)
		p(
			if side < 0 then "LeftHand" else "RightHand",
			Vector3.new(0.42, 0.52, 0.5),
			CFrame.new(0, -0.06, 0),
			skin,
			nil
		)
		p(
			if side < 0 then "LeftHand" else "RightHand",
			Vector3.new(0.14, 0.34, 0.16),
			CFrame.new(-side * 0.2, 0, -0.24) * CFrame.Angles(math.rad(20), 0, 0),
			skin
		)
	end
	p("Head", Vector3.new(0.3, 0.05, 0.05), CFrame.new(0, -0.31, -0.51), rgb(150, 88, 78))
	if not look.female then
		p("Head", Vector3.new(1.16, 1.02, 1.14), CFrame.new(0, 0.2, 0.09), hair, M.Fabric, "ball")
		p("Head", Vector3.new(0.86, 0.2, 0.3), CFrame.new(0, 0.44, -0.3), hair, M.Fabric)
		if look.beard == "full" then
			p("Head", Vector3.new(0.86, 0.32, 0.72), CFrame.new(0, -0.48, -0.17), hair, M.Fabric)
			p("Head", Vector3.new(0.4, 0.09, 0.08), CFrame.new(0, -0.21, -0.53), hair, M.Fabric)
		elseif look.beard == "gray" then
			p("Head", Vector3.new(0.86, 0.36, 0.74), CFrame.new(0, -0.5, -0.18), rgb(186, 184, 180), M.Fabric)
			p("Head", Vector3.new(0.4, 0.09, 0.08), CFrame.new(0, -0.21, -0.53), rgb(186, 184, 180), M.Fabric)
		elseif look.beard == "short" then
			p(
				"Head",
				Vector3.new(0.84, 0.22, 0.7),
				CFrame.new(0, -0.5, -0.12),
				hair:Lerp(skin, 0.35),
				M.Fabric
			)
			p(
				"Head",
				Vector3.new(0.36, 0.07, 0.07),
				CFrame.new(0, -0.21, -0.52),
				hair:Lerp(skin, 0.3),
				M.Fabric
			)
		end
	end
	if look.glasses then
		for _, side in { -1, 1 } do
			p(
				"Head",
				Vector3.new(0.3, 0.2, 0.04),
				CFrame.new(side * 0.22, 0.1, -0.6),
				rgb(30, 30, 32),
				M.Glass
			)
		end
		p("Head", Vector3.new(0.7, 0.04, 0.04), CFrame.new(0, 0.16, -0.61), rgb(30, 30, 32), M.Metal)
	end
end

local function limbs(
	model: Model,
	colorTop: Color3,
	colorSleeve: Color3,
	colorLeg: Color3,
	material: Enum.Material,
	w: number?
)
	local k = w or 1
	local function p(limb: string, size: Vector3, cf: CFrame, color: Color3, shape: string?)
		return piece(model, limb, "Outfit", size, cf, color, material, shape)
	end
	p("UpperTorso", Vector3.new(1.62 * k, 1.66, 0.9 * k), CFrame.new(0, 0, 0), colorTop)
	p("UpperTorso", Vector3.new(1.62, 0.9 * k, 0.9 * k), CFrame.new(0, 0.42, 0), colorTop, "cylinder")
	p("LowerTorso", Vector3.new(1.56 * k, 0.5, 0.88 * k), CFrame.new(0, 0, 0), colorLeg)
	for _, side in { "Left", "Right" } do
		p(
			side .. "UpperArm",
			Vector3.new(1.28, 0.62, 0.62),
			CFrame.new(0, 0, 0) * UP,
			colorSleeve,
			"cylinder"
		)
		p(side .. "UpperArm", Vector3.new(0.68, 0.68, 0.68), CFrame.new(0, 0.42, 0), colorSleeve, "ball")
		p(
			side .. "LowerArm",
			Vector3.new(1.12, 0.52, 0.52),
			CFrame.new(0, 0, 0) * UP,
			colorSleeve,
			"cylinder"
		)
		p(side .. "UpperLeg", Vector3.new(1.34, 0.8, 0.8), CFrame.new(0, 0, 0) * UP, colorLeg, "cylinder")
		p(side .. "LowerLeg", Vector3.new(1.24, 0.64, 0.64), CFrame.new(0, 0, 0) * UP, colorLeg, "cylinder")
	end
end

local function shoes(model: Model, color: Color3, boot: boolean?)
	for _, side in { "Left", "Right" } do
		piece(
			model,
			side .. "Foot",
			"Outfit",
			Vector3.new(0.68, 0.34, 1.2),
			CFrame.new(0, 0, -0.2),
			color,
			M.Leather
		)
		piece(
			model,
			side .. "Foot",
			"Outfit",
			Vector3.new(0.7, 0.1, 1.24),
			CFrame.new(0, -0.12, -0.2),
			rgb(24, 22, 20),
			M.Rubber
		)
		if boot then
			piece(
				model,
				side .. "LowerLeg",
				"Outfit",
				Vector3.new(0.6, 0.76, 0.76),
				CFrame.new(0, -0.34, 0) * UP,
				color,
				M.Leather,
				"cylinder"
			)
		end
	end
end

local function robe(model: Model, color: Color3, material: Enum.Material, k: number)
	limbs(model, color, color, color, material, k)
	-- الثوب: صفائح متداخلة تتبع الفخذ والساق فتبدو قطعة واحدة أثناء المشي
	piece(
		model,
		"LowerTorso",
		"Outfit",
		Vector3.new(1.72 * k, 1.5, 1.02 * k),
		CFrame.new(0, -0.66, 0),
		color,
		material
	)
	for _, side in { { "Left", 0.06 }, { "Right", -0.06 } } :: { any } do
		piece(
			model,
			side[1] .. "UpperLeg",
			"Outfit",
			Vector3.new(1.06 * k, 1.3, 1.06 * k),
			CFrame.new(side[2], -0.1, 0),
			color,
			material
		)
		piece(
			model,
			side[1] .. "LowerLeg",
			"Outfit",
			Vector3.new(1.1 * k, 1.36, 1.12 * k),
			CFrame.new(side[2], 0.02, 0),
			color,
			material
		)
	end
end

local function shemagh(model: Model, color: Color3)
	local function p(size: Vector3, cf: CFrame, c: Color3, shape: string?)
		piece(model, "Head", "Outfit", size, cf, c, M.Fabric, shape)
	end
	local light = color:Lerp(rgb(255, 255, 255), 0.62)
	p(Vector3.new(0.4, 1.26, 1.26), CFrame.new(0, 0.44, 0.02) * UP, light, "cylinder")
	p(Vector3.new(1.14, 0.5, 1.14), CFrame.new(0, 0.62, 0.02), light, "ball")
	for _, side in { -1, 1 } do
		p(
			Vector3.new(0.12, 1.5, 0.9),
			CFrame.new(side * 0.63, -0.16, 0.14) * CFrame.Angles(0, 0, math.rad(side * 5)),
			light
		)
		p(
			Vector3.new(0.13, 1.5, 0.1),
			CFrame.new(side * 0.64, -0.16, 0.06) * CFrame.Angles(0, 0, math.rad(side * 5)),
			color
		)
		p(
			Vector3.new(0.13, 1.5, 0.1),
			CFrame.new(side * 0.64, -0.16, 0.36) * CFrame.Angles(0, 0, math.rad(side * 5)),
			color
		)
	end
	p(Vector3.new(1.3, 1.9, 0.14), CFrame.new(0, -0.32, 0.64) * CFrame.Angles(math.rad(5), 0, 0), light)
	for index = -1, 1 do
		p(
			Vector3.new(0.1, 1.9, 0.15),
			CFrame.new(index * 0.4, -0.32, 0.65) * CFrame.Angles(math.rad(5), 0, 0),
			color
		)
	end
	p(Vector3.new(0.1, 1.34, 1.34), CFrame.new(0, 0.5, 0.02) * UP, rgb(18, 18, 18), "cylinder")
	p(Vector3.new(0.1, 1.32, 1.32), CFrame.new(0, 0.61, 0.02) * UP, rgb(18, 18, 18), "cylinder")
end

-- يبدّل الملابس فقط. chevrons عدد شارات الرتبة على الزي العسكري.
function CharacterGenerator.applyOutfit(
	model: Model,
	outfit: string,
	options: { accent: Color3?, chevrons: number?, headwear: boolean? }?
)
	local o = options or {} :: any
	folder(model, "Outfit")
	-- الخادم يعلن الشكل بخصائص، وجهاز اللاعب يلبّس الشبكات الواقعية على أساسها (PersonVisual).
	model:SetAttribute("Accent", o.accent)
	model:SetAttribute("Chevrons", o.chevrons or 0)
	model:SetAttribute("Bareheaded", o.headwear == false)
	model:SetAttribute("Outfit", outfit)
	model:SetAttribute("Dress", ((model:GetAttribute("Dress") or 0) :: number) + 1)
	local function p(
		limb: string,
		size: Vector3,
		cf: CFrame,
		color: Color3,
		material: Enum.Material?,
		shape: string?
	)
		piece(model, limb, "Outfit", size, cf, color, material or M.Fabric, shape)
	end
	if outfit == "thobe" then
		local cloth: Color3 = o.accent or rgb(246, 246, 242)
		robe(model, cloth, M.Fabric, 1)
		p(
			"UpperTorso",
			Vector3.new(0.06, 1.2, 0.05),
			CFrame.new(0, 0.1, -0.46),
			cloth:Lerp(Color3.new(), 0.14)
		)
		p("UpperTorso", Vector3.new(0.7, 0.16, 0.6), CFrame.new(0, 0.86, 0), cloth)
		shoes(model, rgb(86, 58, 36))
		if o.headwear ~= false then
			shemagh(model, rgb(176, 28, 34))
		end
	elseif outfit == "military" then
		local sand, dark = rgb(168, 152, 114), rgb(112, 104, 72)
		limbs(model, sand, sand, sand, M.Fabric)
		for index = 1, 7 do
			local rng = Random.new(index)
			p(
				"UpperTorso",
				Vector3.new(rng:NextNumber(0.3, 0.6), rng:NextNumber(0.2, 0.4), 0.94),
				CFrame.new(rng:NextNumber(-0.55, 0.55), rng:NextNumber(-0.7, 0.4), 0),
				if index % 2 == 0 then dark else rgb(142, 122, 84)
			)
		end
		for _, side in { "Left", "Right" } do
			local s = if side == "Left" then -1 else 1
			p(side .. "UpperLeg", Vector3.new(0.3, 0.5, 0.5), CFrame.new(s * 0.28, -0.1, 0), sand)
			p(side .. "LowerLeg", Vector3.new(0.4, 0.3, 0.68), CFrame.new(0, 0.3, 0), dark)
			p(
				side .. "LowerArm",
				Vector3.new(0.3, 0.55, 0.55),
				CFrame.new(0, 0.2, 0) * UP,
				dark,
				nil,
				"cylinder"
			)
			-- الكتف وشارات الرتبة
			p("UpperTorso", Vector3.new(0.42, 0.08, 0.62), CFrame.new(s * 0.62, 0.88, 0), rgb(62, 66, 42))
			for chevron = 1, o.chevrons or 0 do
				p(
					"UpperTorso",
					Vector3.new(0.32, 0.05, 0.07),
					CFrame.new(s * 0.62, 0.94, -0.26 + chevron * 0.12),
					rgb(212, 172, 84),
					M.Metal
				)
			end
			p(
				"UpperTorso",
				Vector3.new(0.5, 0.42, 0.08),
				CFrame.new(s * 0.42, 0.22, -0.48),
				rgb(150, 134, 98)
			)
		end
		p("LowerTorso", Vector3.new(1.66, 0.26, 0.96), CFrame.new(0, 0.1, 0), rgb(52, 48, 36), M.Leather)
		p("LowerTorso", Vector3.new(0.34, 0.24, 0.08), CFrame.new(0, 0.1, -0.5), rgb(196, 156, 74), M.Metal)
		p("UpperTorso", Vector3.new(0.5, 0.1, 0.05), CFrame.new(0.42, 0.52, -0.48), rgb(30, 32, 22))
		shoes(model, rgb(92, 72, 48), true)
		if o.headwear ~= false then
			p(
				"Head",
				Vector3.new(0.34, 1.24, 1.24),
				CFrame.new(0, 0.5, 0.02) * UP,
				rgb(62, 66, 42),
				M.Fabric,
				"cylinder"
			)
			p(
				"Head",
				Vector3.new(1.3, 0.3, 1.26),
				CFrame.new(0.08, 0.68, 0.04) * CFrame.Angles(0, 0, math.rad(-9)),
				rgb(62, 66, 42)
			)
			p("Head", Vector3.new(0.22, 0.24, 0.06), CFrame.new(-0.3, 0.54, -0.6), rgb(212, 172, 84), M.Metal)
		end
	elseif outfit == "abaya" then
		robe(model, rgb(22, 21, 24), M.Fabric, 1.06)
		p("UpperTorso", Vector3.new(0.08, 1.5, 0.05), CFrame.new(0, 0, -0.5), o.accent or rgb(120, 96, 60))
		p("Head", Vector3.new(1.24, 1.36, 1.2), CFrame.new(0, 0.06, 0.12), rgb(22, 21, 24), nil, "ball")
		p("Head", Vector3.new(0.9, 0.52, 0.8), CFrame.new(0, -0.62, 0.02), rgb(22, 21, 24))
		p("Head", Vector3.new(1.05, 0.34, 0.5), CFrame.new(0, 0.44, -0.3), rgb(22, 21, 24))
		shoes(model, rgb(24, 22, 22))
	elseif outfit == "home" then
		local dress: Color3 = o.accent or rgb(116, 86, 110)
		robe(model, dress, M.Fabric, 1.05)
		for index = 1, 4 do
			p(
				"UpperTorso",
				Vector3.new(0.14, 0.14, 0.05),
				CFrame.new(0, 0.7 - index * 0.28, -0.48),
				rgb(212, 180, 110),
				M.Metal
			)
		end
		local scarf = dress:Lerp(rgb(240, 232, 220), 0.55)
		p("Head", Vector3.new(1.24, 1.34, 1.2), CFrame.new(0, 0.07, 0.13), scarf, nil, "ball")
		p("Head", Vector3.new(0.92, 0.5, 0.8), CFrame.new(0, -0.62, 0.02), scarf)
		p("Head", Vector3.new(1.05, 0.32, 0.5), CFrame.new(0, 0.45, -0.3), scarf)
		shoes(model, rgb(110, 76, 60))
	elseif outfit == "doctor" then
		limbs(model, rgb(244, 246, 246), rgb(244, 246, 246), rgb(40, 60, 74), M.Fabric)
		p("LowerTorso", Vector3.new(1.7, 1.3, 1), CFrame.new(0, -0.5, 0.02), rgb(244, 246, 246))
		p("UpperTorso", Vector3.new(0.5, 0.5, 0.06), CFrame.new(-0.4, 0.2, -0.48), rgb(80, 150, 170))
		p("Head", Vector3.new(1.24, 1.34, 1.2), CFrame.new(0, 0.07, 0.13), rgb(60, 90, 104), nil, "ball")
		p("Head", Vector3.new(0.92, 0.5, 0.8), CFrame.new(0, -0.62, 0.02), rgb(60, 90, 104))
		shoes(model, rgb(230, 230, 230))
	elseif outfit == "worker" then
		limbs(model, rgb(44, 96, 120), rgb(44, 96, 120), rgb(50, 54, 62), M.Fabric)
		p("UpperTorso", Vector3.new(1.68, 0.2, 0.96), CFrame.new(0, -0.1, 0), rgb(230, 200, 60))
		p(
			"Head",
			Vector3.new(0.3, 1.2, 1.2),
			CFrame.new(0, 0.5, 0.02) * UP,
			rgb(44, 96, 120),
			M.Fabric,
			"cylinder"
		)
		p("Head", Vector3.new(0.8, 0.08, 0.5), CFrame.new(0, 0.42, -0.72), rgb(44, 96, 120))
		shoes(model, rgb(40, 38, 36))
	elseif outfit == "child" then
		robe(model, rgb(240, 240, 236), M.Fabric, 1)
		p(
			"Head",
			Vector3.new(0.24, 1.14, 1.14),
			CFrame.new(0, 0.52, 0.04) * UP,
			rgb(244, 244, 240),
			M.Fabric,
			"cylinder"
		)
		shoes(model, rgb(110, 76, 50))
	elseif outfit == "sleep" then
		limbs(
			model,
			o.accent or rgb(120, 132, 146),
			o.accent or rgb(120, 132, 146),
			rgb(74, 80, 92),
			M.Fabric,
			1.02
		)
		shoes(model, rgb(150, 120, 96))
	else -- sport
		limbs(model, o.accent or rgb(34, 84, 64), o.accent or rgb(34, 84, 64), rgb(34, 36, 42), M.Fabric)
		p("UpperTorso", Vector3.new(1.66, 0.14, 0.94), CFrame.new(0, 0.2, 0), rgb(240, 240, 240))
		for _, side in { "Left", "Right" } do
			p(
				side .. "UpperLeg",
				Vector3.new(0.08, 1.2, 0.2),
				CFrame.new(if side == "Left" then -0.4 else 0.4, 0, 0),
				rgb(240, 240, 240)
			)
		end
		shoes(model, rgb(236, 236, 236))
	end
end

-- وجه ثابت لكل شخصية إذا ما تحدد في إعداداتها.
function CharacterGenerator.face(name: string, look: Look): string
	if (look.scale or 1) < 0.8 then
		return "child"
	elseif look.female then
		return "woman_a"
	end
	local options = if look.beard == "gray" then { "elder_a", "elder_b" } else { "man_a", "man_b", "man_c" }
	local sum = 0
	for index = 1, #name do
		sum += string.byte(name, index) * index
	end
	return options[sum % #options + 1]
end

function CharacterGenerator.build(name: string, look: Look): Model
	local model = Instance.new("Model")
	model.Name = name
	local scale = look.scale or 1
	model:SetAttribute("BodyScale", scale)
	local parts: { [string]: any } = {}
	local skin = look.skin or rgb(196, 150, 112)
	model:SetAttribute("Skin", skin)
	model:SetAttribute("Hair", look.hair or rgb(28, 22, 18))
	model:SetAttribute("Beard", look.beard or "none")
	model:SetAttribute("Female", look.female == true)
	model:SetAttribute("Glasses", look.glasses == true)
	model:SetAttribute("Face", look.face or CharacterGenerator.face(name, look))
	for limb, bone in BodyRig.Bones do
		local part = Instance.new("Part")
		part.Name = limb
		part.Size = bone.size * scale
		part.Color = skin
		part.Material = M.SmoothPlastic
		part.TopSurface, part.BottomSurface = Enum.SurfaceType.Smooth, Enum.SurfaceType.Smooth
		-- الأطراف القياسية شفافة: المظهر من Body وOutfit، والأطراف للحركة والتصادم فقط.
		part.Transparency = 1
		part.CanCollide = limb == "HumanoidRootPart"
			or limb == "UpperTorso"
			or limb == "LowerTorso"
			or limb == "Head"
		part.CanTouch = limb == "HumanoidRootPart"
		part.Parent = model
		parts[limb] = part
	end
	for limb, part in parts do
		part.CFrame = CFrame.new(BodyRig.Bones[limb].center * scale)
	end
	model.PrimaryPart = parts.HumanoidRootPart
	for _, joint in BodyRig.Joints do
		local a, c = parts[joint.parent], parts[joint.child]
		local motor = Instance.new("Motor6D")
		motor.Name = joint.name
		motor.Part0 = a
		motor.Part1 = c
		motor.C0 = CFrame.new((joint.at - BodyRig.Bones[joint.parent].center) * scale)
		motor.C1 = CFrame.new((joint.at - BodyRig.Bones[joint.child].center) * scale)
		motor.Parent = c
		for part, frame in { [a] = motor.C0, [c] = motor.C1 } :: { [any]: CFrame } do
			local rig = Instance.new("Attachment")
			rig.Name = joint.name .. "RigAttachment"
			rig.CFrame = frame
			rig.Parent = part
		end
	end
	local humanoid = Instance.new("Humanoid")
	humanoid.RigType = Enum.HumanoidRigType.R15
	humanoid.HipHeight = 2 * scale
	humanoid.AutomaticScalingEnabled = false
	humanoid.BreakJointsOnDeath = false
	humanoid.RequiresNeck = false
	humanoid.DisplayDistanceType = Enum.HumanoidDisplayDistanceType.None
	humanoid.HealthDisplayType = Enum.HumanoidHealthDisplayType.AlwaysOff
	humanoid.WalkSpeed = 8
	humanoid.Parent = model
	local animator = Instance.new("Animator")
	animator.Parent = humanoid
	buildBody(model, look)
	CharacterGenerator.applyOutfit(model, look.outfit or "thobe", { accent = look.accent })
	return model
end

return CharacterGenerator
