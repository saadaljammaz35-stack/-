--!strict
-- يبني السيارة كاملة من المواصفات: هيكل، داخلية، أبواب، أنوار، عجلات، وقيود فيزيائية.
-- الأمام = -Z واليمين = +X. y = 0 هو سطح الأرض عند ثبات السيارة.
--
-- التعليق:  الشاسيه -Prismatic+Spring-> Hub -Hinge(Servo) أمامي-> Knuckle -Hinge(Motor)-> العجلة
-- محاور Hinge الأفقية تشير إلى يسار السيارة (-X)، لذلك السرعة الزاوية الموجبة = للأمام.
local Palette = require(script.Parent.Parent.Palette)

local VehicleGenerator = {}
local M = Enum.Material
local rgb = Color3.fromRGB

local PROFILE = {
	["سيدان"] = { hood = 0.27, cabin = 0.52, belt = 0.5, rearSlope = 0.13, bed = false },
	["رياضية"] = { hood = 0.34, cabin = 0.46, belt = 0.52, rearSlope = 0.2, bed = false },
	["عائلية دفع رباعي"] = {
		hood = 0.25,
		cabin = 0.73,
		belt = 0.5,
		rearSlope = 0.03,
		bed = false,
	},
	["وانيت"] = { hood = 0.27, cabin = 0.29, belt = 0.52, rearSlope = 0.02, bed = true },
	["عسكرية خيالية"] = { hood = 0.24, cabin = 0.46, belt = 0.54, rearSlope = 0.02, bed = true },
} :: { [string]: any }

