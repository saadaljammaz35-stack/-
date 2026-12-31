--!strict
-- يلبّس سيارة الخادم شكلها الحقيقي على العميل: يخفي القطع المبنية ويلحم الشبكات مكانها.
-- الفيزياء والأنوار والأبواب تبقى على القطع الأصلية، والشبكات تتبع ألوانها وموادها.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local MeshLibrary = require(script.Parent.MeshLibrary)
local VehicleConfig = require(ReplicatedStorage.Shared.Config.VehicleConfig)

local CarVisual = {}
local M = Enum.Material
local rgb = Color3.fromRGB

type Finish = { color: Color3, material: Enum.Material?, reflectance: number?, transparency: number? }

CarVisual.Finish = {
	Paint = { color = rgb(230, 230, 228), reflectance = 0.12 },
	Dark = { color = rgb(24, 24, 26) },
	Glass = { color = rgb(34, 42, 46), reflectance = 0.06, transparency = 0.7 },
	Chrome = { color = rgb(206, 208, 212), reflectance = 0.32 },
	Head = { color = rgb(216, 222, 228), reflectance = 0.22 },
	Tail = { color = rgb(132, 16, 14), reflectance = 0.1 },
	Amber = { color = rgb(196, 118, 28), reflectance = 0.1 },
	TurnFront = { color = rgb(218, 208, 190), reflectance = 0.16 },
	TurnRear = { color = rgb(140, 22, 16), reflectance = 0.1 },
	Tire = { color = rgb(26, 26, 27) },
	Rim = { color = rgb(168, 170, 174), reflectance = 0.2 },
	Leather = { color = rgb(122, 88, 58) },
	Stitch = { color = rgb(206, 190, 164) },
	Soft = { color = rgb(98, 89, 78) },
	Grip = { color = rgb(40, 38, 36) },
} :: { [string]: Finish }

local HIDDEN = {}
for _, name in
	{
		"EngineBay",
		"FrontBody",
		"Hood",
		"FrontBumper",
		"Grille",
		"GrilleTrim",
		"LowerGrille",
		"RearBumper",
		"RearCore",
		"BedFloor",
		"BedSide",
		"Tailgate",
		"RearBody",
		"Trunk",
		"Sill",
		"Roof",
		"Windshield",
		"RearGlass",
		"PillarA",
		"PillarC",
		"RoofRail",
		"Mirror",
		"Headlight",
		"TailLight",
		"IndicatorLeft",
		"IndicatorRight",
		"Panel",
		"Handle",
		"SideGlass",
		"Frame",
		"Rim",
		"Cap",
		"WheelSpoke",
		"DoorPanel",
		-- المقصورة
		"Dashboard",
		"DashTop",
		"CenterConsole",
		"GearStick",
		"SeatBack",
		"HeadRest",
		"Trim",
		"ArmRest",
		"Hub",
		"Spoke",
		"DriverSeat",
		"PassengerSeat1",
		"PassengerSeat2",
		"PassengerSeat3",
	}
do
	HIDDEN[name] = true
end

function CarVisual.Kind(slot: string): string
	local kind = string.split(slot, ".")[1]
	if string.sub(kind, 1, 4) == "Turn" then
		return if string.find(kind, "Front") then "TurnFront" else "TurnRear"
	end
	return kind
end

function CarVisual.Dye(part: BasePart, finish: Finish)
	part.Color = finish.color
	part.Material = finish.material or M.SmoothPlastic
	part.Reflectance = finish.reflectance or 0
	part.Transparency = finish.transparency or 0
end

-- القطعة الجديدة تتبع لون (ومادة) القطعة الأصلية كل ما غيّرها كود السيارة.
local function follow(copy: BasePart, source: BasePart, finish: Finish?)
	local function sync()
		if finish and source.Material ~= M.Neon then
			CarVisual.Dye(copy, finish)
		else
			copy.Color = source.Color
			if finish then
				copy.Material = M.Neon
				copy.Reflectance = 0
			end
		end
	end
	sync()
	source:GetPropertyChangedSignal("Color"):Connect(sync)
	if finish then
		source:GetPropertyChangedSignal("Material"):Connect(sync)
	end
end

-- موضع أصل الشبكة (منتصف السيارة على الأرض) من الشاسيه.
local function origin(chassis: BasePart, spec: any): CFrame
	return chassis.CFrame * CFrame.new(0, -(spec.groundClearance + 0.3), 0)
end

function CarVisual.Dress(model: Model): boolean
	local spec = VehicleConfig[model:GetAttribute("SpecId") :: any]
	local chassis = model.PrimaryPart
	if not spec or not chassis then
		return false
	end
	MeshLibrary.When("Cars", spec.mesh, function(set)
		MeshLibrary.When("Cars", "interior", function(cabin)
			if model.Parent and not model:FindFirstChild("Shell") then
				CarVisual._dress(model, chassis, spec, set, cabin)
			end
		end)
	end)
	return true
end

