--!strict
-- حركة العالم المحلية: الأبواب والكراج والأدراج، التلفزيون، الإشارات، الأعلام، الشاشات، وأثر الضرر.
local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local Builder = require(ReplicatedStorage.WorldGen.Builder)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)

local WorldController =
	{ Name = "WorldController", Dependencies = { "AudioController", "GraphicsController" } }

function WorldController.Init(self: any, context: any)
	self.Audio, self.Graphics = context.Services.AudioController, context.Services.GraphicsController
	self._movers = {} :: { [Instance]: any }
	self._active = {} :: { [any]: boolean }
	self._damage = {} :: { [Instance]: Model }
end

local function each(tag: string, added: (Instance) -> (), removed: ((Instance) -> ())?)
	for _, instance in CollectionService:GetTagged(tag) do
		if instance:IsDescendantOf(workspace) then
			added(instance)
		end
	end
	CollectionService:GetInstanceAddedSignal(tag):Connect(function(instance)
		if instance:IsDescendantOf(workspace) then
			added(instance)
		end
	end)
	if removed then
		CollectionService:GetInstanceRemovedSignal(tag):Connect(removed)
	end
end

function WorldController.Start(self: any)
	each(Tags.Mover, function(instance)
		self:_mover(instance)
	end, function(instance)
		self._movers[instance] = nil
	end)
	each("TVScreen", function(screen)
		self:_tv(screen :: BasePart)
	end)
	each(Tags.AlertScreen, function(screen)
		self:_screen(screen :: BasePart)
	end)
	each(Tags.Damageable, function(building)
		self:_damageable(building)
	end, function(building)
		if self._damage[building] then
			self._damage[building]:Destroy()
			self._damage[building] = nil
		end
	end)
	each(Tags.TrafficSignal, function(signal)
		self:_signal(signal)
	end)
	each(Tags.PowerBox, function(box)
		self:_powerBox(box :: BasePart)
	end)
	workspace:GetAttributeChangedSignal("SignalPhases"):Connect(function()
		for _, signal in CollectionService:GetTagged(Tags.TrafficSignal) do
			self:_signal(signal)
		end
	end)
	RunService.RenderStepped:Connect(function(dt)
		for mover in self._active do
			self:_step(mover, dt)
		end
	end)
	task.spawn(function()
		while true do
			task.wait(0.05)
			self:_ambient()
		end
	end)
end

-- كل عنصر متحرك يحفظ وضعه المغلق ثم يتحرك حوله.
function WorldController._mover(self: any, instance: Instance)
	if self._movers[instance] then
		return
	end
	local pivot = if instance:IsA("Model") then instance:GetPivot() else (instance :: BasePart).CFrame
	local open = instance:GetAttribute("State") == "Open"
	local mover = {
		instance = instance,
		closed = pivot,
		t = if open then 1 else 0,
		target = if open then 1 else 0,
		kind = instance:GetAttribute("Mover"),
		duration = instance:GetAttribute("Duration") or 0.7,
	}
	self._movers[instance] = mover
	if open then
		self:_pose(mover)
	end
	instance:GetAttributeChangedSignal("State"):Connect(function()
		mover.target = if instance:GetAttribute("State") == "Open" then 1 else 0
		self._active[mover] = true
		local sound: any = instance:GetAttribute("Sound")
		if sound and (workspace.CurrentCamera.CFrame.Position - mover.closed.Position).Magnitude < 90 then
			self.Audio:Play(sound, { at = if instance:IsA("Model") then instance.PrimaryPart else instance })
		end
	end)
end

function WorldController._pose(self: any, mover: any)
	local t = mover.t
	local eased = t * t * (3 - 2 * t)
	local instance = mover.instance
	local angle: number = (instance:GetAttribute("Angle") or 0) :: any
	local frame: CFrame
	if mover.kind == "Hinge" then
		frame = mover.closed * CFrame.Angles(0, math.rad(angle) * eased, 0)
	elseif mover.kind == "Lift" then
		frame = mover.closed * CFrame.Angles(math.rad(angle) * eased, 0, 0)
	else
		local offset: Vector3 = (instance:GetAttribute("Offset") or Vector3.zero) :: any
		frame = mover.closed * CFrame.new(offset * eased)
	end
	if instance:IsA("Model") then
		instance:PivotTo(frame)
	else
		instance.CFrame = frame
	end
end

function WorldController._step(self: any, mover: any, dt: number)
	if not mover.instance.Parent then
		self._active[mover] = nil
		return
	end
	local step = dt / mover.duration
	mover.t = if mover.target > mover.t then math.min(1, mover.t + step) else math.max(0, mover.t - step)
	self:_pose(mover)
	if mover.t == mover.target then
		self._active[mover] = nil
	end
