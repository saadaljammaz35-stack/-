--!strict
-- قاعدة درع الصحراء: منشأة خيالية بالكامل خارج حدود الحي. لا تمثل أي موقع أو جهة حقيقية.
local Palette = require(script.Parent.Parent.Palette)
local PalmTreeGenerator = require(script.Parent.Parent.Environment.PalmTreeGenerator)
local StreetLightGenerator = require(script.Parent.Parent.Roads.StreetLightGenerator)

local BaseGenerator = {}
local M = Enum.Material
local rgb = Color3.fromRGB
local SAND, DARK = Palette.Military, Palette.MilitaryDark

local function room(
	b: any,
	name: string,
	x: number,
	z: number,
	w: number,
	d: number,
	h: number,
	color: Color3,
	doorWidth: number,
	windows: number
)
	local z0 = z - d / 2
	b:Part(
		"Floor",
		Vector3.new(w, 0.4, d),
		Vector3.new(x, 0.2, z),
		rgb(150, 146, 138),
		M.Concrete,
		{ shadow = false }
	)
	local openings: { any } = { { at = x, width = doorWidth, bottom = 0, top = math.min(h - 2, 10) } }
	for index = 1, windows do
		for _, side in { -1, 1 } do
			table.insert(openings, {
				at = x + side * (doorWidth / 2 + (w / 2 - doorWidth / 2) * (index - 0.4) / windows),
				width = 4,
				bottom = 4,
				top = 8.4,
			})
		end
	end
	b:Wall(name, "x", z0, x - w / 2, x + w / 2, 0, h, 1, color, M.Concrete, openings)
	for index, o in openings do
		if index > 1 then
			b:Part(
				"Glass",
				Vector3.new(4, 4.4, 0.2),
				Vector3.new(o.at, 6.2, z0),
				Palette.Glass,
				M.Glass,
				{ transparency = 0.4, tags = { "NightWindow" } }
			)
		end
	end
	b:Part(name, Vector3.new(w, h, 1), Vector3.new(x, h / 2, z + d / 2), color, M.Concrete)
	for _, side in { -1, 1 } do
		b:Part(name, Vector3.new(1, h, d), Vector3.new(x + side * w / 2, h / 2, z), color, M.Concrete)
	end
	b:Part("Roof", Vector3.new(w + 1.6, 1.2, d + 1.6), Vector3.new(x, h + 0.6, z), DARK, M.Concrete)
end

local function console(b: any, frame: CFrame, id: number)
	local g = b:Group("Console", frame)
	g:Part("Desk", Vector3.new(7, 3, 2.6), Vector3.new(0, 1.5, 0), rgb(62, 66, 70), M.Metal)
	local screen = g:Part(
		"Screen",
		Vector3.new(5.6, 3, 0.2),
		CFrame.new(0, 4.6, 0.6) * CFrame.Angles(math.rad(-10), 0, 0),
		rgb(12, 30, 26),
		M.Glass,
		{ tags = { "AlertScreen" } }
	)
	g:Sign(screen, "الوضع طبيعي", Enum.NormalId.Front, rgb(90, 200, 120), true)
	g:Part(
		"Keys",
		Vector3.new(4, 0.15, 1.2),
		CFrame.new(0, 3.1, -0.6) * CFrame.Angles(math.rad(8), 0, 0),
		Palette.Black,
		M.Plastic,
		{ collide = false }
	)
	local seat = g:Part("Seat", Vector3.new(2, 0.4, 2), Vector3.new(0, 1.9, -3.2), Palette.Black, M.Fabric)
	g:Part("SeatBack", Vector3.new(2, 2.6, 0.3), Vector3.new(0, 3.3, -4.1), Palette.Black, M.Fabric)
	g:Part(
		"SeatPost",
		Vector3.new(0.4, 1.7, 0.4),
		Vector3.new(0, 0.9, -3.2),
		rgb(120, 120, 124),
		M.Metal,
		{ collide = false }
	)
	b:Interact(seat, "Sit", "اجلس", { FaceYaw = 180 })
	if id == 1 then
		local desk = g.Parent:FindFirstChild("Desk")
		desk:SetAttribute("InteractId", "defense_console")
		b:Interact(desk, "DefenseConsole", "لوحة شبكة الدرع", {})
		b:Spot(
			"DefenseConsole",
			b.Origin:ToObjectSpace(g.Origin * CFrame.new(0, 3, -4) * CFrame.Angles(0, math.pi, 0))
		)
	end
end

