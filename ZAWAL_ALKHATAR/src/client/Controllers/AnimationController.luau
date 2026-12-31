--!strict
-- حركة الأجسام: حركات R15 الرسمية من Roblox للمشي والوقوف، وفوقها طبقات محسوبة للانحناء والقيادة والجوال والنوم والعمل.
-- إذا تعذر تحميل حركة رسمية تعمل نسخة محسوبة بدلها، فلا تتجمد الشخصية أبدًا.
local CollectionService = game:GetService("CollectionService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local AnimationConfig = require(ReplicatedStorage.Shared.Config.AnimationConfig)
local BodyRig = require(ReplicatedStorage.Shared.Config.BodyRig)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)

local AnimationController = {
	Name = "AnimationController",
	Dependencies = { "GraphicsController", "CameraController", "InteractionController", "VehicleController" },
}

local rad, sin = math.rad, math.sin
-- مفصل الورك فوق مركز HumanoidRootPart، ونصف سماكة الفخذ، ونزول الجسم للانحناء (stud).
local HIP, THIGH = 0.151, 0.3
local CROUCH_DROP = 1.42
-- أقل ارتفاع يعتبر مقعدًا؛ تحته يجلس على الأرض متربعًا.
local SEAT_HEIGHT = 0.8
-- الثوب والعباية يقصّرون الخطوة.
local ROBES = { thobe = true, child = true, home = true, abaya = true }
-- الجوال مقابل باطن الكف: الشاشة عكس الكف، والطول مع الأصابع.
local PALM =
	CFrame.fromMatrix(Vector3.new(-0.17, -0.03, -0.02), Vector3.zAxis, -Vector3.xAxis, -Vector3.yAxis)
local WHEEL_TURN = rad(210) -- لفة الطارة الكاملة، مثل VehicleController
local RIM = 0.62
local ARMS: { [string]: { shoulder: Vector3, upper: Vector3, lower: Vector3 } } = {}
do
	local at: { [string]: Vector3 } = {}
	for _, joint in BodyRig.Joints do
		at[joint.name] = joint.at
	end
	for _, side in { "Left", "Right" } do
		local shoulder, elbow, wrist = at[side .. "Shoulder"], at[side .. "Elbow"], at[side .. "Wrist"]
		ARMS[side] = {
			shoulder = shoulder - BodyRig.Bones.UpperTorso.center,
			upper = elbow - shoulder,
			lower = wrist - elbow + Vector3.new(0, -0.3, -0.05), -- إلى وسط الكف
		}
	end
end
local function rx(degrees: number): CFrame
	return CFrame.Angles(rad(degrees), 0, 0)
end

function AnimationController.Init(self: any, context: any)
	local services = context.Services
	self.Graphics, self.Camera, self.Interaction, self.Vehicle =
		services.GraphicsController,
		services.CameraController,
		services.InteractionController,
		services.VehicleController
	self._rigs = {} :: { [Instance]: any }
	self.PhoneOut = false
	self._reach = 0
end

function AnimationController.Start(self: any)
	local player = Players.LocalPlayer
	local function character(model: Model)
		-- سكربت Animate الافتراضي ينافس طبقاتنا، فنوقفه ونشغل نفس الحركات من هنا.
		task.spawn(function()
			local animate = model:WaitForChild("Animate", 4)
			if animate and animate:IsA("LocalScript") then
				animate.Enabled = false
			end
		end)
		self:_rig(model, true)
	end
	if player.Character then
		character(player.Character)
	end
	player.CharacterAdded:Connect(character)
	player.CharacterRemoving:Connect(function(model)
		self._rigs[model] = nil
	end)
	for _, model in CollectionService:GetTagged(Tags.NPC) do
		self:_rig(model, false)
	end
	CollectionService:GetInstanceAddedSignal(Tags.NPC):Connect(function(model)
		if model:IsDescendantOf(workspace) then
			self:_rig(model, false)
		end
	end)
	CollectionService:GetInstanceRemovedSignal(Tags.NPC):Connect(function(model)
		self._rigs[model] = nil
	end)
	self.Interaction.Used:Connect(function()
		self._reach = 1
	end)
	RunService.PreSimulation:Connect(function(dt)
		self:Update(dt)
	end)