function VehicleGenerator.build(spec: any, options: { simple: boolean?, color: Color3? }?): Model
	local simple = options ~= nil and options.simple == true
	local color: Color3 = if options and options.color then options.color else spec.color
	local W, H, L = spec.size.X, spec.size.Y, spec.size.Z
	local p = PROFILE[spec.class]
	local model = Instance.new("Model")
	model.Name = spec.id
	model:SetAttribute("SpecId", spec.id)

	local r, clear = spec.wheelRadius, spec.groundClearance
	local wellTop = r * 2 + 0.32
	local belt = math.max(clear + (H - clear) * p.belt, wellTop + 0.62)
	local zf, zr = -L / 2, L / 2
	local hoodEnd = zf + L * p.hood
	local cabinEnd = hoodEnd + L * p.cabin
	local wheelFront, wheelRear = -spec.wheelBase / 2 - L * 0.01, spec.wheelBase / 2 - L * 0.01
	local tire = math.max(0.75, W * 0.125)
	local paint = M.SmoothPlastic

	-- الشاسيه: القطعة الأم وصاحبة الكتلة
	local chassis = Instance.new("Part")
	chassis.Name = "Chassis"
	chassis.Size = Vector3.new(W - tire * 2 - 0.5, 0.6, L - 1.2)
	chassis.CFrame = CFrame.new(0, clear + 0.3, 0)
	chassis.Color = Palette.Black
	chassis.Material = M.Metal
	chassis.TopSurface, chassis.BottomSurface = Enum.SurfaceType.Smooth, Enum.SurfaceType.Smooth
	chassis.CustomPhysicalProperties = PhysicalProperties.new(2.5, 0.25, 0.1, 1, 1)
	chassis.Anchored = simple
	chassis.Parent = model
	model.PrimaryPart = chassis

	local function attach(part: any, parent: Instance, root: BasePart?)
		local base: any = root or chassis
		part.TopSurface, part.BottomSurface = Enum.SurfaceType.Smooth, Enum.SurfaceType.Smooth
		part.CanCollide = false
		part.CanTouch = false
		part.Anchored = simple
		part.Massless = not simple
		part.Parent = parent
		if part.Color == color then
			part:SetAttribute("Paint", true)
		end
		if not simple then
			local weld = Instance.new("Weld")
			weld.Name = "BodyWeld"
			weld.Part0 = base
			weld.Part1 = part
			weld.C0 = base.CFrame:ToObjectSpace(part.CFrame)
			weld.Parent = part
		end
		return part
	end
	local function box(
		name: string,
		size: Vector3,
		cf: CFrame | Vector3,
		c: Color3,
		material: Enum.Material?,
		extra: any?,
		parent: Instance?
	): any
		local part = Instance.new("Part")
		part.Name = name
		part.Size = size
		part.CFrame = if typeof(cf) == "CFrame" then cf else CFrame.new(cf :: Vector3)
		part.Color = c
		part.Material = material or paint
		for key, value in extra or {} do
			(part :: any)[key] = value
		end
		return attach(part, parent or model)
	end
	local shine = { Reflectance = 0.08 }
	local inner = W - tire * 2 - 0.3

	-- المقدمة: كتلة بين العجلات + رفارف فوقها + صدام
	box(
		"EngineBay",
		Vector3.new(inner, wellTop - clear, hoodEnd - zf - 0.6),
		Vector3.new(0, (clear + wellTop) / 2, (zf + hoodEnd) / 2 + 0.2),
		Palette.Black,
		M.Metal
	)
	box(
		"FrontBody",
		Vector3.new(W, belt - wellTop - 0.12, hoodEnd - zf - 0.7),
		Vector3.new(0, (belt - 0.12 + wellTop) / 2, (zf + hoodEnd) / 2 + 0.35),
		color,
		paint,
		shine
	)
	box(
		"Hood",
		Vector3.new(W - 0.5, 0.24, hoodEnd - zf - 0.5),
		CFrame.new(0, belt - 0.02, (zf + hoodEnd) / 2 + 0.2) * CFrame.Angles(math.rad(1.6), 0, 0),
		color,
		paint,
		shine
	)
	local bumperLength = math.max(0.8, wheelFront - r - 0.25 - zf)
	box(
		"FrontBumper",
		Vector3.new(W, wellTop - clear + 0.3, bumperLength),
		Vector3.new(0, (clear + wellTop) / 2 + 0.05, zf + bumperLength / 2),
		color,
		paint,
		shine
	)
	box(
		"Grille",
		Vector3.new(W * 0.5, 0.75, 0.15),
		Vector3.new(0, belt - 0.75, zf + 0.0),
		Palette.Black,
		M.DiamondPlate
	)
	box(
		"GrilleTrim",
		Vector3.new(W * 0.52, 0.12, 0.2),
		Vector3.new(0, belt - 0.34, zf - 0.02),
		rgb(200, 202, 204),
		M.Metal
	)
	box(
		"LowerGrille",
		Vector3.new(W * 0.62, 0.45, 0.12),
		Vector3.new(0, clear + 0.45, zf - 0.02),
		Palette.Black,
		M.Metal
	)
	-- المؤخرة
	local rearLength = math.max(0.8, zr - (wheelRear + r + 0.25))
	box(
		"RearBumper",
		Vector3.new(W, wellTop - clear + 0.3, rearLength),
		Vector3.new(0, (clear + wellTop) / 2 + 0.05, zr - rearLength / 2),
		color,
		paint,
		shine
	)
	box(
		"RearCore",
		Vector3.new(inner, wellTop - clear, zr - (wheelRear - r - 0.4) - 0.3),
		Vector3.new(0, (clear + wellTop) / 2, (wheelRear - r - 0.4 + zr) / 2 - 0.15),
		Palette.Black,
		M.Metal
	)
	if p.bed then
		-- صندوق الوانيت
		local bedLength = zr - cabinEnd
		box(
			"BedFloor",
			Vector3.new(W - 0.5, 0.3, bedLength),
			Vector3.new(0, wellTop + 0.15, cabinEnd + bedLength / 2),
			Palette.Black,
			M.DiamondPlate
		)
		for _, side in { -1, 1 } do
			box(
				"BedSide",
				Vector3.new(0.35, belt - wellTop + 0.35, bedLength),
				Vector3.new(side * (W / 2 - 0.18), (belt + wellTop) / 2 + 0.17, cabinEnd + bedLength / 2),
				color,
				paint,
				shine
			)
		end
		box(
			"Tailgate",
			Vector3.new(W, belt - wellTop + 0.35, 0.35),
			Vector3.new(0, (belt + wellTop) / 2 + 0.17, zr - 0.18),
			color,
			paint,
			shine
		)
	else
		local trunkLength = math.max(0.7, zr - cabinEnd)
		box(
			"RearBody",
			Vector3.new(W, belt - wellTop, zr - (wheelRear - r - 0.4)),
			Vector3.new(0, (belt + wellTop) / 2, (wheelRear - r - 0.4 + zr) / 2),
			color,
			paint,
			shine
		)
		box(
			"Trunk",
			Vector3.new(W - 0.4, 0.24, trunkLength + 0.4),
			Vector3.new(0, belt + 0.04, zr - trunkLength / 2),
			color,
			paint,
			shine
		)
	end
	-- العتبات بين العجلتين
	local sillFront, sillRear = wheelFront + r + 0.25, wheelRear - r - 0.25
	for _, side in { -1, 1 } do
		box(
			"Sill",
			Vector3.new(tire + 0.4, 0.55, sillRear - sillFront),
			Vector3.new(side * (W / 2 - tire / 2 - 0.2), clear + 0.35, (sillFront + sillRear) / 2),
			color:Lerp(Palette.Black, 0.35),
			M.SmoothPlastic
		)
	end

	-- المقصورة: أعمدة وسقف وزجاج مائل
	local roofY = H - 0.18
	local rake = math.min(2.6, (H - belt) * (if spec.class == "رياضية" then 1.35 else 0.95))
	local rearSlope = L * p.rearSlope
	local roofFront, roofRear = hoodEnd + rake, cabinEnd - rearSlope
	box(
		"Roof",
		Vector3.new(W - 0.9, 0.3, roofRear - roofFront + 0.3),
		Vector3.new(0, roofY, (roofFront + roofRear) / 2),
		color,
		paint,
		shine
	)
	local glass = { Transparency = 0.62, Reflectance = 0.05 }
	local wsLength = math.sqrt(rake * rake + (roofY - belt) ^ 2)
	local wsAngle = math.atan2(roofY - belt, rake)
	local windshield = CFrame.new(0, (roofY + belt) / 2, hoodEnd + rake / 2) * CFrame.Angles(wsAngle, 0, 0)
	box("Windshield", Vector3.new(W - 1.3, 0.12, wsLength), windshield, rgb(150, 176, 184), M.Glass, glass)
	local rgLength = math.sqrt(rearSlope * rearSlope + (roofY - belt) ^ 2)
	local rearGlass = CFrame.new(0, (roofY + belt) / 2, cabinEnd - rearSlope / 2)
		* CFrame.Angles(-math.atan2(roofY - belt, math.max(rearSlope, 0.01)), 0, 0)
	box("RearGlass", Vector3.new(W - 1.3, 0.12, rgLength), rearGlass, rgb(120, 146, 156), M.Glass, glass)
	for _, side in { -1, 1 } do
		box(
			"PillarA",
			Vector3.new(0.35, 0.3, wsLength + 0.2),
			windshield * CFrame.new(side * (W / 2 - 0.55), 0, 0),
			color,
			paint
		)
		box(
			"PillarC",
			Vector3.new(0.35, 0.3, rgLength + 0.2),
			rearGlass * CFrame.new(side * (W / 2 - 0.55), 0, 0),
			color,
			paint
		)
		box(
			"RoofRail",
			Vector3.new(0.3, 0.34, roofRear - roofFront + 0.3),
			Vector3.new(side * (W / 2 - 0.55), roofY - 0.02, (roofFront + roofRear) / 2),
			color,
			paint
		)
	end

	-- الأبواب: مجموعات مستقلة تدور عند المقدمة
	local doorsEach = if spec.seats > 2 then 2 else 1
	local doorZone0, doorZone1 = hoodEnd + 0.35, cabinEnd - math.max(0.3, rearSlope * 0.45)
	local doorLength = (doorZone1 - doorZone0) / doorsEach
	local doors = Instance.new("Folder")
	doors.Name = "Doors"
	doors.Parent = model
	for index = 1, doorsEach do
		for _, side in { -1, 1 } do
			local z0 = doorZone0 + (index - 1) * doorLength
			local zc = z0 + doorLength / 2
			local name = (if index == 1 then "Front" else "Rear") .. (if side < 0 then "Left" else "Right")
			if simple then
				box(
					"DoorPanel",
					Vector3.new(0.3, belt - clear - 0.5, doorLength - 0.08),
					Vector3.new(side * (W / 2 - 0.12), (belt + clear + 0.5) / 2, zc),
					color,
					paint,
					shine
				)
				box(
					"SideGlass",
					Vector3.new(0.12, roofY - belt - 0.1, doorLength - 0.4),
					Vector3.new(side * (W / 2 - 0.45), (roofY + belt) / 2, zc),
					rgb(60, 76, 84),
					M.Glass,
					{ Transparency = 0.15 }
				)
			else
				local door = Instance.new("Model")
				door.Name = name
				door.Parent = doors
				local hinge = Instance.new("Part")
				hinge.Name = "Hinge"
				hinge.Size = Vector3.new(0.2, 0.2, 0.2)
				hinge.Transparency = 1
				hinge.CFrame = CFrame.new(side * (W / 2 - 0.15), (belt + clear) / 2, z0)
				attach(hinge, door)
				local function doorPart(
					partName: string,
					size: Vector3,
					position: Vector3,
					c: Color3,
					material: Enum.Material?,
					extra: any?
				)
					local part = Instance.new("Part")
					part.Name = partName
					part.Size = size
					part.CFrame = CFrame.new(position)
					part.Color = c
					part.Material = material or paint
					for key, value in extra or {} do
						(part :: any)[key] = value
					end
					return attach(part, door, hinge)
				end
				doorPart(
					"Panel",
					Vector3.new(0.32, belt - clear - 0.5, doorLength - 0.08),
					Vector3.new(side * (W / 2 - 0.12), (belt + clear + 0.5) / 2, zc),
					color,
					paint,
					shine
				)
				doorPart(
					"Trim",
					Vector3.new(0.2, belt - clear - 0.8, doorLength - 0.4),
					Vector3.new(side * (W / 2 - 0.36), (belt + clear + 0.5) / 2, zc),
					rgb(70, 62, 54),
					M.Fabric
				)
				doorPart(
					"Handle",
					Vector3.new(0.12, 0.16, 0.7),
					Vector3.new(side * (W / 2 + 0.06), belt - 0.45, z0 + doorLength - 0.9),
					rgb(200, 202, 204),
					M.Metal
				)
				doorPart(
					"ArmRest",
					Vector3.new(0.4, 0.2, doorLength * 0.5),
					Vector3.new(side * (W / 2 - 0.55), belt - 0.75, zc),
					rgb(50, 46, 42),
					M.Fabric
				)
				doorPart(
					"SideGlass",
					Vector3.new(0.1, roofY - belt - 0.1, doorLength - 0.35),
					Vector3.new(side * (W / 2 - 0.42), (roofY + belt) / 2, zc + 0.05),
					rgb(120, 146, 156),
					M.Glass,
					{ Transparency = 0.6 }
				)
				doorPart(
					"Frame",
					Vector3.new(0.18, roofY - belt, 0.2),
					Vector3.new(side * (W / 2 - 0.42), (roofY + belt) / 2, z0 + doorLength - 0.1),
					Palette.Black,
					M.SmoothPlastic
				)
				door.PrimaryPart = hinge
			end
			if index == 1 then
				local mirror = box(
					"MirrorArm",
					Vector3.new(0.9, 0.6, 0.5),
					Vector3.new(side * (W / 2 + 0.35), belt + 0.35, hoodEnd + 1),
					color,
					paint
				)
				mirror.Name = "Mirror"
			end
		end
	end

	-- الأنوار
	local lights = Instance.new("Folder")
	lights.Name = "Lights"
	lights.Parent = model
	for _, side in { -1, 1 } do
		local head = box(
			"Headlight",
			Vector3.new(W * 0.2, 0.55, 0.2),
			Vector3.new(side * W * 0.37, belt - 0.65, zf - 0.02),
			rgb(232, 236, 240),
			M.Glass,
			nil,
			lights
		)
		local tail = box(
			"TailLight",
			Vector3.new(W * 0.17, 0.6, 0.2),
			Vector3.new(side * W * 0.39, belt - 0.6, zr + 0.02),
			rgb(120, 16, 14),
			M.Glass,
			nil,
			lights
		)
		box(
			if side < 0 then "IndicatorLeft" else "IndicatorRight",
			Vector3.new(0.5, 0.3, 0.2),
			Vector3.new(side * W * 0.45, belt - 1.1, zf),
			rgb(150, 90, 20),
			M.Glass,
			nil,
			lights
		)
		box(
			if side < 0 then "IndicatorLeft" else "IndicatorRight",
			Vector3.new(0.5, 0.3, 0.2),
			Vector3.new(side * W * 0.45, belt - 1.1, zr),
			rgb(150, 90, 20),
			M.Glass,
			nil,
			lights
		)
		if not simple then
			local beam = Instance.new("SpotLight")
			beam.Name = "Beam"
			beam.Range, beam.Brightness, beam.Angle = 58, 2.6, 62
			beam.Color = rgb(255, 244, 222)
			beam.Face = Enum.NormalId.Front
			beam.Enabled = false
			beam.Parent = head
			local glow = Instance.new("PointLight")
			glow.Name = "Glow"
			glow.Range, glow.Brightness = 9, 0.8
			glow.Color = rgb(255, 40, 30)
			glow.Enabled = false
			glow.Parent = tail
		end
	end
	for _, z in { zf - 0.06, zr + 0.06 } do
		local plate = box(
			"Plate",
			Vector3.new(1.9, 0.62, 0.08),
			Vector3.new(0, clear + (if z < 0 then 1.05 else 1.25), z),
			Palette.White,
			M.SmoothPlastic
		)
		if not simple then
			local gui = Instance.new("SurfaceGui")
			gui.Name = "PlateGui"
			gui.Face = if z < 0 then Enum.NormalId.Front else Enum.NormalId.Back
			gui.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud
			gui.PixelsPerStud = 90
			gui.MaxDistance = 60
			local text = Instance.new("TextLabel")
			text.Name = "PlateText"
			text.Size = UDim2.fromScale(1, 1)
			text.BackgroundTransparency = 1
			text.TextScaled = true
			text.FontFace = Font.new("rbxasset://fonts/families/GothamSSm.json", Enum.FontWeight.Bold)
			text.TextColor3 = Palette.Black
			text.Text = "ح ز م ٢٤٦"
			text.Parent = gui
			gui.Parent = plate
		end
	end
	if spec.class == "عسكرية خيالية" then
		box(
			"RoofRack",
			Vector3.new(W - 1.6, 0.3, 4),
			Vector3.new(0, roofY + 0.35, (roofFront + roofRear) / 2),
			Palette.Black,
			M.Metal
		)
		box(
			"BullBar",
			Vector3.new(W * 0.8, 1.6, 0.3),
			Vector3.new(0, clear + 1.4, zf - 0.4),
			Palette.Black,
			M.Metal
		)
	end

	if simple then
		for index, z in { wheelFront, wheelRear } do
			for _, side in { -1, 1 } do
				box(
					`Wheel{index}{side}`,
					Vector3.new(tire, r * 2, r * 2),
					Vector3.new(side * (W / 2 - tire / 2), r, z),
					Palette.Black,
					M.Rubber,
					{ Shape = Enum.PartType.Cylinder }
				)
				box(
					"Rim",
					Vector3.new(tire + 0.06, r * 1.15, r * 1.15),
					Vector3.new(side * (W / 2 - tire / 2), r, z),
					rgb(170, 172, 174),
					M.Metal,
					{ Shape = Enum.PartType.Cylinder }
				)
			end
		end
		return model
	end

	----------------------------------------------------------------- الداخلية
	local floorY = clear + 0.62
	box(
		"CabinFloor",
		Vector3.new(W - 0.7, 0.2, cabinEnd - hoodEnd),
		Vector3.new(0, floorY, (hoodEnd + cabinEnd) / 2),
		rgb(46, 44, 42),
		M.Fabric
	)
	box(
		"Firewall",
		Vector3.new(W - 0.7, belt - floorY, 0.2),
		Vector3.new(0, (belt + floorY) / 2, hoodEnd + 0.2),
		rgb(40, 38, 36),
		M.SmoothPlastic
	)
	local dashZ = hoodEnd + 1.15
	box(
		"Dashboard",
		Vector3.new(W - 0.8, 0.8, 1.7),
		Vector3.new(0, belt - 0.28, dashZ),
		rgb(52, 48, 44),
		M.Leather
	)
	box(
		"DashTop",
		Vector3.new(W - 0.8, 0.12, 1.9),
		Vector3.new(0, belt + 0.14, dashZ - 0.05),
		rgb(36, 34, 32),
		M.Leather
	)
	local driverX = -W * 0.235
	local cluster = box(
		"Cluster",
		Vector3.new(1.7, 0.56, 0.16),
		CFrame.new(driverX, belt + 0.12, dashZ + 0.86) * CFrame.Angles(math.rad(-14), math.pi, 0),
		Palette.Black,
		M.Glass
	)
	local radio = box(
		"Infotainment",
		Vector3.new(1.3, 0.8, 0.1),
		CFrame.new(0, belt - 0.12, dashZ + 0.9) * CFrame.Angles(math.rad(-8), math.pi, 0),
		Palette.Black,
		M.Glass
	)
	for _, item in { { cluster, "ClusterGui" }, { radio, "RadioGui" } } :: { any } do
		local gui = Instance.new("SurfaceGui")
		gui.Name = item[2]
		gui.Face = Enum.NormalId.Front
		gui.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud
		gui.PixelsPerStud = 150
		gui.LightInfluence = 0
		gui.MaxDistance = 14
		gui.Parent = item[1]
	end
	box(
		"CenterConsole",
		Vector3.new(0.9, 0.9, 3.4),
		Vector3.new(0, floorY + 0.5, dashZ + 2.6),
		rgb(48, 44, 40),
		M.Leather
	)
	box(
		"GearStick",
		Vector3.new(0.18, 0.8, 0.18),
		CFrame.new(0, floorY + 1.3, dashZ + 1.9) * CFrame.Angles(math.rad(-10), 0, 0),
		Palette.Black,
		M.Metal
	)

	-- المقود: حلقة من قطع صغيرة + جذع
	local steering = Instance.new("Model")
	steering.Name = "SteeringWheel"
	steering.Parent = model
	local hub = Instance.new("Part")
	hub.Name = "Hub"
	hub.Size = Vector3.new(0.5, 0.5, 0.2)
	hub.Color = rgb(30, 28, 26)
	hub.CFrame = CFrame.new(driverX, belt - 0.22, dashZ + 1.4) * CFrame.Angles(math.rad(-24), 0, 0)
	attach(hub, steering)
	steering.PrimaryPart = hub
	for index = 1, 12 do
		local angle = index / 12 * math.pi * 2
		local part = Instance.new("Part")
		part.Name = "Rim"
		part.Size = Vector3.new(0.38, 0.14, 0.14)
		part.Color = rgb(30, 28, 26)
		part.Material = M.Leather
		part.CFrame = hub.CFrame * CFrame.Angles(0, 0, angle) * CFrame.new(0, 0.66, 0)
		attach(part, steering, hub)
	end
	for _, angle in { 90, -90, 180 } do
		local spoke = Instance.new("Part")
		spoke.Name = "Spoke"
		spoke.Size = Vector3.new(0.14, 0.62, 0.08)
		spoke.Color = rgb(150, 150, 152)
		spoke.CFrame = hub.CFrame * CFrame.Angles(0, 0, math.rad(angle)) * CFrame.new(0, 0.33, 0)
		attach(spoke, steering, hub)
	end

	-- المقاعد
	local seatColor = if spec.class == "رياضية" then rgb(120, 26, 28) else rgb(110, 92, 72)
	local rows = if spec.seats > 2 then { dashZ + 3.4, dashZ + 6.9 } else { dashZ + 3.4 }
	local seatIndex = 0
	for row, z in rows do
		for _, x in { driverX, -driverX } do
			seatIndex += 1
			local seat: any = Instance.new(if seatIndex == 1 then "VehicleSeat" else "Seat")
			seat.Name = if seatIndex == 1 then "DriverSeat" else `PassengerSeat{seatIndex - 1}`
			seat.Size = Vector3.new(1.9, 0.4, 1.9)
			seat.CFrame = CFrame.new(x, floorY + 0.28, z)
			seat.Color = seatColor
			seat.Material = M.Leather
			if seatIndex == 1 then
				seat.HeadsUpDisplay = false
				seat.Torque = 0
				seat.MaxSpeed = 0
			end
			attach(seat, model)
			box(
				"SeatBack",
				Vector3.new(1.9, 2.5, 0.45),
				CFrame.new(x, floorY + 1.6, z + 1.05) * CFrame.Angles(math.rad(-10), 0, 0),
				seatColor,
				M.Leather
			)
			box(
				"HeadRest",
				Vector3.new(1, 0.6, 0.35),
				CFrame.new(x, math.min(floorY + 3.15, roofY - 0.45), z + 1.35),
				seatColor,
				M.Leather
			)
			if row == 1 then
				local belt3 = box(
					"Belt",
					Vector3.new(0.16, 2.4, 0.05),
					CFrame.new(x, floorY + 1.6, z - 0.18)
						* CFrame.Angles(math.rad(-10), 0, math.rad(if x < 0 then 36 else -36)),
					Palette.Black,
					M.Fabric,
					{ Transparency = 1 }
				)
				belt3.Name = if x < 0 then "BeltDriver" else "BeltPassenger"
			end
		end
	end

	-- غلاف تصادم للمقصورة
	local cage = box(
		"CabinCollider",
		Vector3.new(W - 1, H - belt, roofRear - roofFront),
		Vector3.new(0, (H + belt) / 2, (roofFront + roofRear) / 2),
		color,
		paint,
		{ Transparency = 1 }
	)
	cage.CanCollide = true
	local shell = box(
		"BodyCollider",
		Vector3.new(W, belt - clear - 0.9, L),
		Vector3.new(0, (belt + clear + 0.9) / 2, 0),
		color,
		paint,
		{ Transparency = 1 }
	)
	shell.CanCollide = true

	----------------------------------------------------------------- التعليق والعجلات
	local wheels = Instance.new("Folder")
	wheels.Name = "Wheels"
	wheels.Parent = model
	local vertical = CFrame.Angles(0, 0, math.rad(90)) -- محور X للأعلى
	local lateral = CFrame.Angles(0, math.pi, 0) -- محور X إلى يسار السيارة
	local function attachment(parent: Instance, name: string, cf: CFrame): Attachment
		local a = Instance.new("Attachment")
		a.Name = name
		a.CFrame = cf
		a.Parent = parent
		return a
	end
	for index, z in { wheelFront, wheelRear } do
		for _, side in { -1, 1 } do
			local name = (if index == 1 then "Front" else "Rear") .. (if side < 0 then "Left" else "Right")
			local center = CFrame.new(side * (W / 2 - tire / 2), r, z)
			local wheel = Instance.new("Part")
			wheel.Name = name
			wheel.Shape = Enum.PartType.Cylinder
			wheel.Size = Vector3.new(tire, r * 2, r * 2)
			wheel.CFrame = center
			wheel.Color = Palette.Black
			wheel.Material = M.Rubber
			wheel.TopSurface, wheel.BottomSurface = Enum.SurfaceType.Smooth, Enum.SurfaceType.Smooth
			wheel.CustomPhysicalProperties =
				PhysicalProperties.new(1.4, math.min(2, spec.tireGrip), 0, 100, 100)
			wheel.Parent = wheels
			for _, detail in
				{
					{ "Rim", tire + 0.08, r * 1.24, rgb(176, 178, 180) },
					{ "Cap", tire + 0.14, r * 0.4, rgb(60, 60, 62) },
				} :: { any }
			do
				local rim = Instance.new("Part")
				rim.Name = detail[1]
				rim.Shape = Enum.PartType.Cylinder
				rim.Size = Vector3.new(detail[2], detail[3], detail[3])
				rim.CFrame = center
				rim.Color = detail[4]
				rim.Material = M.Metal
				attach(rim, wheel, wheel)
			end
			for spoke = 1, 5 do
				local part = Instance.new("Part")
				part.Name = "WheelSpoke"
				part.Size = Vector3.new(tire + 0.12, r * 1.05, 0.2)
				part.Color = rgb(90, 92, 94)
				part.Material = M.Metal
				part.CFrame = center * CFrame.Angles(spoke / 5 * math.pi, 0, 0)
				attach(part, wheel, wheel)
			end

			local function link(partName: string): Part
				local part = Instance.new("Part")
				part.Name = name .. partName
				part.Size = Vector3.new(0.9, 0.9, 0.9)
				part.CFrame = center
				part.Transparency = 1
				part.CanCollide = false
				part.CanQuery = false
				part.CanTouch = false
				part.CustomPhysicalProperties = PhysicalProperties.new(7, 0.3, 0, 1, 1)
				part.Parent = wheels
				return part
			end
			local hubPart = link("Hub")
			local toChassis = chassis.CFrame:ToObjectSpace(center)
			local slide = Instance.new("PrismaticConstraint")
			slide.Name = name .. "Slide"
			slide.Attachment0 = attachment(chassis, name .. "Mount", toChassis * vertical)
			slide.Attachment1 = attachment(hubPart, "Slide", vertical)
			slide.LimitsEnabled = true
			slide.LowerLimit, slide.UpperLimit = -0.55, 0.6
			slide.Parent = wheels
			local spring = Instance.new("SpringConstraint")
			spring.Name = name .. "Spring"
			spring.Attachment0 = attachment(chassis, name .. "SpringTop", toChassis * CFrame.new(0, 2.2, 0))
			spring.Attachment1 = attachment(hubPart, "SpringBottom", CFrame.identity)
			spring.FreeLength = 2.2 + spec.suspensionSag
			spring.LimitsEnabled = false
			spring.Visible = false
			spring.Parent = wheels
			local carrier = hubPart
			if index == 1 then
				local knuckle = link("Knuckle")
				local steer = Instance.new("HingeConstraint")
				steer.Name = name .. "Steer"
				steer.Attachment0 = attachment(hubPart, "Steer", vertical)
				steer.Attachment1 = attachment(knuckle, "Steer", vertical)
				steer.ActuatorType = Enum.ActuatorType.Servo
				steer.AngularSpeed = 5
				steer.ServoMaxTorque = 200000
				steer.LimitsEnabled = true
				steer.LowerAngle, steer.UpperAngle = -spec.maxSteer - 2, spec.maxSteer + 2
				steer.Parent = wheels
				carrier = knuckle
			end
			local motor = Instance.new("HingeConstraint")
			motor.Name = name .. "Motor"
			motor.Attachment0 = attachment(carrier, "Axle", lateral)
			motor.Attachment1 = attachment(wheel, "Axle", lateral)
			motor.ActuatorType = Enum.ActuatorType.Motor
			motor.MotorMaxTorque = 0
			motor.AngularVelocity = 0
			motor.Parent = wheels
			for _, other in { chassis, cage, shell } do
				local none = Instance.new("NoCollisionConstraint")
				none.Part0 = wheel
				none.Part1 = other
				none.Parent = wheel
			end
		end
	end
	-- مقاومة الهواء والتثبيت
	local drag = Instance.new("VectorForce")
	drag.Name = "Drag"
	drag.Attachment0 = attachment(chassis, "Center", CFrame.identity)
	drag.RelativeTo = Enum.ActuatorRelativeTo.World
	drag.ApplyAtCenterOfMass = true
	drag.Force = Vector3.zero
	drag.Parent = chassis
	-- عين السائق: seatDrop ينزّل الجسم داخل المقعد حتى لا يخترق الرأس السقف
	local seatTop = floorY + 0.48
	local drop = math.max(0.45, seatTop + 3.95 - (roofY - 0.15))
	model:SetAttribute("SeatDrop", drop)
	attachment(chassis, "DriverEye", CFrame.new(driverX, seatTop + 3.2 - drop - (clear + 0.3), dashZ + 3.1))
	attachment(chassis, "Exhaust", CFrame.new(W * 0.3, 0, L / 2 - 0.4))
	return model
end

return VehicleGenerator
