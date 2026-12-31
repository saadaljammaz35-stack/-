--!strict
-- الكاميرا: منظور أول بجسم ظاهر، كاميرا سيارة داخلية وخارجية، ومنع اختراق الجدران.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local UserInputService = game:GetService("UserInputService")
local BodyRig = require(ReplicatedStorage.Shared.Config.BodyRig)

local Net = require(ReplicatedStorage.Shared.Network.Net)
local Spring = require(ReplicatedStorage.Shared.Utilities.Spring)

local CameraController =
	{ Name = "CameraController", Dependencies = { "StateController", "InputController", "UIController" } }

local EYE_HEIGHT = BodyRig.EyeHeight - BodyRig.RootHeight -- فوق مركز HumanoidRootPart
local PITCH_LIMIT = math.rad(80)

function CameraController.Init(self: any, context: any)
	local services = context.Services
	self.State, self.Input, self.UI =
		services.StateController, services.InputController, services.UIController
	self.Yaw, self.Pitch = 0, 0
	self.Override = nil :: ((number) -> (CFrame, number))? -- المشاهد السينمائية تتحكم من هنا
	self.Speaker = nil :: Model?
	self.VehicleView = "inside"
	self.Crouch = Spring.new(0, 3.2, 1)
	self.Fov = Spring.new(70, 2.4, 1)
	self.Bob = Spring.new(Vector3.zero, 6, 0.8)
	self.Sway = Spring.new(Vector2.zero, 5, 0.65)
	self.Kick = Spring.new(0, 5, 0.45)
	self.Speed = 0
	self.Sprinting = false
	self._shake = 0
	self._shakeDecay = 1
	self._phase = 0
	self._vehicleYaw, self._vehiclePitch = 0, 0
	self._params = RaycastParams.new()
	self._params.FilterType = Enum.RaycastFilterType.Exclude
end

function CameraController.Start(self: any)
	local camera = workspace.CurrentCamera
	camera.CameraType = Enum.CameraType.Scriptable
	Net.Event("StoryEvent").OnClientEvent:Connect(function(data)
		if data.kind == "face" then
			self:Face(data.look)
		elseif data.kind == "wake" then
			self:Wake()
		end
	end)
	Net.Event("CameraShake").OnClientEvent:Connect(function(data)
		self:Shake(data.power, data.seconds)
	end)
	self.UI.MenusChanged:Connect(function()
		self:_mouse()
	end)
	self.Input.Pressed:Connect(function(action)
		if action == "VehicleCamera" then
			self.VehicleView = if self.VehicleView == "inside" then "outside" else "inside"
		end
	end)
	RunService:BindToRenderStep("ZawalCamera", Enum.RenderPriority.Camera.Value + 1, function(dt)
		self:Update(dt)
	end)
end

function CameraController.Face(self: any, look: Vector3)
	self.Yaw = math.atan2(-look.X, -look.Z)
	self.Pitch = 0
	-- الجسم يلتفت فورًا، لأن مشهدًا سينمائيًا ممكن يبدأ قبل الإطار القادم.
	local _, humanoid, root = self:_character()
	if root and humanoid and not humanoid.SeatPart then
		root.CFrame = CFrame.new(root.Position) * CFrame.Angles(0, self.Yaw, 0)
	end
end

function CameraController.Shake(self: any, power: number, seconds: number)
	self._shake = math.max(self._shake, power)
	self._shakeDecay = power / math.max(seconds, 0.1)
end

-- فتح العيون بعد النوم: من منظور السرير إلى الوقوف.
function CameraController.Wake(self: any)
	self._wake = 1
end

function CameraController._mouse(self: any)
	local locked = self.UI.Playing and not self.UI:AnyMenu() and self.Override == nil
	UserInputService.MouseBehavior = if locked
		then Enum.MouseBehavior.LockCenter
		else Enum.MouseBehavior.Default
	UserInputService.MouseIconEnabled = self.UI:AnyMenu()
end

function CameraController._character(self: any): (Model?, Humanoid?, BasePart?)
	local character = Players.LocalPlayer.Character
	if not character then
		return nil, nil, nil
	end
	return character,
		character:FindFirstChildOfClass("Humanoid"),
		character:FindFirstChild("HumanoidRootPart") :: BasePart?
end

-- نخفي الرأس فقط، والجسم والقدم واليد تبقى ظاهرة للاعب.
function CameraController._visibility(self: any, character: Model, firstPerson: boolean)
	if
		self._visible == firstPerson
		and self._visibleFor == character
		and os.clock() < (self._visibleUntil or 0)
	then
		return
	end
	self._visible, self._visibleFor, self._visibleUntil = firstPerson, character, os.clock() + 0.5
	for _, part in character:GetDescendants() do
		if part:IsA("BasePart") then
			local limb = part:GetAttribute("Limb") or part.Name
			part.LocalTransparencyModifier = if firstPerson and limb == "Head" then 1 else 0
		end
	end