end

function AnimationController._rig(self: any, model: Instance, isPlayer: boolean)
	local humanoid = model:WaitForChild("Humanoid", 5) :: Humanoid?
	local root = model:WaitForChild("HumanoidRootPart", 5) :: BasePart?
	if not humanoid or not root then
		return
	end
	local joints = {}
	for _, motor in model:GetDescendants() do
		if motor:IsA("Motor6D") then
			joints[motor.Name] = motor
		end
	end
	self._rigs[model] = {
		model = model,
		humanoid = humanoid,
		root = root,
		animator = humanoid:FindFirstChildOfClass("Animator"),
		joints = joints,
		tracks = {},
		player = isPlayer,
		last = root.Position,
		speed = 0,
		phase = 0,
		weights = {},
		scale = model:GetAttribute("BodyScale") or 1,
	}
end

function AnimationController._track(self: any, rig: any, name: string): any
	local track = rig.tracks[name]
	if track == nil then
		track = false
		if rig.animator then
			local ok, loaded = pcall(function()
				local animation = Instance.new("Animation")
				animation.AnimationId = (AnimationConfig :: any)[name]
				return rig.animator:LoadAnimation(animation)
			end)
			if ok and loaded then
				loaded.Looped = name == "idle" or name == "walk" or name == "run" or name == "sit"
				loaded.Priority = if name == "idle"
					then Enum.AnimationPriority.Idle
					elseif loaded.Looped then Enum.AnimationPriority.Movement
					else Enum.AnimationPriority.Action
				track = loaded
			end
		end
		rig.tracks[name] = track
	end
	return track
end

function AnimationController._base(self: any, rig: any, name: string, speed: number): boolean
	if rig.base ~= name then
		local old = rig.base and rig.tracks[rig.base]
		if old then
			old:Stop(0.18)
		end
		rig.base = name
		local track = self:_track(rig, name)
		if track then
			track:Play(0.18)
		end
	end
	local track = rig.tracks[name]
	if track then
		track:AdjustSpeed(speed)
		return track.Length > 0
	end
	return false
end

-- حركة لمرة واحدة (تلويح، إشارة...).
function AnimationController.Emote(self: any, model: Instance, name: string)
	local rig = self._rigs[model]
	local track = rig and self:_track(rig, name)
	if track then
		track:Play(0.2)
	end
end

-- يمزج مفصلًا مع وضع محسوب بوزن ينتقل بسلاسة.
local function blend(rig: any, joint: string, pose: CFrame, weight: number)
	local motor = rig.joints[joint]
	if motor and weight > 0.001 then
		motor.Transform = motor.Transform:Lerp(pose, weight)
	end
end

function AnimationController._weight(
	self: any,
	rig: any,
	name: string,
	on: boolean,
	dt: number,
	rate: number?
): number
	local current = rig.weights[name] or 0
	current += ((if on then 1 else 0) - current) * math.min(1, dt * (rate or 8))
	rig.weights[name] = current
	return current
end

function AnimationController.Update(self: any, dt: number)
	local eye = workspace.CurrentCamera.CFrame.Position
	self._reach = math.max(0, self._reach - dt * 2.4)
	for model, rig in self._rigs do
		if not model.Parent then
			self._rigs[model] = nil
		elseif rig.player or (rig.root.Position - eye).Magnitude < self.Graphics.Level.npcDistance then
			self:_animate(rig, dt)
		end
	end
end