function CarVisual._dress(
	model: Model,
	chassis: BasePart,
	spec: any,
	set: MeshLibrary.Set,
	cabin: MeshLibrary.Set
)
	local shell = Instance.new("Folder")
	shell.Name = "Shell"
	local frame = origin(chassis, spec)
	local scale: Vector3 = spec.meshScale or Vector3.one
	local doors, wheels, lights =
		model:FindFirstChild("Doors"), model:FindFirstChild("Wheels"), model:FindFirstChild("Lights")
	local painted = model:FindFirstChild("Hood") :: BasePart?
	local lamps: { [string]: BasePart } = {}
	for _, light in if lights then lights:GetChildren() else {} do
		local rear = frame:PointToObjectSpace((light :: BasePart).Position).Z > 0
		if string.sub(light.Name, 1, 9) == "Indicator" then
			lamps[`Turn{if rear then "Rear" else "Front"}{string.sub(light.Name, 10)}`] = light :: BasePart
		else
			lamps[if rear then "Tail" else "Head"] = light :: BasePart
		end
	end
	for slot, template in set do
		local pieces = string.split(slot, ".")
		if pieces[1] == "Wheel" then
			continue
		end
		local base = chassis
		if pieces[2] and doors then
			local door = doors:FindFirstChild(pieces[2])
			-- الزجاج ينزل مع النافذة، والباقي يدور مع مفصلة الباب.
			local anchor = door and door:FindFirstChild(if pieces[1] == "Glass" then "SideGlass" else "Hinge")
			base = (anchor :: BasePart?) or chassis
		end
		-- الباب قد يكون مفتوحًا الآن، فنحسب الموضع من حالته المغلقة.
		local place = frame
		if base ~= chassis then
			place = base.CFrame * CarVisual._closed(base, chassis):ToObjectSpace(frame)
		end
		local copy = MeshLibrary.Attach(template, base, place, scale, shell)
		copy.DoubleSided = true
		local kind = CarVisual.Kind(slot)
		CarVisual.Dye(copy, CarVisual.Finish[kind])
		if kind == "Paint" and painted then
			copy.Reflectance = CarVisual.Finish.Paint.reflectance :: number
			follow(copy, painted)
		elseif lamps[pieces[1]] then
			follow(copy, lamps[pieces[1]], CarVisual.Finish[kind])
		end
	end
	for _, name in { "FrontLeft", "FrontRight", "RearLeft", "RearRight" } do
		local wheel = wheels and wheels:FindFirstChild(name)
		if wheel and wheel:IsA("BasePart") then
			CarVisual._wheel(wheel, set, spec, shell, if string.find(name, "Left") then -1 else 1)
			wheel.Transparency = 1
		end
	end
	CarVisual._cabin(model, spec, cabin, shell)
	for _, part in model:GetDescendants() do
		if part:IsA("BasePart") and HIDDEN[part.Name] and part.Parent ~= shell then
			part.Transparency = 1
		end
	end
	shell.Parent = model
	model:SetAttribute("Dressed", true)
end

local DASH_WIDTH, CARD_HEIGHT, CARD_LENGTH = 5.4, 2.4, 3.8
local FLIP = CFrame.Angles(0, math.pi, 0)

-- كل جزء من المقصورة يلحم في قطعته الأصلية، فالمقود يلف وكسوة الباب تتحرك معه.
function CarVisual._cabin(model: Model, spec: any, set: MeshLibrary.Set, parent: Instance)
	local function place(group: string, base: Instance?, turn: CFrame?, scale: Vector3?, tint: Color3?)
		if not base or not base:IsA("BasePart") then
			return
		end
		for slot, template in set do
			local pieces = string.split(slot, ".")
			if pieces[1] == group then
				local frame = base.CFrame * (turn or CFrame.identity)
				local copy = MeshLibrary.Attach(template, base, frame, scale, parent)
				CarVisual.Dye(copy, CarVisual.Finish[pieces[2]])
				if tint and pieces[2] == "Leather" then
					copy.Color = tint
				end
			end
		end
	end
	local wide = Vector3.new(spec.body.cabinWidth / DASH_WIDTH, 1, 1)
	place("Dash", model:FindFirstChild("Dashboard"), nil, wide)
	place("Hood", model:FindFirstChild("Cluster"), FLIP)
	place("Console", model:FindFirstChild("CenterConsole"))
	local steering = model:FindFirstChild("SteeringWheel")
	place("Steering", steering and steering:FindFirstChild("Hub"))
	for _, seat in model:GetChildren() do
		if seat:IsA("Seat") or seat:IsA("VehicleSeat") then
			place("Seat", seat, nil, nil, seat.Color)
		end
	end
	local doors = model:FindFirstChild("Doors")
	for _, door in if doors then doors:GetChildren() else {} do
		local trim = door:FindFirstChild("Trim")
		if trim and trim:IsA("BasePart") then
			local size = Vector3.new(1, trim.Size.Y / CARD_HEIGHT, trim.Size.Z / CARD_LENGTH)
			place("Card", trim, if string.find(door.Name, "Right") then FLIP else nil, size)
		end
	end
end

-- CFrame القطعة لو كانت كل لحاماتها في وضعها الأول.
function CarVisual._closed(part: BasePart, chassis: BasePart): CFrame
	local rest = part:GetAttribute("Rest")
	if typeof(rest) == "CFrame" then
		return chassis.CFrame * rest
	end
	return part.CFrame
end

function CarVisual._wheel(wheel: BasePart, set: MeshLibrary.Set, spec: any, parent: Instance, side: number)
	local radius = spec.wheelRadius
	local turn = if side < 0 then CFrame.Angles(0, math.pi, 0) else CFrame.identity
	for _, kind in { "Tire", "Rim" } do
		local template = set["Wheel." .. kind]
		if template then
			local copy =
				MeshLibrary.Attach(template, wheel, wheel.CFrame * turn, Vector3.one * radius, parent)
			CarVisual.Dye(copy, CarVisual.Finish[kind])
		end
	end
end

return CarVisual