end

function CameraController._clip(self: any, from: Vector3, to: Vector3, ignore: { Instance }): Vector3
	self._params.FilterDescendantsInstances = ignore
	local direction = to - from
	if direction.Magnitude < 0.01 then
		return to
	end
	local hit = workspace:Raycast(from, direction + direction.Unit * 0.4, self._params)
	return if hit then hit.Position - direction.Unit * 0.4 else to
end

function CameraController.Update(self: any, dt: number)
	local camera = workspace.CurrentCamera
	self:_mouse()
	if camera.CameraType ~= Enum.CameraType.Scriptable then
		camera.CameraType = Enum.CameraType.Scriptable
	end
	self._shake = math.max(0, self._shake - self._shakeDecay * dt)
	local settings = if self.State.Profile
		then self.State.Profile.settings
		else { sensitivity = 1, invertY = false, headBob = true, motion = true }
	local look = self.Input:TakeLook(dt) * settings.sensitivity
	if settings.invertY then
		look = Vector2.new(look.X, -look.Y)
	end
	local character, humanoid, root = self:_character()
	local override: any = self.Override
	if override then
		local frame, fov = override(dt)
		camera.CFrame = frame * self:_shakeFrame()
		camera.FieldOfView = fov
		if character then
			self:_visibility(character, false)
		end
		return
	end
	if not character or not humanoid or not root then
		return
	end
	if self.UI:AnyMenu() then
		look = Vector2.zero
	end
	-- أثناء الحوار يلتفت النظر لمن يتكلم بهدوء.
	local speaker: any = self.Speaker
	if speaker and speaker.Parent then
		local head = speaker:FindFirstChild("Head") or speaker.PrimaryPart
		local offset = head.Position - camera.CFrame.Position
		local flat = math.sqrt(offset.X * offset.X + offset.Z * offset.Z)
		if flat > 0.5 then
			local step = math.min(1, dt * 4)
			self.Yaw += ((math.atan2(-offset.X, -offset.Z) - self.Yaw + math.pi) % (2 * math.pi) - math.pi) * step
			self.Pitch += (math.atan2(offset.Y, flat) - self.Pitch) * step
		end
	end
	local seat = humanoid.SeatPart
	local vehicle = seat and seat:FindFirstAncestorWhichIsA("Model")
	if seat and vehicle and vehicle:HasTag("PlayerVehicle") then
		self:_vehicle(camera, character, seat, vehicle, look, dt)
		return
	end
	self._vehicleYaw, self._vehiclePitch = 0, 0
	self:_foot(camera, character, humanoid, root, look, settings, dt)
end

function CameraController._shakeFrame(self: any): CFrame
	if self._shake <= 0 then
		return CFrame.identity
	end
	local t, p = os.clock() * 24, self._shake
	return CFrame.new(math.noise(t, 1) * p * 0.6, math.noise(t, 2) * p * 0.6, 0)
		* CFrame.Angles(math.noise(t, 3) * p * 0.05, math.noise(t, 4) * p * 0.05, math.noise(t, 5) * p * 0.04)
end