function AnimationController._animate(self: any, rig: any, dt: number)
	local position = rig.root.Position
	local moved = ((position - rig.last) * Vector3.new(1, 0, 1)).Magnitude / math.max(dt, 1 / 240)
	rig.last = position
	rig.speed += (math.min(moved, 30) - rig.speed) * math.min(1, dt * 9)
	local speed = rig.speed
	local seat = rig.humanoid.SeatPart
	local state = if rig.player
		then (if seat then "Sitting" else "Idle")
		else rig.model:GetAttribute("NPCState") or "Idle"
	local sitting = state == "Sitting" or state == "Driving"
	local t = os.clock()
	local base = if sitting then "sit" elseif speed > 14 then "run" elseif speed > 0.8 then "walk" else "idle"
	local official =
		self:_base(rig, base, if base == "run" then speed / 18 elseif base == "walk" then speed / 9 else 1)
	if not official then
		self:_fallback(rig, base, speed, dt, t)
	end

	if (base == "walk" or base == "run") and ROBES[rig.model:GetAttribute("Outfit")] then
		for _, side in { "Left", "Right" } do
			blend(rig, side .. "Hip", CFrame.identity, 0.3)
			blend(rig, side .. "Knee", CFrame.identity, 0.5)
		end
	end

	local reacting = state == "Reacting"
	local crouch = if rig.player
		then math.clamp(self.Camera.Crouch.Position, 0, 1)
		else self:_weight(rig, "crouch", reacting or state == "Helping", dt)
	if crouch > 0.01 then
		blend(rig, "Root", CFrame.new(0, -CROUCH_DROP * rig.scale, 0), crouch)
		for _, side in { "Left", "Right" } do
			blend(rig, side .. "Hip", rx(75), crouch * 0.9)
			blend(rig, side .. "Knee", rx(-122), crouch * 0.9)
			blend(rig, side .. "Ankle", rx(46), crouch * 0.9)
		end
		blend(rig, "Waist", rx(-16), crouch)
	end
	if rig.player then
		self:_playerLayers(rig, seat, dt)
		return
	end
	local resting = sitting or state == "Sleeping"
	if resting then
		self:_surface(rig)
	end
	local drop = CFrame.new(0, -((rig.above or 3 * rig.scale) + (HIP - THIGH) * rig.scale), 0)
	local chair = self:_weight(rig, "chair", sitting, dt, 14)
	blend(rig, "Root", drop, chair)
	local onFloor = 3 * rig.scale - (rig.above or 0) < SEAT_HEIGHT
	local floor = self:_weight(rig, "floor", sitting and onFloor, dt, 14)
	for _, side in { "Left", "Right" } do
		local s = if side == "Left" then 1 else -1
		blend(rig, side .. "Hip", CFrame.Angles(0, 0, rad(-38 * s)) * rx(96), floor)
		blend(rig, side .. "Knee", rx(-132), floor)
		blend(rig, side .. "Shoulder", rx(24), floor)
		blend(rig, side .. "Elbow", rx(44), floor)
	end
	local cover = self:_weight(rig, "cover", reacting, dt)
	local work = self:_weight(rig, "work", state == "Working" or state == "Helping", dt)
	local talk = self:_weight(rig, "talk", state == "Talking", dt)
	local sleep = self:_weight(rig, "sleep", state == "Sleeping", dt, 20)
	for _, side in { "Left", "Right" } do
		local s = if side == "Left" then 1 else -1
		blend(rig, side .. "Shoulder", rx(150) * CFrame.Angles(0, 0, rad(-12 * s)), cover)
		blend(rig, side .. "Elbow", rx(96), cover)
		blend(rig, side .. "Shoulder", rx(48 + sin(t * 2.6 + s) * 7), work)
		blend(rig, side .. "Elbow", rx(52 + sin(t * 3.4 + s) * 12), work)
	end
	if talk > 0.01 then
		blend(rig, "RightShoulder", rx(26 + sin(t * 1.9) * 12), talk)
		blend(rig, "RightElbow", rx(64 + sin(t * 2.7) * 16), talk)
		blend(rig, "Neck", CFrame.Angles(rad(sin(t * 1.4) * 4), rad(sin(t * 0.8) * 5), 0), talk)
	end
	if sleep > 0.01 then
		-- مستلقٍ على ظهره فوق السرير، وصدره يتحرك مع النفس.
		blend(rig, "Root", drop * CFrame.new(0, 0, 0.45 * rig.scale) * rx(90), sleep)
		blend(rig, "Waist", rx(sin(t * 1.2) * 1.4), sleep)
		for _, joint in
			{
				"LeftShoulder",
				"RightShoulder",
				"LeftHip",
				"RightHip",
				"LeftKnee",
				"RightKnee",
				"LeftElbow",
				"RightElbow",
			}
		do
			blend(rig, joint, rx(2), sleep)
		end
	end
	-- يلف وجهه للاعب إذا كان قريبًا.
	local character = Players.LocalPlayer.Character
	local head = character and character:FindFirstChild("HumanoidRootPart") :: BasePart?
	if head and sleep < 0.5 and cover < 0.5 and self.Graphics.Level.npcDetail > 0 then
		local offset = rig.root.CFrame:PointToObjectSpace(head.Position)
		local close = self:_weight(rig, "look", offset.Magnitude < 14 and offset.Z < 1, dt, 4)
		blend(
			rig,
			"Neck",
			CFrame.Angles(0, math.clamp(math.atan2(-offset.X, -offset.Z), -1.1, 1.1), 0),
			close * 0.8
		)
	end