function BaseGenerator.build(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	b:Part(
		"BaseGround",
		Vector3.new(W, 1, D),
		Vector3.new(0, -0.5, 0),
		rgb(186, 164, 128),
		M.Ground,
		{ shadow = false }
	)

	-- السور والأبراج والبوابة (الواجهة -Z)
	local h = 15
	b:Wall(
		"Perimeter",
		"x",
		-D / 2 + 1,
		-W / 2,
		W / 2,
		0,
		h,
		1.6,
		SAND,
		M.Concrete,
		{ { at = 0, width = 44, bottom = 0, top = h } }
	)
	b:Part("Perimeter", Vector3.new(W, h, 1.6), Vector3.new(0, h / 2, D / 2 - 1), SAND, M.Concrete)
	for _, side in { -1, 1 } do
		b:Part(
			"Perimeter",
			Vector3.new(1.6, h, D),
			Vector3.new(side * (W / 2 - 1), h / 2, 0),
			SAND,
			M.Concrete
		)
		for _, z in { -D / 2 + 8, D / 2 - 8 } do
			local x = side * (W / 2 - 8)
			b:Part("Tower", Vector3.new(10, 26, 10), Vector3.new(x, 13, z), SAND, M.Concrete)
			b:Part("TowerCab", Vector3.new(13, 8, 13), Vector3.new(x, 30, z), DARK, M.Metal)
			b:Part(
				"TowerGlass",
				Vector3.new(13.2, 3.4, 13.2),
				Vector3.new(x, 31, z),
				Palette.Glass,
				M.Glass,
				{ transparency = 0.3, collide = false }
			)
			b:Part(
				"TowerBeacon",
				Vector3.new(2, 2, 2),
				Vector3.new(x, 35.4, z),
				rgb(90, 20, 16),
				M.SmoothPlastic,
				{ collide = false, shadow = false, tags = { "AlertBeacon" } }
			)
		end
	end
	b:Part("GateBeam", Vector3.new(50, 5, 4), Vector3.new(0, 20, -D / 2 + 1), DARK, M.Concrete)
	for _, side in { -1, 1 } do
		b:Part("GateTower", Vector3.new(8, 22, 8), Vector3.new(side * 26, 11, -D / 2 + 1), SAND, M.Concrete)
	end
	local sign = b:Part(
		"GateSign",
		Vector3.new(44, 4, 0.4),
		Vector3.new(0, 20, -D / 2 - 1.3),
		rgb(70, 74, 48),
		M.Metal,
		{ tags = { "NightWindow" } }
	)
	b:Sign(sign, "قاعدة درع الصحراء", Enum.NormalId.Front, Palette.Gold, true)
	b:Part("Booth", Vector3.new(9, 10, 9), Vector3.new(0, 5, -D / 2 + 14), Palette.Walls[2], M.Concrete)
	b:Part(
		"BoothGlass",
		Vector3.new(9.2, 4, 9.2),
		Vector3.new(0, 6.4, -D / 2 + 14),
		Palette.Glass,
		M.Glass,
		{ transparency = 0.3, collide = false }
	)
	b:Part("BoothRoof", Vector3.new(13, 1, 13), Vector3.new(0, 10.6, -D / 2 + 14), DARK, M.Metal)
	for index, side in { 1, -1 } do
		-- الحاجز: مفصلة ترفع الذراع للأعلى
		local barrier = b:Group(
			`Barrier{index}`,
			CFrame.new(side * 6, 4, -D / 2 + 10) * CFrame.Angles(0, if side > 0 then 0 else math.pi, 0)
		)
		local arm =
			barrier:Part("Arm", Vector3.new(15, 0.6, 0.6), Vector3.new(7.5, 0, 0), Palette.White, M.Metal)
		for stripe = 0, 3 do
			barrier:Part(
				"Stripe",
				Vector3.new(1.8, 0.64, 0.64),
				Vector3.new(2 + stripe * 3.8, 0, 0),
				Palette.Red,
				M.Metal,
				{ collide = false, shadow = false }
			)
		end
		arm.PivotOffset = arm.CFrame:ToObjectSpace(barrier.Origin)
		barrier.Parent.PrimaryPart = arm
		barrier.Parent.WorldPivot = barrier.Origin
		barrier.Parent:SetAttribute("Mover", "Lift")
		barrier.Parent:SetAttribute("Angle", 80)
		barrier.Parent:SetAttribute("Duration", 1.4)
		barrier.Parent:SetAttribute("State", "Closed")
		barrier.Parent:SetAttribute("InteractId", `base_gate_{index}`)
		barrier.Parent:AddTag("Mover")
	end
	b:Spot("BaseGate", CFrame.new(9, 3, -D / 2 - 26) * CFrame.Angles(0, math.pi, 0))
	b:Spot("BaseGateGuard", CFrame.new(7.4, 3, -D / 2 + 8) * CFrame.Angles(0, math.rad(-90), 0))
	b:Spot("BaseParking", CFrame.new(-96, 3, -D / 2 + 44) * CFrame.Angles(0, math.pi, 0))
	b:Spot("BaseEntry", CFrame.new(14, 3, -D / 2 + 34) * CFrame.Angles(0, math.pi, 0))

	-- الطرق الداخلية والمواقف
	b:Part(
		"MainWay",
		Vector3.new(30, 0.2, D - 60),
		Vector3.new(0, 0.1, -20),
		Palette.Asphalt,
		M.Asphalt,
		{ shadow = false }
	)
	b:Part(
		"Parking",
		Vector3.new(120, 0.2, 50),
		Vector3.new(-86, 0.1, -D / 2 + 40),
		Palette.Asphalt,
		M.Asphalt,
		{ shadow = false }
	)
	b:Part(
		"ParkingLink",
		Vector3.new(20, 0.2, 14),
		Vector3.new(-20, 0.1, -D / 2 + 40),
		Palette.Asphalt,
		M.Asphalt,
		{ shadow = false }
	)
	for index = 0, 11 do
		b:Part(
			"BayLine",
			Vector3.new(0.4, 0.05, 18),
			Vector3.new(-140 + index * 10, 0.22, -D / 2 + 26),
			Palette.White,
			M.SmoothPlastic,
			{ collide = false, shadow = false }
		)
	end

	-- مبنى القيادة وغرفة العمليات
	local cx, cz = 104, -40
	room(b, "Command", cx, cz, 96, 60, 17, SAND, 9, 4)
	b:Part("CommandUpper", Vector3.new(60, 12, 40), Vector3.new(cx, 24, cz), SAND, M.Concrete)
	b:Part(
		"CommandBand",
		Vector3.new(60.6, 3, 40.6),
		Vector3.new(cx, 25, cz),
		Palette.Glass,
		M.Glass,
		{ collide = false, shadow = false, tags = { "NightWindow" } }
	)
	local plate = b:Part(
		"CommandSign",
		Vector3.new(30, 3, 0.4),
		Vector3.new(cx, 14, cz - 30.9),
		rgb(70, 74, 48),
		M.Metal,
		{ collide = false }
	)
	b:Sign(plate, "مركز العمليات", Enum.NormalId.Front, Palette.Gold, true)
	local wall = b:Part(
		"MainScreen",
		Vector3.new(46, 11, 0.4),
		Vector3.new(cx, 9, cz + 28.8),
		rgb(10, 26, 24),
		M.Glass,
		{ tags = { "AlertScreen" }, attributes = { Main = true } }
	)
	b:Sign(
		wall,
		"شبكة الدرع — الوضع طبيعي",
		Enum.NormalId.Front,
		rgb(90, 200, 120),
		true
	)
	for index = 0, 2 do
		for row = 0, 1 do
			console(
				b,
				CFrame.new(cx - 18 + index * 18, 0.4, cz + 14 - row * 14),
				if row == 0 and index == 1 then 1 else 0
			)
		end
	end
	for _, x in { cx - 32, cx, cx + 32 } do
		local strip = b:Part(
			"OpsLight",
			Vector3.new(14, 0.2, 1.4),
			Vector3.new(x, 16.7, cz),
			rgb(220, 236, 255),
			M.Neon,
			{ collide = false, shadow = false, tags = { "BaseLight" } }
		)
		b:Light(strip, "PointLight", 36, 0.9, rgb(214, 232, 255), true)
		b:Part(
			"OpsBeacon",
			Vector3.new(1.6, 0.8, 1.6),
			Vector3.new(x, 16.2, cz + 20),
			rgb(90, 20, 16),
			M.SmoothPlastic,
			{ collide = false, shadow = false, tags = { "AlertBeacon" } }
		)
	end
	b:Spot("OpsRoom", CFrame.new(cx, 3.4, cz - 14) * CFrame.Angles(0, math.pi, 0))
	b:Spot("OpsCommander", CFrame.new(cx + 9, 3.4, cz + 5) * CFrame.Angles(0, math.rad(20), 0))
	b:Spot("OpsTeamA", CFrame.new(cx - 15.5, 3.4, cz + 11.2) * CFrame.Angles(0, math.pi, 0))
	b:Spot("OpsTeamB", CFrame.new(cx + 15.5, 3.4, cz + 11.2) * CFrame.Angles(0, math.pi, 0))
	b:Spot("CommandFront", CFrame.new(cx, 3, cz - 42) * CFrame.Angles(0, math.pi, 0))

	-- ساحة العرض ومنصة التخرج
	local px, pz = 100, 70
	b:Part(
		"ParadeGround",
		Vector3.new(170, 0.3, 120),
		Vector3.new(px, 0.15, pz),
		rgb(172, 160, 140),
		M.Pavement,
		{ shadow = false }
	)
	for index = 0, 4 do
		b:Part(
			"ParadeLine",
			Vector3.new(150, 0.05, 0.6),
			Vector3.new(px, 0.33, pz - 40 + index * 14),
			Palette.White,
			M.SmoothPlastic,
			{ collide = false, shadow = false }
		)
	end
	b:Part("Stage", Vector3.new(64, 3, 20), Vector3.new(px, 1.5, pz + 46), DARK, M.WoodPlanks)
	for step = 1, 3 do
		b:Part(
			"StageStep",
			Vector3.new(12, step, 2),
			Vector3.new(px, step / 2, pz + 28.6 + step * 2),
			DARK,
			M.WoodPlanks
		)
	end
	b:Part("StageBack", Vector3.new(64, 22, 1.4), Vector3.new(px, 14, pz + 55.6), rgb(62, 66, 42), M.Fabric)
	local banner = b:Part(
		"StageBanner",
		Vector3.new(52, 8, 0.3),
		Vector3.new(px, 17, pz + 54.6),
		Palette.White,
		M.SmoothPlastic,
		{ collide = false, attributes = { Emissive = true } }
	)
	b:Sign(banner, "حفل تخريج دفعة الدرع", Enum.NormalId.Front, rgb(62, 66, 42), true)
	b:Part("StageRoof", Vector3.new(68, 1, 24), Vector3.new(px, 25.5, pz + 46), DARK, M.Metal)
	for _, side in { -1, 1 } do
		b:Cylinder(
			"StagePost",
			1,
			25,
			Vector3.new(px + side * 32, 12.5, pz + 35),
			rgb(150, 150, 150),
			M.Metal
		)
		b:Part(
			"StageSpeaker",
			Vector3.new(4, 9, 4),
			Vector3.new(px + side * 27, 7.5, pz + 40),
			Palette.Black,
			M.Fabric
		)
		-- مظلة الضيوف
		for row = 0, 2 do
			b:Part(
				"Bleacher",
				Vector3.new(6, 1.5 + row * 1.5, 60),
				Vector3.new(px + side * (70 + row * 6), 0.75 + row * 0.75, pz + 4),
				Palette.Concrete,
				M.Concrete
			)
		end
		b:Part(
			"Shade",
			Vector3.new(24, 0.6, 66),
			CFrame.new(px + side * 76, 17, pz + 4) * CFrame.Angles(0, 0, math.rad(side * 6)),
			rgb(226, 214, 186),
			M.Fabric
		)
		for _, z in { -28, 34 } do
			b:Cylinder(
				"ShadePost",
				0.9,
				17,
				Vector3.new(px + side * 86, 8.5, pz + z),
				rgb(150, 150, 150),
				M.Metal
			)
		end
	end
	local podium =
		b:Part("Podium", Vector3.new(4, 4.4, 2.4), Vector3.new(px - 14, 5.2, pz + 40), Palette.Wood, M.Wood)
	podium:SetAttribute("InteractId", "podium")
	local cloth = Color3.fromRGB(0, 98, 51)
	for index = -2, 2 do
		b:Cylinder(
			"FlagPole",
			0.5,
			30,
			Vector3.new(px + index * 12, 15, pz + 60),
			rgb(210, 210, 210),
			M.Metal
		)
		b:Part(
			"Flag",
			Vector3.new(7, 4.4, 0.12),
			Vector3.new(px + index * 12 + 3.8, 27, pz + 60),
			if index == 0 then cloth else rgb(150, 134, 98),
			M.Fabric,
			{ collide = false, tags = { "Flag" } }
		)
	end
	b:Spot("ParadeStage", CFrame.new(px, 6, pz + 42))
	b:Spot("ParadeCommander", CFrame.new(px + 4.5, 6, pz + 42) * CFrame.Angles(0, math.rad(90), 0))
	b:Spot("ParadePlayer", CFrame.new(px - 0.5, 6, pz + 42) * CFrame.Angles(0, math.rad(-90), 0))
	b:Spot("ParadeArrive", CFrame.new(px - 40, 3, pz - 50) * CFrame.Angles(0, math.pi, 0))
	b:Spot("ParadeFormation", CFrame.new(px, 3, pz - 4) * CFrame.Angles(0, math.pi, 0))
	b:Spot("ParadeFamily", CFrame.new(px + 64, 3, pz + 4) * CFrame.Angles(0, math.rad(90), 0))
	for index = 1, 12 do
		b:Spot(
			`ParadeSoldier{index}`,
			CFrame.new(px - 27.5 + ((index - 1) % 6) * 11, 3, pz - 12 + math.floor((index - 1) / 6) * 14)
				* CFrame.Angles(0, math.pi, 0)
		)
	end

	-- السكن والمستودع والمهبط
	for index = 0, 2 do
		room(b, "Barracks", -150 + index * 56, 40, 44, 70, 13, Palette.Walls[4], 7, 2)
	end
	for index = 0, 5 do
		b:Part(
			"BarrackBed",
			Vector3.new(4, 2, 8),
			Vector3.new(-166 + (index % 2) * 32, 1.4, 20 + math.floor(index / 2) * 18),
			rgb(110, 114, 84),
			M.Fabric
		)
	end
	b:Spot("Barracks", CFrame.new(-150, 3.4, 12) * CFrame.Angles(0, math.pi, 0))
	room(b, "Hangar", -100, 140, 110, 60, 26, rgb(170, 160, 136), 60, 0)
	b:Spot("Hangar", CFrame.new(-100, 3.4, 124) * CFrame.Angles(0, math.pi, 0))
	b:Cylinder(
		"Helipad",
		66,
		0.3,
		Vector3.new(-10, 0.2, 140),
		rgb(96, 98, 98),
		M.Concrete,
		{ shadow = false }
	)
	b:Part(
		"HelipadH",
		Vector3.new(4, 0.06, 26),
		Vector3.new(-19, 0.38, 140),
		Palette.White,
		M.SmoothPlastic,
		{ collide = false, shadow = false }
	)
	b:Part(
		"HelipadH",
		Vector3.new(4, 0.06, 26),
		Vector3.new(-1, 0.38, 140),
		Palette.White,
		M.SmoothPlastic,
		{ collide = false, shadow = false }
	)
	b:Part(
		"HelipadH",
		Vector3.new(16, 0.06, 4),
		Vector3.new(-10, 0.38, 140),
		Palette.White,
		M.SmoothPlastic,
		{ collide = false, shadow = false }
	)

	-- أبراج الدرع: مجسمات خيالية مضيئة
	for index, spot in
		{
			Vector3.new(180, 0, 160),
			Vector3.new(-186, 0, -110),
			Vector3.new(186, 0, -120),
			Vector3.new(60, 0, 164),
		}
	do
		local g = b:Group(`ShieldTower{index}`, CFrame.new(spot))
		g:Cylinder("Foot", 18, 3, Vector3.new(0, 1.5, 0), DARK, M.Concrete)
		g:Cylinder("Column", 6, 30, Vector3.new(0, 17, 0), rgb(196, 190, 172), M.Metal)
		for ring = 1, 3 do
			g:Cylinder(
				"Ring",
				14 - ring * 2,
				1,
				Vector3.new(0, 14 + ring * 6, 0),
				rgb(80, 190, 200),
				M.Neon,
				{ collide = false, shadow = false }
			)
		end
		g:Ball(
			"Core",
			9,
			Vector3.new(0, 37, 0),
			rgb(120, 230, 235),
			M.Neon,
			{ collide = false, shadow = false, tags = { "ShieldEmitter" }, attributes = { Index = index } }
		)
	end
	b:Cylinder("SirenPole", 1, 34, Vector3.new(36, 17, -60), rgb(150, 150, 150), M.Metal)
	b:Part("SirenHorn", Vector3.new(4, 3, 4), Vector3.new(36, 34, -60), DARK, M.Metal, { tags = { "Siren" } })
	for _, spot in { { -30, -120, 1 }, { 30, -60, -1 }, { -30, 0, 1 }, { 30, 40, -1 }, { -30, 90, 1 } } do
		StreetLightGenerator.lamp(
			b,
			CFrame.new(spot[1], 0, spot[2]) * CFrame.Angles(0, math.rad(-90 * spot[3]), 0),
			true
		)
	end
	for index = 0, 5 do
		PalmTreeGenerator.palm(b, CFrame.new(-60 + index * 24, 0, -D / 2 - 10), 24, 2, index)
	end
end

return BaseGenerator