function CameraController._foot(
	self: any,
	camera: Camera,
	character: Model,
	humanoid: Humanoid,
	root: BasePart,
	look: Vector2,
	settings: any,
	dt: number
)
	self.Yaw -= look.X
	self.Pitch = math.clamp(self.Pitch - look.Y, -PITCH_LIMIT, PITCH_LIMIT)
	local velocity = root.AssemblyLinearVelocity * Vector3.new(1, 0, 1)
	local speed = velocity.Magnitude
	self.Speed = speed
	local seated = humanoid.SeatPart ~= nil
	-- الجسم يلف مع النظر عند الوقوف والمشي.
	if not seated and not root.Anchored and humanoid.Health > 0 then
		humanoid.AutoRotate = false
		root.CFrame = CFrame.new(root.Position) * CFrame.Angles(0, self.Yaw, 0)
	end
	-- اهتزاز الخطوة + نفس هادئ
	local grounded = humanoid.FloorMaterial ~= Enum.Material.Air
	if grounded and speed > 1 then
		self._phase += dt * (3.4 + speed * 0.42)
	end
	local amount = if settings.headBob and grounded and speed > 1 then math.clamp(speed / 20, 0.25, 1) else 0
	local breath = math.sin(os.clock() * (if self.Sprinting then 5 else 1.5)) * 0.018
	self.Bob.Target = Vector3.new(
		math.cos(self._phase) * 0.055 * amount,
		-math.abs(math.sin(self._phase)) * 0.11 * amount + breath,
		math.cos(self._phase) * 0.35 * amount
	)
	local bob: Vector3 = self.Bob:Step(dt)
	self.Sway.Target = if settings.motion
		then Vector2.new(math.clamp(-look.X / math.max(dt, 1 / 240) * 0.01, -0.05, 0.05), 0)
		else Vector2.zero
	local sway: Vector2 = self.Sway:Step(dt)
	local kick: number = self.Kick:Step(dt)
	local crouch: number = self.Crouch:Step(dt)
	if not grounded then
		self._falling = root.AssemblyLinearVelocity.Y
	elseif self._falling then
		if self._falling < -14 then
			self.Kick:Impulse(math.clamp(self._falling * 0.06, -4, 0))
		end
		self._falling = nil
	end
	local rotation = CFrame.Angles(0, self.Yaw, 0) * CFrame.Angles(self.Pitch, 0, 0)
	local flat = CFrame.Angles(0, self.Yaw, 0)
	-- العين تتقدم قليلًا حتى لا تدخل في الرقبة، وأكثر عند النظر للأسفل ليظهر الجسم والقدم.
	local down = math.clamp(-self.Pitch / PITCH_LIMIT, 0, 1)
	local base = root.Position + Vector3.new(0, EYE_HEIGHT - crouch * 1.5 + kick * 0.2, 0)
	local wanted = base
		+ flat:VectorToWorldSpace(Vector3.new(bob.X, bob.Y, -0.45 - down * 0.35 - crouch * 0.25))
	local eye = self:_clip(base, wanted, { character })
	local tilt = CFrame.Angles(0, 0, math.rad(bob.Z) + sway.X)
	local frame = CFrame.new(eye) * rotation * tilt
	if self._wake then
		self._wake = math.max(0, self._wake - dt / 3.4)
		local t = self._wake * self._wake * (3 - 2 * self._wake)
		frame = frame * CFrame.new(0, -1.7 * t, 0) * CFrame.Angles(math.rad(58) * t, 0, math.rad(-24) * t)
		if self._wake == 0 then
			self._wake = nil
		end
	end
	camera.CFrame = frame * self:_shakeFrame()
	self.Fov.Target = 72 + (if self.Sprinting and speed > 14 then 9 else 0) - crouch * 3
	camera.FieldOfView = self.Fov:Step(dt)
	self:_visibility(character, true)
end

function CameraController._vehicle(
	self: any,
	camera: Camera,
	character: Model,
	seat: BasePart,
	vehicle: Model,
	look: Vector2,
	dt: number
)
	local chassis = vehicle.PrimaryPart :: BasePart
	local velocity = chassis.AssemblyLinearVelocity
	local speed = velocity.Magnitude
	self.Speed = 0
	self._vehicleYaw = math.clamp(self._vehicleYaw - look.X, -2.4, 2.4)
	self._vehiclePitch = math.clamp(self._vehiclePitch - look.Y, -0.9, 0.6)
	if look.Magnitude < 0.0005 and speed > 8 then
		-- يرجع النظر للأمام تدريجيًا أثناء القيادة.
		local back = math.exp(-dt * 1.6)
		self._vehicleYaw *= back
		self._vehiclePitch *= back
	end
	local forward = chassis.CFrame.LookVector
	self.Yaw, self.Pitch = math.atan2(-forward.X, -forward.Z), 0
	local driver = seat:IsA("VehicleSeat")
	if self.VehicleView == "inside" or not driver then
		local eye = chassis:FindFirstChild("DriverEye") :: Attachment
		local frame = if driver then chassis.CFrame * eye.CFrame else seat.CFrame * CFrame.new(0, 2.5, 0)
		local lateral = chassis.CFrame:VectorToObjectSpace(velocity).X
		camera.CFrame = CFrame.new(frame.Position)
			* chassis.CFrame.Rotation
			* CFrame.Angles(0, self._vehicleYaw, 0)
			* CFrame.Angles(self._vehiclePitch, 0, math.clamp(lateral * 0.0012, -0.04, 0.04))
			* self:_shakeFrame()
		self.Fov.Target = 74 + math.clamp(speed / 190, 0, 1) * 9
		self:_visibility(character, true)
	else
		local size = vehicle:GetExtentsSize()
		local pivot = chassis.Position + Vector3.new(0, size.Y * 0.72, 0)
		local rotation = CFrame.Angles(0, self.Yaw + self._vehicleYaw, 0)
			* CFrame.Angles(self._vehiclePitch - 0.2, 0, 0)
		local wanted = pivot - rotation.LookVector * (size.Z * 0.95 + speed * 0.02)
		local eye = self:_clip(pivot, wanted, { character, vehicle })
		self._chase = if self._chase and (self._chase - eye).Magnitude < 60
			then (self._chase :: Vector3):Lerp(eye, 1 - math.exp(-dt * 12))
			else eye
		camera.CFrame = CFrame.lookAt(self._chase, pivot + forward * 4) * self:_shakeFrame()
		self.Fov.Target = 68 + math.clamp(speed / 190, 0, 1) * 12
		self:_visibility(character, false)
	end
	camera.FieldOfView = self.Fov:Step(dt)
end

return CameraController