end

-- كم يرتفع مركز الجسم عن السطح اللي تحته: كنبة، كرسي، سرير، أو الأرض.
function AnimationController._surface(self: any, rig: any)
	local position = rig.root.Position
	if rig.above and (position - rig.surfaceAt).Magnitude < 0.2 then
		return
	end
	local params = RaycastParams.new()
	params.FilterType = Enum.RaycastFilterType.Exclude
	params.FilterDescendantsInstances = { rig.model }
	params.RespectCanCollide = true
	local hit = workspace:Raycast(position, Vector3.new(0, -4 * rig.scale, 0), params)
	rig.surfaceAt = position
	rig.above = if hit then position.Y - hit.Position.Y else 3 * rig.scale
end

-- اليد على طارة الدركسون: ذراع من عظمتين توصل للنقطة بالضبط، وتلف مع الطارة لفة قصيرة.
function AnimationController._grip(self: any, rig: any, hub: BasePart, side: string, weight: number)
	local torso = rig.model:FindFirstChild("UpperTorso") :: BasePart?
	local reach = ARMS[side]
	if not torso or not reach then
		return
	end
	local s = if side == "Left" then -1 else 1
	local steer: number = self.Vehicle.Steer
	local rest = hub.CFrame * CFrame.Angles(0, 0, steer * WHEEL_TURN)
	local point = (rest * CFrame.Angles(0, 0, -steer * rad(40)) * CFrame.new(s * RIM, 0.08, 0.06)).Position
	local target = torso.CFrame:PointToObjectSpace(point) - reach.shoulder * rig.scale
	local wanted = target.Magnitude / rig.scale
	local low, high = 0, 2.5
	for _ = 1, 14 do
		local middle = (low + high) / 2
		if (reach.upper + CFrame.Angles(middle, 0, 0):VectorToWorldSpace(reach.lower)).Magnitude > wanted then
			low = middle
		else
			high = middle
		end
	end
	local arm = reach.upper + CFrame.Angles(low, 0, 0):VectorToWorldSpace(reach.lower)
	local lift = CFrame.Angles(math.atan2(target.Z, target.Y) - math.atan2(arm.Z, arm.Y), 0, 0)
	local from, to = lift:VectorToWorldSpace(arm).Unit, target.Unit
	local axis = from:Cross(to)
	local aim = if axis.Magnitude > 1e-4
		then CFrame.fromAxisAngle(axis.Unit, math.acos(math.clamp(from:Dot(to), -1, 1))) * lift
		else lift
	blend(rig, side .. "Shoulder", aim, weight)
	blend(rig, side .. "Elbow", CFrame.Angles(low, 0, 0), weight)
	blend(rig, side .. "Wrist", CFrame.identity, weight)
end

