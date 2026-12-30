--!strict
-- المرور: محاكاة بيانات على الخادم حول اللاعبين فقط، ولقطات مضغوطة للعميل الذي يرسم السيارات.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local EmergencyConfig = require(ReplicatedStorage.Shared.Config.EmergencyConfig)
local GraphicsConfig = require(ReplicatedStorage.Shared.Config.GraphicsConfig)
local MapData = require(ReplicatedStorage.Shared.Config.MapData)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local TrafficGraph = require(ReplicatedStorage.Shared.Utilities.TrafficGraph)
local TrafficSim = require(ReplicatedStorage.Shared.Utilities.TrafficSim)

local TrafficService =
	{ Name = "TrafficService", Dependencies = { "PlayerService", "TimeService", "EmergencyService" } }

TrafficService.StepSeconds = 0.1
TrafficService.SnapshotEvery = 2 -- كل خطوتين = 5 لقطات بالثانية
local BYTES_PER_CAR = 14

function TrafficService.Init(self: any, context: any)
	self.Players, self.Time, self.Emergency =
		context.Services.PlayerService, context.Services.TimeService, context.Services.EmergencyService
	self.Graph = TrafficGraph.build(MapData.Roads, MapData.RoadClasses)
	self.Sim = TrafficSim.new(self.Graph, 20250)
	self.Enabled = true
	self.Vehicles = {} :: { [Model]: boolean } -- سيارات اللاعبين كعوائق
	self._signals = ""
	self:_publishSignals()
end

function TrafficService.Start(self: any)
	task.spawn(function()
		local tick_ = 0
		while true do
			local dt = task.wait(TrafficService.StepSeconds)
			tick_ += 1
			self:Step(math.min(dt, 0.25), tick_)
		end
	end)
end

function TrafficService.Target(self: any, profile: any): number
	local quality = profile.settings.graphics
	local level = (GraphicsConfig.Levels :: any)[quality] or GraphicsConfig.Levels.MEDIUM
	local factor = (EmergencyConfig.Profile :: any)[self.Emergency:State()].traffic
	return math.floor(level.trafficCars * TrafficSim.Density(self.Time.Hour) * factor + 0.5)
end

function TrafficService._obstacles(self: any)
	local list = {}
	for player in self.Players.Data.Profiles do
		local position = self.Players:Position(player)
		if position then
			table.insert(list, { position = position, radius = 2 })
		end
	end
	for model in self.Vehicles do
		if model.PrimaryPart then
			table.insert(list, { position = model.PrimaryPart.Position, radius = 7 })
		end
	end
	self.Sim.obstacles = list
end

function TrafficService._publishSignals(self: any)
	local phases = {}
	for index, light in self.Sim.lights do
		phases[index] = tostring(light.phase)
	end
	local text = table.concat(phases)
	if text ~= self._signals then
		self._signals = text
		workspace:SetAttribute("SignalPhases", text)
	end
end

function TrafficService.Step(self: any, dt: number, count: number)
	self:_obstacles()
	self.Sim:Step(dt)
	self:_publishSignals()
	for player, profile in self.Players.Data.Profiles do
		local position = self.Players:Position(player)
		if position then
			if count % 5 == 0 then
				self:_population(position, if self.Enabled then self:Target(profile) else 0)
			end
			if count % TrafficService.SnapshotEvery == 0 then
				self:_snapshot(player, position)
			end
		end
	end
end

function TrafficService._population(self: any, center: Vector3, target: number)
	local near = 0
	for id, car in self.Sim.cars do
		local distance = (car.position - center).Magnitude
		if distance > 900 then
			self.Sim:Remove(id)
		else
			near += 1
			if near > target and distance > 260 then
				self.Sim:Remove(id)
				near -= 1
			end
		end
	end
	if near < target then
		self.Sim:Spawn(center, 220, 760)
	end
end

-- كل سيارة: رقم، موقع، اتجاه، سرعة، طراز. 14 بايت بدل جدول كامل.
function TrafficService._snapshot(self: any, player: Player, center: Vector3)
	if not player.Parent then
		return -- خرج اللاعب وحفظه ما زال يُكتب
	end
	local cars: { any } = {}
	for _, car in self.Sim.cars do
		if (car.position - center).Magnitude < 950 and #cars < 40 then
			table.insert(cars, car)
		end
	end
	local data = buffer.create(#cars * BYTES_PER_CAR)
	for index, car in cars do
		local at = (index - 1) * BYTES_PER_CAR
		buffer.writeu16(data, at, car.id)
		buffer.writei16(data, at + 2, math.clamp(math.round(car.position.X * 2), -32767, 32767))
		buffer.writei16(data, at + 4, math.clamp(math.round(car.position.Y * 16), -32767, 32767))
		buffer.writei16(data, at + 6, math.clamp(math.round(car.position.Z * 2), -32767, 32767))
		buffer.writeu16(
			data,
			at + 8,
			math.floor((math.atan2(car.direction.X, car.direction.Z) / (2 * math.pi) % 1) * 65535)
		)
		buffer.writeu8(data, at + 10, math.clamp(math.floor(car.speed), 0, 255))
		buffer.writeu8(data, at + 11, car.model % 256)
		buffer.writeu8(data, at + 12, car.color % 256)
		buffer.writeu8(data, at + 13, if car.waiting > 0 then 1 else 0)
	end
	Net.UnreliableEvent("TrafficSnapshot"):FireClient(player, data)
end

-- أقرب نقطة على مسار سيارات، لإحضار سيارة اللاعب.
function TrafficService.NearestLane(self: any, position: Vector3, minimum: number?): (Vector3?, Vector3?)
	local best, bestDirection, bestDistance = nil, nil, math.huge
	for _, id in TrafficGraph.lanesNear(self.Graph, position, 400) do
		local path = self.Graph.paths[id]
		for s = 10, math.max(10, path.length - 10), 12 do
			local point, direction = TrafficGraph.sample(path, s)
			local distance = (point - position).Magnitude
			if distance < bestDistance and distance >= (minimum or 0) then
				best, bestDirection, bestDistance = point, direction, distance
			end
		end
	end
	return best, bestDirection
end

return TrafficService