end

function WorldController._tv(self: any, screen: BasePart)
	local gui = Instance.new("SurfaceGui")
	gui.Name = "Broadcast"
	gui.Face = Enum.NormalId.Front
	gui.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud
	gui.PixelsPerStud = 60
	gui.LightInfluence = 0
	gui.Enabled = false
	local label = Instance.new("TextLabel")
	label.Size = UDim2.fromScale(1, 1)
	label.BackgroundColor3 = Color3.fromRGB(16, 44, 78)
	label.TextColor3 = Color3.new(1, 1, 1)
	label.TextScaled = true
	label.TextWrapped = true
	label.TextDirection = Enum.TextDirection.RightToLeft
	label.Parent = gui
	gui.Parent = screen
	local function refresh()
		local on = screen:GetAttribute("On") == true and ((workspace:GetAttribute("Power") or 1) :: any) > 0.4
		gui.Enabled = on
		local light = screen:FindFirstChildWhichIsA("Light")
		if light then
			light.Enabled = on
		end
		local state = workspace:GetAttribute("EmergencyState")
		label.Text = if state == "ALL_CLEAR"
			then "عاجل: زوال الخطر عن المدينة"
			elseif
				state ~= "NORMAL"
			then "عاجل: الزموا منازلكم وابتعدوا عن النوافذ"
			elseif
				workspace:GetAttribute("Weather") == "dust"
			then "الأرصاد: عوالق ترابية وانعدام في الرؤية"
			else "قناة الديرة: برنامج سوالف العصر"
		label.BackgroundColor3 = if state == "ALL_CLEAR"
			then Color3.fromRGB(20, 100, 62)
			elseif state ~= "NORMAL" then Color3.fromRGB(130, 24, 20)
			else Color3.fromRGB(16, 44, 78)
	end
	screen:GetAttributeChangedSignal("On"):Connect(refresh)
	for _, name in { "EmergencyState", "Weather", "Power" } do
		workspace:GetAttributeChangedSignal(name):Connect(refresh)
	end
	refresh()
end

function WorldController._screen(self: any, screen: BasePart)
	local gui = screen:FindFirstChildWhichIsA("SurfaceGui")
	local label: any = gui and gui:FindFirstChildWhichIsA("TextLabel")
	if not label then
		label = Builder.Sign(nil, screen, "", Enum.NormalId.Front, Color3.fromRGB(90, 200, 120), true)
	end
	local function refresh()
		label.Text = screen:GetAttribute("Text") or "الوضع طبيعي"
		label.TextColor3 = screen:GetAttribute("TextColor") or Color3.fromRGB(90, 200, 120)
	end
	screen:GetAttributeChangedSignal("Text"):Connect(refresh)
	refresh()
end

local LIGHTS = { Color3.fromRGB(255, 50, 40), Color3.fromRGB(255, 190, 40), Color3.fromRGB(60, 255, 130) }

function WorldController._signal(self: any, signal: Instance)
	local phases: any = workspace:GetAttribute("SignalPhases") or ""
	local index: number, phase: number =
		(signal:GetAttribute("Signal") or 0) :: any, (signal:GetAttribute("Phase") or 1) :: any
	local current = tonumber(string.sub(phases, index, index)) or 1
	local active = if current == phase then 3 elseif current == phase + 1 then 2 else 1
	if signal:GetAttribute("Shown") == active then
		return
	end
	signal:SetAttribute("Shown", active)
	for _, lamp in signal:GetChildren() do
		local slot = lamp:GetAttribute("Slot")
		if slot and lamp:IsA("BasePart") then
			lamp.Color = if slot == active then LIGHTS[slot :: number] else Color3.fromRGB(40, 40, 40)
			lamp.Material = if slot == active then Enum.Material.Neon else Enum.Material.SmoothPlastic
		end
	end
end

function WorldController._powerBox(self: any, box: BasePart)
	local sparks = Instance.new("ParticleEmitter")
	sparks.Color = ColorSequence.new(Color3.fromRGB(255, 220, 140))
	sparks.Size = NumberSequence.new(0.16, 0)
	sparks.Speed = NumberRange.new(6, 14)
	sparks.SpreadAngle = Vector2.new(60, 60)
	sparks.Lifetime = NumberRange.new(0.2, 0.6)
	sparks.Acceleration = Vector3.new(0, -40, 0)
	sparks.LightEmission = 1
	sparks.Rate = 14
	sparks.Enabled = box:GetAttribute("Broken") == true
	sparks.Parent = box
	box:GetAttributeChangedSignal("Broken"):Connect(function()
		sparks.Enabled = box:GetAttribute("Broken") == true
	end)