function AnimationController._playerLayers(self: any, rig: any, seat: BasePart?, dt: number)
	local pitch = self.Camera.Pitch
	blend(rig, "Neck", CFrame.Angles(math.clamp(pitch, -0.9, 0.9) * 0.6, 0, 0), 0.7)
	-- نقيس مكان الجسم فوق المقعد نفسه، فيجلس عليه بالضبط مهما كان ارتفاعه.
	local seated = self:_weight(rig, "seated", seat ~= nil, dt, 14)
	if seat then
		local above = seat.CFrame:PointToObjectSpace(rig.root.Position).Y
		rig.drop = above + (HIP - THIGH) * rig.scale - seat.Size.Y / 2
	end
	if seated > 0.01 then
		blend(rig, "Root", CFrame.new(0, -(rig.drop or 0), 0), seated)
	end
	local driving = self:_weight(rig, "drive", seat ~= nil and seat:IsA("VehicleSeat"), dt, 14)
	if driving > 0.01 then
		local vehicle = seat and seat:FindFirstAncestorWhichIsA("Model")
		local wheel = vehicle and vehicle:FindFirstChild("SteeringWheel")
		local hub = wheel and wheel:FindFirstChild("Hub") :: BasePart?
		for _, side in { "Left", "Right" } do
			local s = if side == "Left" then 1 else -1
			blend(rig, side .. "Hip", CFrame.Angles(rad(82), 0, rad(-4 * s)), driving)
			blend(rig, side .. "Knee", rx(-58), driving)
			if hub then
				self:_grip(rig, hub, side, driving)
			else
				blend(rig, side .. "Shoulder", rx(58), driving)
				blend(rig, side .. "Elbow", rx(26), driving)
			end
		end
	end
	local phone = self:_weight(rig, "phone", self.PhoneOut, dt, 9)
	if phone > 0.01 then
		blend(rig, "RightShoulder", CFrame.Angles(rad(46), rad(14), 0), phone)
		blend(rig, "RightElbow", rx(82) * CFrame.Angles(0, rad(-35), 0), phone)
		blend(rig, "RightWrist", CFrame.Angles(0, rad(-50), 0), phone)
	end
	self:_handset(rig, phone > 0.4)
	if self._reach > 0 and driving < 0.2 then
		local lift = sin(self._reach * math.pi)
		blend(rig, "RightShoulder", rx(82), lift)
		blend(rig, "RightElbow", rx(10), lift)
	end
end

function AnimationController._handset(self: any, rig: any, shown: boolean)
	if shown and not rig.handset then
		local hand = rig.model:FindFirstChild("RightHand") :: BasePart?
		if not hand then
			return
		end
		local part = Instance.new("Part")
		part.Name = "Handset"
		part.Size = Vector3.new(0.28, 0.035, 0.58)
		part.Color = Color3.fromRGB(22, 24, 28)
		part.Material = Enum.Material.Glass
		part.CanCollide, part.CanQuery, part.CanTouch, part.Massless = false, false, false, true
		local weld = Instance.new("Weld")
		weld.Part0, weld.Part1 = hand, part
		weld.C0 = PALM
		weld.Parent = part
		local light = Instance.new("PointLight")
		light.Range, light.Brightness, light.Color = 4, 0.7, Color3.fromRGB(180, 210, 255)
		light.Parent = part
		part.Parent = rig.model
		rig.handset = part
	elseif not shown and rig.handset then
		rig.handset:Destroy()
		rig.handset = nil
	end
end

-- نسخة محسوبة للمشي والوقوف والجلوس.
function AnimationController._fallback(
	self: any,
	rig: any,
	base: string,
	speed: number,
	dt: number,
	t: number
)
	rig.phase += dt * (2.6 + speed * 0.52)
	local swing = if base == "walk" then 28 elseif base == "run" then 46 else 0
	for _, side in { "Left", "Right" } do
		local s = if side == "Left" then 1 else -1
		local wave = sin(rig.phase) * s
		local hip, knee, shoulder, elbow =
			wave * swing,
			-math.max(0, -sin(rig.phase - 0.9) * s) * swing * 1.5,
			-wave * swing * 0.8,
			if base == "run" then 70 else 10
		if base == "sit" then
			hip, knee, shoulder, elbow = 88, -88, 30, 24
		elseif base == "idle" then
			hip, knee, shoulder, elbow = 0, 0, sin(t * 1.3) * 2, 6
		end
		blend(rig, side .. "Hip", rx(hip), 1)
		blend(rig, side .. "Knee", rx(knee), 1)
		blend(rig, side .. "Ankle", rx(if base == "sit" then 0 else -(hip + knee) * 0.4), 1)
		blend(rig, side .. "Shoulder", rx(shoulder), 1)
		blend(rig, side .. "Elbow", rx(elbow), 1)
		blend(rig, side .. "Wrist", CFrame.identity, 1)
	end
	blend(rig, "Root", CFrame.identity, 1)
	blend(rig, "Waist", rx(if base == "run" then -8 else sin(t * 1.3) * 1.2), 1)
	blend(rig, "Neck", CFrame.identity, 1)
end

return AnimationController
