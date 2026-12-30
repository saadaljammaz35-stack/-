--!strict
-- سيارات الحي: الخادم يرسل مواقع مضغوطة خمس مرات في الثانية، والعميل يرسمها بنعومة من مجمّع نماذج.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local Net = require(ReplicatedStorage.Shared.Network.Net)
local ObjectPool = require(ReplicatedStorage.Shared.Utilities.ObjectPool)

local TrafficController =
	{ Name = "TrafficController", Dependencies = { "GraphicsController", "LightingController" } }

local BYTES = 14
local PAINTS = {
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

function TrafficController.Init(self: any, context: any)
	self.Graphics, self.Lighting = context.Services.GraphicsController, context.Services.LightingController
	self.Cars = {} :: { [number]: any }
	self._pools = {} :: { any }
	self._folder = Instance.new("Folder")
	self._folder.Name = "Traffic"
	self._folder.Parent = workspace
end

-- كل القطع ملحومة في الشاسيه المثبت، فتحريك السيارة قطعة واحدة.
local function prepare(template: Model): any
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

function TrafficController.Start(self: any)
	local templates = ReplicatedStorage:WaitForChild("TrafficModels"):GetChildren()
	table.sort(templates, function(a: Instance, b: Instance)
		return a.Name < b.Name
	end)
	for index, template in templates do
		self._pools[index] = ObjectPool.new(function()
			return prepare(template :: Model)
		end, function(car)
			car.model.Parent = nil
		end, function(car)
			car.model:Destroy()
		end, 10)
	end
	Net.UnreliableEvent("TrafficSnapshot").OnClientEvent:Connect(function(data)
		self:Read(data)
	end)
	RunService.RenderStepped:Connect(function(dt)
		self:_move(dt)
	end)
end

function TrafficController.Read(self: any, data: buffer)
	local now = os.clock()
	local eye = workspace.CurrentCamera.CFrame.Position
	local seen = {}
	for at = 0, buffer.len(data) - BYTES, BYTES do
		local id = buffer.readu16(data, at)
		local position = Vector3.new(
			buffer.readi16(data, at + 2) / 2,
			buffer.readi16(data, at + 4) / 16,
			buffer.readi16(data, at + 6) / 2
		)
		if (position - eye).Magnitude < self.Graphics.Level.trafficDistance + 60 then
			local heading = buffer.readu16(data, at + 8) / 65535 * math.pi * 2
			local direction = Vector3.new(math.sin(heading), 0, math.cos(heading))
			seen[id] = true
			local car = self.Cars[id]
			if not car then
				local kind = (buffer.readu8(data, at + 11) - 1) % #self._pools + 1
				local body = self._pools[kind]:Get()
				car = { body = body, kind = kind, position = position, direction = direction }
				local color = PAINTS[buffer.readu8(data, at + 12) % #PAINTS + 1]
				for _, part in body.paint do
					part.Color = color
				end
				body.chassis.CFrame = CFrame.lookAt(position, position + direction)
					+ Vector3.new(0, body.height, 0)
				body.model.Parent = self._folder
				self.Cars[id] = car
			end
			car.target, car.targetDirection, car.at = position, direction, now
			car.speed = buffer.readu8(data, at + 10)
			local braking = buffer.readu8(data, at + 13) == 1 or car.speed < 2
			local lit = self.Lighting:LampsOn()
			local look = (if lit then 1 else 0) + (if braking then 2 else 0)
			if car.look ~= look then
				car.look = look
				for _, part in car.body.heads do
					part.Material = if lit then Enum.Material.Neon else Enum.Material.Glass
				end
				for _, part in car.body.tails do
					part.Material = if lit or braking then Enum.Material.Neon else Enum.Material.Glass
					part.Color = if braking then Color3.fromRGB(255, 40, 30) else Color3.fromRGB(140, 18, 16)
				end
			end
		end
	end
	for id, car in self.Cars do
		if not seen[id] then
			self.Cars[id] = nil
			self._pools[car.kind]:Release(car.body)
		end
	end
end

function TrafficController._move(self: any, dt: number)
	local now = os.clock()
	local parts, frames = {}, {}
	local blend = 1 - math.exp(-dt * 7)
	for _, car in self.Cars do
		-- نتوقع مكانها الحالي من آخر سرعة، ونقترب منه بنعومة.
		local ahead = car.target + car.targetDirection * car.speed * math.min(now - car.at, 0.5)
		car.position = if (ahead - car.position).Magnitude > 60
			then ahead
			else car.position:Lerp(ahead, blend)
		local direction = car.direction:Lerp(car.targetDirection, blend)
		car.direction = if direction.Magnitude > 0.05 then direction.Unit else car.targetDirection
		table.insert(parts, car.body.chassis)
		table.insert(
			frames,
			CFrame.lookAt(car.position, car.position + car.direction) + Vector3.new(0, car.body.height, 0)
		)
	end
	if #parts > 0 then
		workspace:BulkMoveTo(parts, frames, Enum.BulkMoveMode.FireCFrameChanged)
	end
end

return TrafficController