end

-- أثر الضرر: تشققات وركام ودخان خفيف قدام المبنى، بدون تغيير المبنى نفسه.
function WorldController._damageable(self: any, building: Instance)
	local function refresh()
		local damaged = building:GetAttribute("Damaged") == true
		local existing = self._damage[building]
		if damaged and not existing and building:IsA("Model") then
			self._damage[building] = self:_rubble(building)
		elseif not damaged and existing then
			existing:Destroy()
			self._damage[building] = nil
		end
	end
	building:GetAttributeChangedSignal("Damaged"):Connect(refresh)
	refresh()
end

function WorldController._rubble(self: any, building: Model): Model
	local frame, size = building:GetBoundingBox()
	local pivot = building:GetPivot()
	local model = Instance.new("Model")
	model.Name = "Damage"
	local b = Builder.new(model, CFrame.new(pivot.Position) * pivot.Rotation, Builder.context())
	local rng = Random.new(math.floor(math.abs(frame.X) * 10))
	local depth = math.min(size.X, size.Z) / 2
	for index = 1, 16 do
		local s = rng:NextNumber(0.6, 2.6)
		b:Part(
			"Rubble",
			Vector3.new(s, s * 0.6, s * 0.9),
			CFrame.new(rng:NextNumber(-14, 14), s * 0.25, -depth * 0.55 - rng:NextNumber(0, 8))
				* CFrame.Angles(rng:NextNumber(0, 3), rng:NextNumber(0, 3), index),
			Color3.fromRGB(170, 160, 144),
			Enum.Material.Concrete,
			{ collide = false }
		)
	end
	for _ = 1, 9 do
		b:Part(
			"Crack",
			Vector3.new(0.18, rng:NextNumber(3, 8), 0.12),
			CFrame.new(rng:NextNumber(-10, 10), rng:NextNumber(5, 16), -depth * 0.62)
				* CFrame.Angles(0, 0, rng:NextNumber(-0.9, 0.9)),
			Color3.fromRGB(34, 30, 28),
			Enum.Material.Slate,
			{ collide = false, shadow = false }
		)
	end
	local tape = b:Part(
		"Tape",
		Vector3.new(30, 0.5, 0.06),
		CFrame.new(0, 3.2, -depth * 0.55 - 10),
		Color3.fromRGB(236, 190, 40),
		Enum.Material.Fabric,
		{ collide = false, shadow = false }
	)
	local smoke = Instance.new("ParticleEmitter")
	smoke.Color = ColorSequence.new(Color3.fromRGB(90, 88, 86))
	smoke.Size = NumberSequence.new(3, 12)
	smoke.Transparency = NumberSequence.new(0.72, 1)
	smoke.Lifetime = NumberRange.new(4, 7)
	smoke.Speed = NumberRange.new(3, 6)
	smoke.Rate = 5 * self.Graphics.Level.particleRate
	smoke.EmissionDirection = Enum.NormalId.Top
	smoke.Parent = tape
	model.Parent = workspace
	return model
end

-- أعلام وأضواء إنذار: خفيفة، وللقريب فقط.
function WorldController._ambient(self: any)
	local center = workspace.CurrentCamera.CFrame.Position
	local now = os.clock()
	local wind = workspace.GlobalWind.Magnitude
	for _, flag in CollectionService:GetTagged(Tags.Flag) do
		if
			flag:IsA("BasePart")
			and flag:IsDescendantOf(workspace)
			and (flag.Position - center).Magnitude < 420
		then
			local home: any = flag:GetAttribute("Home")
			if not home then
				home = flag.CFrame
				flag:SetAttribute("Home", home)
			end
			local sway = math.sin(now * (2 + wind * 0.12)) * math.rad(6 + wind * 0.4)
			flag.CFrame = home
				* CFrame.new(-flag.Size.X / 2, 0, 0)
				* CFrame.Angles(0, sway, math.rad(-3))
				* CFrame.new(flag.Size.X / 2, 0, 0)
		end
	end
	local state = workspace:GetAttribute("EmergencyState")
	local alarm = state == "EMERGENCY" or state == "BLACKOUT" or state == "CRITICAL"
	local flash = alarm and math.floor(now * 2.4) % 2 == 0
	if flash ~= self._flash then
		self._flash = flash
		for _, beacon in CollectionService:GetTagged(Tags.AlertBeacon) do
			if beacon:IsA("BasePart") then
				beacon.Material = if flash then Enum.Material.Neon else Enum.Material.SmoothPlastic
				beacon.Color = if flash then Color3.fromRGB(255, 50, 34) else Color3.fromRGB(90, 20, 16)
			end
		end
	end
end

return WorldController
