--!strict
-- تجهيز نماذج سيارات الحي: المتحركة والواقفة عند البيوت.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local CarVisual = require(script.Parent.CarVisual)
local MeshLibrary = require(script.Parent.MeshLibrary)
local VehicleConfig = require(ReplicatedStorage.Shared.Config.VehicleConfig)

local CarModels = {}

CarModels.Paints = {
	Color3.fromRGB(238, 238, 234),
	Color3.fromRGB(238, 238, 234),
	Color3.fromRGB(196, 198, 200),
	Color3.fromRGB(40, 42, 46),
	Color3.fromRGB(110, 114, 120),
	Color3.fromRGB(186, 172, 146),
	Color3.fromRGB(132, 28, 30),
	Color3.fromRGB(34, 62, 110),
	Color3.fromRGB(72, 52, 40),
}

export type Body = {
	model: Model,
	chassis: BasePart,
	height: number,
	paint: { BasePart },
	heads: { BasePart },
	tails: { BasePart },
	rims: { { weld: Weld, rest: CFrame, side: number } },
	radius: number,
	turned: number,
}

local templates: { Model }? = nil
function CarModels.Templates(): { Model }
	if not templates then
		local list = ReplicatedStorage:WaitForChild("TrafficModels"):GetChildren() :: any
		table.sort(list, function(a: Instance, b: Instance)
			return a.Name < b.Name
		end)
		templates = list
	end
	return templates :: { Model }
end

-- يستبدل القطع المبنية بالشكل الحقيقي الخفيف، ويحافظ على لون السيارة وحالة أنوارها.
local function dress(body: Body, spec: any, set: MeshLibrary.Set)
	if body.chassis.Parent ~= body.model then
		return -- انحذفت وهي في الانتظار
	end
	local color = if body.paint[1] then body.paint[1].Color else CarModels.Paints[1]
	local lit = body.heads[1] ~= nil and body.heads[1].Material == Enum.Material.Neon
	local tail = body.tails[1]
	local tailColor, tailMaterial = tail and tail.Color, tail and tail.Material
	for _, part in body.model:GetDescendants() do
		if
			part:IsA("BasePart")
			and part ~= body.chassis
			and part.Name ~= "Collider"
			and part.Name ~= "Plate"
		then
			part:Destroy()
		end
	end
	body.chassis.Transparency = 1
	body.paint, body.heads, body.tails, body.rims = {}, {}, {}, {}
	local ground = body.chassis.CFrame * CFrame.new(0, -body.height, 0)
	local scale = spec.meshScale or Vector3.one
	for slot, template in set do
		if string.sub(slot, 1, 6) == "Wheel." then
			continue
		end
		local copy = MeshLibrary.Attach(template, body.chassis, ground, scale, body.model)
		CarVisual.Dye(copy, CarVisual.Finish[slot])
		if slot == "Paint" then
			copy.Color = color
			table.insert(body.paint, copy)
		elseif slot == "Glass" then
			copy.Transparency = 0.12 -- المقصورة فاضية، فالزجاج شبه معتم
		elseif slot == "Head" then
			copy.Material = if lit then Enum.Material.Neon else copy.Material
			table.insert(body.heads, copy)
		elseif slot == "Tail" then
			if tailColor and tailMaterial then
				copy.Color, copy.Material = tailColor, tailMaterial
			end
			table.insert(body.tails, copy)
		end
	end
	for _, z in { spec.body.axleFront, spec.body.axleRear } do
		for _, side in { -1, 1 } do
			local center = CFrame.new(side * spec.body.track / 2, spec.wheelRadius, z)
				* CFrame.Angles(0, if side < 0 then math.pi else 0, 0)
			for _, kind in { "Tire", "Rim" } do
				local copy = MeshLibrary.Attach(
					set["Wheel." .. kind],
					body.chassis,
					ground * center,
					Vector3.one * spec.wheelRadius,
					body.model
				)
				CarVisual.Dye(copy, CarVisual.Finish[kind])
				if kind == "Rim" then
					local weld = copy:FindFirstChild("MeshWeld") :: Weld
					table.insert(body.rims, { weld = weld, rest = weld.C0, side = side })
				end
			end
		end
	end
