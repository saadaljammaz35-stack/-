--!strict
-- تجهيز نماذج سيارات الحي: المتحركة والواقفة عند البيوت.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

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
	return {
		model = model,
		chassis = chassis,
		height = chassis.Position.Y,
		paint = paint,
		heads = heads,
		tails = tails,
	}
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
	for _, part in body.heads do
		part.Material = Enum.Material.Glass
	end
	for _, part in body.tails do
		part.Material = Enum.Material.Glass
		part.Color = Color3.fromRGB(140, 18, 16)
	end
	body.chassis.CFrame = frame
		* CFrame.new(0, body.height, 0)
		* CFrame.Angles(0, rng:NextNumber(-0.02, 0.02), 0)
	return body.model
end

return CarModels
