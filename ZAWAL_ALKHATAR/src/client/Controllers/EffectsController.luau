--!strict
-- المؤثرات: مطر وغبار وبرق، أحداث السماء، قبة الدرع، وانفراج زوال الخطر.
local CollectionService = game:GetService("CollectionService")
local Debris = game:GetService("Debris")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local TweenService = game:GetService("TweenService")

local EmergencyConfig = require(ReplicatedStorage.Shared.Config.EmergencyConfig)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local ObjectPool = require(ReplicatedStorage.Shared.Utilities.ObjectPool)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)
local WeatherConfig = require(ReplicatedStorage.Shared.Config.WeatherConfig)

local EffectsController = {
	Name = "EffectsController",
	Dependencies = { "GraphicsController", "LightingController", "CameraController", "AudioController" },
}

function EffectsController.Init(self: any, context: any)
	local services = context.Services
	self.Graphics, self.Lighting, self.Camera, self.Audio =
		services.GraphicsController,
		services.LightingController,
		services.CameraController,
		services.AudioController
	self._folder = Instance.new("Folder")
	self._folder.Name = "Effects"
	self._folder.Parent = workspace
	self._embers = ObjectPool.new(function()
		return self:_ember()
	end, function(ember)
		ember.part.Parent = nil
	end, function(ember)
		ember.part:Destroy()
	end, 40)
	self._flying = {} :: { any }
end

local function blank(name: string, size: Vector3, parent: Instance): Part
	local part = Instance.new("Part")
	part.Name = name
	part.Size = size
	part.Transparency = 1
	part.Anchored = true
	part.CanCollide = false
	part.CanQuery = false
	part.CanTouch = false
	part.Parent = parent
	return part
end

function EffectsController.Start(self: any)
	self:_weatherParts()
	Net.Event("SkyEvent").OnClientEvent:Connect(function(data)
		self:Sky(data.id, data.seed, data.power)
	end)
	Net.Event("StoryEvent").OnClientEvent:Connect(function(data)
		if data.kind == "allclear" then
			self:AllClear()
		end
	end)
	Net.Event("DefenseEvent").OnClientEvent:Connect(function(data)
		if data.kind == "result" then
			self:Beam(data.ok)
		elseif data.kind == "start" then
			self:Shield(true)
		elseif data.kind == "finish" then
			self:Shield(data.success, 6)
			if data.success then
				self:Intercept()
			end
		end
	end)
	RunService.RenderStepped:Connect(function(dt)
		self:_follow(dt)
	end)
end

function EffectsController._weatherParts(self: any)
	local rain = blank("Rain", Vector3.new(90, 1, 90), self._folder)
	local drops = Instance.new("ParticleEmitter")
	drops.Color = ColorSequence.new(Color3.fromRGB(190, 204, 220))
	drops.Orientation = Enum.ParticleOrientation.VelocityParallel
	drops.Size = NumberSequence.new(0.09)
	drops.Squash = NumberSequence.new(3.4)
	drops.Transparency = NumberSequence.new(0.45)
	drops.Lifetime = NumberRange.new(0.6, 0.8)
	drops.Speed = NumberRange.new(80, 96)
	drops.EmissionDirection = Enum.NormalId.Bottom
	drops.Rate = 0
	drops.Parent = rain
	local dust = blank("Dust", Vector3.new(110, 26, 110), self._folder)
	local grains = Instance.new("ParticleEmitter")
	grains.Color = ColorSequence.new(Color3.fromRGB(206, 170, 120))
	grains.Size = NumberSequence.new({ NumberSequenceKeypoint.new(0, 4), NumberSequenceKeypoint.new(1, 11) })
	grains.Transparency = NumberSequence.new({
		NumberSequenceKeypoint.new(0, 1),
		NumberSequenceKeypoint.new(0.3, 0.86),
		NumberSequenceKeypoint.new(1, 1),
	})
	grains.Lifetime = NumberRange.new(2, 4)
	grains.Speed = NumberRange.new(2, 6)
	grains.Acceleration = Vector3.new(16, 0, 6)
	grains.RotSpeed = NumberRange.new(-20, 20)
	grains.Rate = 0
	grains.Parent = dust
	self._rain, self._drops, self._dust, self._grains = rain, drops, dust, grains
end