end

-- يلف الجنوط بقدر المسافة المقطوعة.
function CarModels.Roll(body: Body, distance: number)
	body.turned = (body.turned + distance / body.radius) % (math.pi * 2)
	for _, rim in body.rims do
		rim.weld.C0 = rim.rest * CFrame.Angles(-body.turned * rim.side, 0, 0)
	end
end

function CarModels.Lamps(body: Body, lit: boolean, braking: boolean)
	for _, part in body.heads do
		part.Material = if lit then Enum.Material.Neon else Enum.Material.SmoothPlastic
	end
	for _, part in body.tails do
		part.Material = if lit or braking then Enum.Material.Neon else Enum.Material.SmoothPlastic
		part.Color = if braking then Color3.fromRGB(255, 40, 30) else Color3.fromRGB(140, 18, 16)
	end
end

-- كل القطع ملحومة في الشاسيه المثبت، فتحريك السيارة قطعة واحدة.
function CarModels.Prepare(template: Model): Body
	local model = template:Clone()
	local chassis = model.PrimaryPart :: BasePart
	local paint, heads, tails = {}, {}, {}
	for _, part in model:GetDescendants() do
		if part:IsA("BasePart") and part ~= chassis then
			local weld = Instance.new("WeldConstraint")
			weld.Part0, weld.Part1 = chassis, part
			weld.Parent = part
			part.Anchored = false
			part.Massless = true
			if part:GetAttribute("Paint") then
				table.insert(paint, part)
			elseif part.Name == "Headlight" then
				table.insert(heads, part)
			elseif part.Name == "TailLight" then
				table.insert(tails, part)
			end
		end
	end
	local size = model:GetExtentsSize()
	local collider = Instance.new("Part")
	collider.Name = "Collider"
	collider.Size = Vector3.new(size.X - 1, size.Y - 1.6, size.Z)
	collider.CFrame = chassis.CFrame * CFrame.new(0, size.Y / 2 - 0.2, 0)
	collider.Transparency = 1
	collider.Massless = true
	collider.CanQuery = false
	collider.Parent = model
	local weld = Instance.new("WeldConstraint")
	weld.Part0, weld.Part1 = chassis, collider
	weld.Parent = collider
	chassis.Anchored = true
	local spec = (VehicleConfig :: any)[template.Name]
	local body: Body = {
		model = model,
		chassis = chassis,
		height = chassis.Position.Y,
		paint = paint,
		heads = heads,
		tails = tails,
		rims = {},
		radius = spec.wheelRadius,
		turned = 0,
	}
	MeshLibrary.When("Cars", `{spec.mesh}Far`, function(set)
		dress(body, spec, set)
	end)
	return body
end

function CarModels.Paint(body: Body, index: number)
	local color = CarModels.Paints[index % #CarModels.Paints + 1]
	for _, part in body.paint do
		part.Color = color
	end
end

-- سيارة واقفة: نفس البذرة تعطي نفس النوع واللون كل مرة يرجع لها اللاعب.
function CarModels.Parked(frame: CFrame, seed: number): Model
	local rng = Random.new(seed)
	local list = CarModels.Templates()
	local body = CarModels.Prepare(list[rng:NextInteger(1, #list)])
	CarModels.Paint(body, rng:NextInteger(0, #CarModels.Paints - 1))
	CarModels.Lamps(body, false, false)
	body.chassis.CFrame = frame
		* CFrame.new(0, body.height, 0)
		* CFrame.Angles(0, rng:NextNumber(-0.02, 0.02), 0)
	return body.model
end

return CarModels
