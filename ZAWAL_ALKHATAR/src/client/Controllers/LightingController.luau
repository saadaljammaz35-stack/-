--!strict
-- الإضاءة: دورة اليوم بسبع فترات، الطقس، أنوار الشوارع والبيوت، وانقطاع الكهرباء. كل شي بالتدريج.
local CollectionService = game:GetService("CollectionService")
local Lighting = game:GetService("Lighting")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local LightingBlend = require(ReplicatedStorage.Shared.Utilities.LightingBlend)
local LightingConfig = require(ReplicatedStorage.Shared.Config.LightingConfig)
local SpatialGrid = require(ReplicatedStorage.Shared.Utilities.SpatialGrid)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)
local WeatherConfig = require(ReplicatedStorage.Shared.Config.WeatherConfig)

local LightingController = { Name = "LightingController", Dependencies = { "GraphicsController" } }

local LAMP_ON, LAMP_OFF = Color3.fromRGB(255, 226, 170), Color3.fromRGB(150, 146, 136)
local WINDOW_ON = Color3.fromRGB(255, 214, 146)

local function make(class: string, parent: Instance): any
	local existing = parent:FindFirstChildOfClass(class :: any)
	if existing then
		return existing
	end
	local object: any = Instance.new(class :: any)
	object.Parent = parent
	return object
end

function LightingController.Init(self: any, context: any)
	self.Graphics = context.Services.GraphicsController
	self.Atmosphere = make("Atmosphere", Lighting)
	self.Bloom = make("BloomEffect", Lighting)
	self.Color = make("ColorCorrectionEffect", Lighting)
	self.SunRays = make("SunRaysEffect", Lighting)
	self.Depth = make("DepthOfFieldEffect", Lighting)
	self.Sky = make("Sky", Lighting)
	self.Sky.StarCount = 1800
	self.Sky.SunAngularSize = 14
	self.Sky.MoonAngularSize = 10
	self.Clouds = make("Clouds", workspace.Terrain)
	self.Weather = { cloudCover = 0.18, cloudDensity = 0.35, haze = 0, dust = 0, rain = 0, wind = 4 }
	self.Clock = workspace:GetAttribute("Clock") or 6
	self.Power = 1
	self.Danger = 0 -- صبغة حمراء خفيفة وقت الطوارئ
	self._lamps = SpatialGrid.new(160)
	self._windows = SpatialGrid.new(96)
	self._lit = {} :: { [any]: boolean }
	self._litWindows = {} :: { [any]: any }
end

function LightingController.Start(self: any)
	self.Depth.Enabled = false
	self:_track(Tags.StreetLight, self._lamps, self._lit)
	self:_track(Tags.NightWindow, self._windows, self._litWindows)
	for _, lamp in CollectionService:GetTagged(Tags.HomeLight) do
		self:_homeLight(lamp)
	end
	CollectionService:GetInstanceAddedSignal(Tags.HomeLight):Connect(function(lamp)
		self:_homeLight(lamp)
	end)
	workspace:GetAttributeChangedSignal("Power"):Connect(function()
		for _, lamp in CollectionService:GetTagged(Tags.HomeLight) do
			self:_applyHome(lamp)
		end
	end)
	self.Graphics.Changed:Connect(function()
		self:_quality()
	end)
	self:_quality()
	local since = 0
	RunService.Heartbeat:Connect(function(dt)
		since += dt
		if since > 0.1 then
			self:Update(since)
			since = 0
		end
	end)
	task.spawn(function()
		while true do
			task.wait(0.6)
			self:_lights()
		end
	end)
end

function LightingController._track(self: any, tag: string, grid: any, lit: any)
	local function add(instance: Instance)
		if instance:IsA("BasePart") and instance:IsDescendantOf(workspace) then
			grid:Insert(instance, instance.Position)
		end
	end
	for _, instance in CollectionService:GetTagged(tag) do
		add(instance)
	end
	CollectionService:GetInstanceAddedSignal(tag):Connect(add)
	CollectionService:GetInstanceRemovedSignal(tag):Connect(function(instance)
		grid:Remove(instance)
		lit[instance] = nil
	end)
end

function LightingController._quality(self: any)
	local level = self.Graphics.Level
	self.Bloom.Enabled = level.bloom
	self.SunRays.Enabled = level.sunRays
	self.Color.Enabled = level.colorGrading
	Lighting.EnvironmentSpecularScale = if level.reflections then 0.6 else 0.1
end