function EffectsController._follow(self: any, dt: number)
	local eye = workspace.CurrentCamera.CFrame.Position
	local weather, level = self.Lighting.Weather, self.Graphics.Level
	-- تحت السقف لا يمطر فوق رأسك: نرفع المصدر إذا فوقك شي.
	self._rain.CFrame = CFrame.new(eye + Vector3.new(0, 34, 0))
	self._dust.CFrame = CFrame.new(eye)
	if os.clock() > (self._roofAt or 0) then
		self._roofAt = os.clock() + 0.4
		self._covered = workspace:Raycast(eye, Vector3.new(0, 40, 0)) ~= nil
		self._drops.Rate = if self._covered then 0 else 900 * weather.rain * level.rainRate
		self._grains.Rate = (if self._covered then 0.1 else 1) * 60 * weather.dust * level.particleRate
		self.Audio:Loop(
			"wind",
			"wind_loop",
			weather.wind > 8,
			{ volume = math.clamp(weather.wind / 60, 0.05, 0.5) }
		)
		self.Audio:Loop(
			"rain",
			"rain_loop",
			weather.rain > 0.1,
			{ volume = weather.rain * (if self._covered then 0.15 else 0.4) }
		)
	end
	local kind = (WeatherConfig.Kinds :: any)[workspace:GetAttribute("Weather") or "clear"]
	if kind and kind.lightning and weather.rain > 0.5 and os.clock() > (self._boltAt or 0) then
		self._boltAt = os.clock() + math.random(7, 18)
		self:Lightning()
	end
	for index = #self._flying, 1, -1 do
		local item = self._flying[index]
		item.t += dt / item.duration
		if item.t >= 1 then
			table.remove(self._flying, index)
			self:_burst(item)
			self._embers:Release(item.ember)
		else
			local a, c = item.from:Lerp(item.middle, item.t), (item.middle :: Vector3):Lerp(item.to, item.t)
			item.ember.part.Position = a:Lerp(c, item.t)
		end
	end
end

function EffectsController.Lightning(self: any)
	local color = self.Lighting.Color
	color.Brightness = 0.35
	TweenService:Create(color, TweenInfo.new(0.5, Enum.EasingStyle.Bounce), { Brightness = 0 }):Play()
	task.delay(math.random() * 2 + 0.6, function()
		self.Audio:Play("thunder")
		self.Camera:Shake(0.12, 0.8)
	end)
end

function EffectsController._ember(self: any): any
	local part = blank("Ember", Vector3.new(3, 3, 3), self._folder)
	part.Transparency = 0
	part.Shape = Enum.PartType.Ball
	part.Material = Enum.Material.Neon
	local a, b = Instance.new("Attachment"), Instance.new("Attachment")
	a.Position, b.Position = Vector3.new(0, 1.4, 0), Vector3.new(0, -1.4, 0)
	a.Parent, b.Parent = part, part
	local trail = Instance.new("Trail")
	trail.Attachment0, trail.Attachment1 = a, b
	trail.Lifetime = 1.4
	trail.LightEmission = 1
	trail.Transparency = NumberSequence.new(0.1, 1)
	trail.WidthScale = NumberSequence.new(1, 0)
	trail.Parent = part
	local light = Instance.new("PointLight")
	light.Range = 60
	light.Brightness = 3
	light.Parent = part
	return { part = part, trail = trail, light = light }
end

-- ظواهر سماوية خيالية: أقواس ضوء تتكسر على الدرع فوق المدينة.
function EffectsController.Sky(self: any, id: string, seed: number, power: number)
	local event: any = nil
	for _, candidate in EmergencyConfig.SkyEvents do
		if candidate.id == id then
			event = candidate
		end
	end
	if not event then
		return
	end
	local rng = Random.new(seed)
	local center = workspace.CurrentCamera.CFrame.Position
	local count = math.max(1, math.floor(event.count * power * self.Graphics.Level.skyTrails))
	for index = 1, math.min(count, 16) do
		task.delay(rng:NextNumber(0, 2.4), function()
			local ember = self._embers:Get()
			local angle = rng:NextNumber(0, math.pi * 2)
			local from = center + Vector3.new(math.cos(angle) * 900, event.height, math.sin(angle) * 900)
			local to = center
				+ Vector3.new(rng:NextNumber(-420, 420), event.height * 0.42, rng:NextNumber(-420, 420))
			ember.part.Position = from
			ember.part.Color = event.color
			ember.trail.Color = ColorSequence.new(event.color :: Color3)
			ember.trail:Clear()
			ember.light.Color = event.color
			ember.part.Parent = self._folder
			table.insert(self._flying, {
				ember = ember,
				from = from,
				middle = (from + to) / 2 + Vector3.new(0, 120, 0),
				to = to,
				t = 0,
				duration = event.duration * rng:NextNumber(0.8, 1.2),
				color = event.color,
				loud = index <= 3,
			})
		end)
	end
end