function LightingController.Update(self: any, dt: number)
	local clock: number = (workspace:GetAttribute("Clock") or 6) :: any
	-- الخادم يحدث الساعة كل فترة؛ نقترب منها بسلاسة، والقفزات الكبيرة فورية (نوم أو مشهد).
	local gap = (clock - self.Clock + 12) % 24 - 12
	self.Clock = if math.abs(gap) > 0.6 then clock else (self.Clock + gap * math.min(1, dt * 1.6)) % 24
	local kind = (WeatherConfig.Kinds :: any)[workspace:GetAttribute("Weather") or "clear"]
		or WeatherConfig.Kinds.clear
	local step = math.min(1, dt / WeatherConfig.TransitionSeconds * 3)
	for name, value in self.Weather do
		self.Weather[name] = value + (kind[name] - value) * step
	end
	local power: number = (workspace:GetAttribute("Power") or 1) :: any
	self.Power += (power - self.Power) * math.min(1, dt * 1.5)
	local danger = if workspace:GetAttribute("EmergencyState") == "CRITICAL"
		then 1
		elseif workspace:GetAttribute("EmergencyState") == "EMERGENCY" or workspace:GetAttribute(
			"EmergencyState"
		) == "BLACKOUT" then 0.6
		else 0
	self.Danger += (danger - self.Danger) * math.min(1, dt * 0.6)

	local key = LightingBlend.at(LightingConfig.Keys :: any, self.Clock)
	local w = self.Weather
	local overcast = math.clamp((w.cloudCover - 0.3) * 0.7, 0, 0.5) + w.dust * 0.25
	local sand = Color3.fromRGB(206, 160, 104)
	Lighting.ClockTime = self.Clock
	Lighting.Brightness = key.brightness * (1 - overcast)
	Lighting.ExposureCompensation = key.exposure - self.Danger * 0.08
	Lighting.Ambient = key.ambient
	Lighting.OutdoorAmbient = (key.outdoor :: Color3):Lerp(sand, w.dust * 0.35)
	Lighting.ColorShift_Top = key.shiftTop
	Lighting.ShadowSoftness = key.shadowSoftness + overcast * 0.6
	local tint: Color3 = (key.tint :: Color3):Lerp(Color3.fromRGB(255, 214, 160), w.dust * 0.6)
	self.Color.TintColor = tint:Lerp(Color3.fromRGB(255, 196, 184), self.Danger * 0.5)
	self.Color.Contrast = key.contrast + self.Danger * 0.06
	self.Color.Saturation = key.saturation - w.rain * 0.15 - w.dust * 0.1 - (1 - self.Power) * 0.12
	self.Atmosphere.Density = math.clamp(key.atmosphereDensity + w.haze * 0.12 + w.dust * 0.34, 0, 0.82)
	self.Atmosphere.Haze = key.atmosphereHaze + w.haze * 1.5 + w.dust * 5
	self.Atmosphere.Glare = key.atmosphereGlare * (1 - overcast)
	self.Atmosphere.Color = (key.atmosphereColor :: Color3):Lerp(sand, w.dust * 0.8)
	self.Atmosphere.Decay = (key.atmosphereDecay :: Color3):Lerp(Color3.fromRGB(150, 104, 62), w.dust * 0.7)
	self.Clouds.Cover = w.cloudCover
	self.Clouds.Density = w.cloudDensity
	self.Clouds.Color = (key.cloudColor :: Color3):Lerp(Color3.fromRGB(90, 92, 98), w.rain * 0.7)
	self.Bloom.Intensity = key.bloom
	self.Bloom.Threshold = 1.6
	self.Bloom.Size = 22
	self.SunRays.Intensity = key.sunRays * (1 - overcast)
	workspace.GlobalWind = Vector3.new(w.wind, 0, w.wind * 0.4)
end

function LightingController.LampsOn(self: any): boolean
	return (
		self.Clock > LightingConfig.LampsOnAfter
		or self.Clock < LightingConfig.LampsOffBefore
		or self.Weather.dust > 0.6
	) and self.Power > 0.15
end

-- أقرب الأنوار فقط تأخذ ضوءًا حقيقيًا، والباقي يضيء لونه.
function LightingController._lights(self: any)
	local center = workspace.CurrentCamera.CFrame.Position
	local on = self:LampsOn()
	local level = self.Graphics.Level
	local near = self._lamps:Query(center, 520)
	table.sort(near, function(a: any, b: any)
		return (a.Position - center).Magnitude < (b.Position - center).Magnitude
	end)
	for index, lamp in near do
		local light = lamp:FindFirstChildWhichIsA("Light")
		local lit = on and (self.Power > 0.9 or (index * 7) % 10 < self.Power * 10)
		lamp.Material = if lit then Enum.Material.Neon else Enum.Material.SmoothPlastic
		lamp.Color = if lit then LAMP_ON else LAMP_OFF
		if light then
			light.Enabled = lit and index <= level.maxStreetLights
			light.Shadows = level.lampShadows and index <= 4
		end
		self._lit[lamp] = lit
	end
	local night = (
		self.Clock > LightingConfig.WindowsOnAfter or self.Clock < LightingConfig.WindowsOffBefore + 4
	) and self.Power > 0.3
	local late = self.Clock > LightingConfig.WindowsOffBefore and self.Clock < 5
	for _, window in self._windows:Query(center, 620) do
		local original = window:GetAttribute("DayColor")
		if not original then
			window:SetAttribute("DayColor", window.Color)
			window:SetAttribute("DayMaterial", window.Material.Name)
			window:SetAttribute("Roll", math.random())
			original = window.Color
		end
		local roll: number = window:GetAttribute("Roll")
		local emissive = window:GetAttribute("Emissive") == true
		local lit = night and (emissive or roll < (if late then 0.12 else 0.62))
		if self._litWindows[window] ~= lit then
			self._litWindows[window] = lit
			window.Material = if lit
				then Enum.Material.Neon
				else (Enum.Material :: any)[window:GetAttribute("DayMaterial")]
			window.Color = if lit and not emissive then WINDOW_ON:Lerp(original :: Color3, 0.25) else original
			local light = window:FindFirstChildWhichIsA("Light")
			if light then
				light.Enabled = lit
			end
		end
	end
end

function LightingController._homeLight(self: any, lamp: Instance)
	self:_applyHome(lamp)
	lamp:GetAttributeChangedSignal("On"):Connect(function()
		self:_applyHome(lamp)
	end)
end

function LightingController._applyHome(self: any, lamp: any)
	local power: number = (workspace:GetAttribute("Power") or 1) :: any
	local on = lamp:GetAttribute("On") ~= false and power > 0.4
	lamp.Material = if on then Enum.Material.Neon else Enum.Material.SmoothPlastic
	local light = lamp:FindFirstChildWhichIsA("Light")
	if light then
		light.Enabled = on
	end
end

return LightingController