function EffectsController._burst(self: any, item: any)
	local flash = blank("Burst", Vector3.new(4, 4, 4), self._folder)
	flash.Position = item.to
	flash.Material = Enum.Material.ForceField
	flash.Shape = Enum.PartType.Ball
	flash.Color = Color3.fromRGB(130, 230, 235)
	flash.Transparency = 0.1
	TweenService:Create(
		flash,
		TweenInfo.new(1.1, Enum.EasingStyle.Quad),
		{ Size = Vector3.new(90, 90, 90), Transparency = 1 }
	):Play()
	local sparks = Instance.new("ParticleEmitter")
	sparks.Color = ColorSequence.new(item.color, Color3.fromRGB(130, 230, 235))
	sparks.Size = NumberSequence.new(3, 0)
	sparks.Lifetime = NumberRange.new(0.8, 1.8)
	sparks.Speed = NumberRange.new(40, 90)
	sparks.SpreadAngle = Vector2.new(180, 180)
	sparks.LightEmission = 1
	sparks.Rate = 0
	sparks.Parent = flash
	sparks:Emit(math.floor(40 * self.Graphics.Level.particleRate))
	Debris:AddItem(flash, 2.2)
	if item.loud then
		self.Audio:Play("sky_burst", { volume = 0.35 })
		self.Camera:Shake(0.16, 0.7)
	end
end

function EffectsController._emitters(self: any): { BasePart }
	local list = {}
	for _, core in CollectionService:GetTagged(Tags.ShieldEmitter) do
		if core:IsA("BasePart") and core:IsDescendantOf(workspace) then
			table.insert(list, core)
		end
	end
	return list
end

-- قبة الدرع فوق المكان الذي ينظر منه اللاعب.
function EffectsController.Shield(self: any, on: boolean, seconds: number?)
	self.Audio:Loop("shield", "shield_hum", on)
	if self._dome then
		local dome = self._dome
		self._dome = nil
		TweenService:Create(dome, TweenInfo.new(1.5), { Transparency = 1 }):Play()
		Debris:AddItem(dome, 1.6)
	end
	if on then
		local dome = blank("ShieldDome", Vector3.new(60, 60, 60), self._folder)
		dome.Shape = Enum.PartType.Ball
		dome.Material = Enum.Material.ForceField
		dome.Color = Color3.fromRGB(110, 226, 232)
		dome.Transparency = 0.55
		dome.CastShadow = false
		dome.Position = workspace.CurrentCamera.CFrame.Position
		TweenService
			:Create(
				dome,
				TweenInfo.new(2.4, Enum.EasingStyle.Quint),
				{ Size = Vector3.new(1800, 1100, 1800) }
			)
			:Play()
		self._dome = dome
		if seconds then
			task.delay(seconds, function()
				if self._dome == dome then
					self:Shield(false)
				end
			end)
		end
	end
end

-- نتيجة كل لغز: شعاع من أبراج الدرع للسماء.
function EffectsController.Beam(self: any, ok: boolean)
	self.Audio:Play(if ok then "puzzle_good" else "puzzle_bad")
	if not ok then
		self.Camera:Shake(0.45, 0.9)
	end
	for _, core in self:_emitters() do
		local sky = blank("BeamTop", Vector3.one, self._folder)
		sky.Position = core.Position + Vector3.new(0, 700, 0)
		local a, b = Instance.new("Attachment"), Instance.new("Attachment")
		a.Parent, b.Parent = core, sky
		local beam = Instance.new("Beam")
		beam.Attachment0, beam.Attachment1 = a, b
		beam.Color =
			ColorSequence.new(if ok then Color3.fromRGB(120, 240, 220) else Color3.fromRGB(255, 80, 60))
		beam.Width0, beam.Width1 = 7, 26
		beam.LightEmission = 1
		beam.FaceCamera = true
		beam.Transparency = NumberSequence.new(0.35, 0.9)
		beam.Parent = sky
		Debris:AddItem(sky, 1.1)
		Debris:AddItem(a, 1.1)
	end
end

function EffectsController.Intercept(self: any)
	for index = 1, 5 do
		task.delay(index * 0.5, function()
			self:Sky("violet_storm", index * 91, 0.5)
		end)
	end
end

-- الانفراج: ضوء أخضر هادئ يرتفع فوق الحي.
function EffectsController.AllClear(self: any)
	self:Shield(false)
	self.Audio:Play("all_clear")
	local color = self.Lighting.Color
	color.Brightness = 0.12
	TweenService:Create(color, TweenInfo.new(4), { Brightness = 0 }):Play()
	local center = workspace.CurrentCamera.CFrame.Position
	for index = 1, 10 do
		task.delay(index * 0.35, function()
			local angle = index / 10 * math.pi * 2
			local part = blank("Hope", Vector3.new(2, 2, 2), self._folder)
			part.Shape = Enum.PartType.Ball
			part.Material = Enum.Material.Neon
			part.Color = Color3.fromRGB(110, 236, 160)
			part.Transparency = 0.1
			part.Position = center + Vector3.new(math.cos(angle) * 160, 4, math.sin(angle) * 160)
			TweenService:Create(
				part,
				TweenInfo.new(5, Enum.EasingStyle.Sine),
				{ Position = part.Position + Vector3.new(0, 190, 0), Transparency = 1 }
			):Play()
			Debris:AddItem(part, 5.2)
		end)
	end
end

return EffectsController
