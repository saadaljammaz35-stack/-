--!strict
-- قيادة سيارة اللاعب بالقوى والمفاصل (بدون Tween): عزم، غيارات، فرامل، توجيه، ومقاومة هواء.
-- وكذلك الشكل الظاهر لكل سيارات اللاعبين: أبواب، نوافذ، أنوار، إشارات، عدادات.
local CollectionService = game:GetService("CollectionService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local UserInputService = game:GetService("UserInputService")

local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.UI.Kit)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)
local Theme = require(script.Parent.Parent.UI.Theme)
local VehicleConfig = require(ReplicatedStorage.Shared.Config.VehicleConfig)
local VehicleMath = require(ReplicatedStorage.Shared.Utilities.VehicleMath)

local CarVisual = require(script.Parent.Parent.Visuals.CarVisual)

local VehicleController = {
	Name = "VehicleController",
	Dependencies = {
		"InputController",
		"UIController",
		"CameraController",
		"AudioController",
		"MovementController",
	},
}

local CORNERS = { "FrontLeft", "FrontRight", "RearLeft", "RearRight" }

function VehicleController.Init(self: any, context: any)
	local services = context.Services
	self.Input, self.UI, self.Camera, self.Audio =
		services.InputController, services.UIController, services.CameraController, services.AudioController
	self.Driving = nil :: any
	self.Speed, self.Gear, self.RPM, self.Steer = 0, 1, 0, 0
	self._views = {} :: { [Instance]: any }
	self._motorSign, self._steerSign = 1, 1 -- تُصحح تلقائيًا إذا كان اتجاه المفصل معكوسًا
	self._wrongWay = 0
end

function VehicleController.Start(self: any)
	self:_buildHud()
	for _, model in CollectionService:GetTagged(Tags.PlayerVehicle) do
		self:_view(model)
	end
	CollectionService:GetInstanceAddedSignal(Tags.PlayerVehicle):Connect(function(model)
		if model:IsDescendantOf(workspace) then
			self:_view(model)
		end
	end)
	CollectionService:GetInstanceRemovedSignal(Tags.PlayerVehicle):Connect(function(model)
		self._views[model] = nil
	end)
	local command = Net.Event("VehicleCommand")
	local simple = { Engine = "engine", Lights = "lights", Seatbelt = "seatbelt", Windows = "windows" }
	self.Input.Pressed:Connect(function(action)
		if not self.Driving then
			return
		end
		if simple[action] then
			command:FireServer(simple[action])
		elseif action == "SignalLeft" then
			command:FireServer("signal", "left")
		elseif action == "SignalRight" then
			command:FireServer("signal", "right")
		elseif action == "Horn" then
			command:FireServer("horn", true)
		elseif action == "ExitVehicle" and math.abs(self.Speed) < 14 then
			command:FireServer("exit")
		elseif action == "ExitVehicle" then
			self.UI:Toast("خفف السرعة قبل ما تنزل")
		end
	end)
	self.Input.Released:Connect(function(action)
		if action == "Horn" and self.Driving then
			command:FireServer("horn", false)
		end
	end)
	RunService.PreSimulation:Connect(function(dt)
		self:_watchSeat()
		if self.Driving then
			self:_drive(dt)
		end
	end)
	RunService.RenderStepped:Connect(function(dt)
		for model, view in self._views do
			self:_render(model, view, dt)
		end
	end)
end

function VehicleController._watchSeat(self: any)
	local character = Players.LocalPlayer.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	local seat = humanoid and humanoid.SeatPart
	local model = seat and seat:FindFirstAncestorWhichIsA("Model")
	local driving = if seat
			and seat.Name == "DriverSeat"
			and model
			and model:HasTag(Tags.PlayerVehicle)
		then model
		else nil
	if (self.Driving and self.Driving.model) == driving then
		return
	end
	if driving and humanoid then
		self:_begin(driving, seat :: VehicleSeat, humanoid)
	else
		self:_finish(humanoid)
	end
end

function VehicleController._begin(self: any, model: Model, seat: VehicleSeat, humanoid: Humanoid)
	local wheels = model:FindFirstChild("Wheels") :: Folder
	local spec: any = (VehicleConfig :: any)[model:GetAttribute("SpecId")]
	local car: any = {
		model = model,
		seat = seat,
		spec = spec,
		chassis = model.PrimaryPart,
		motors = {},
		steers = {},
		drag = (model.PrimaryPart :: BasePart):FindFirstChild("Drag"),
	}
	for _, name in CORNERS do
		car.motors[name] = wheels:FindFirstChild(name .. "Motor")
		car.steers[name] = wheels:FindFirstChild(name .. "Steer")
	end
	car.mass = model:GetAttribute("Mass") or (model.PrimaryPart :: BasePart).AssemblyMass
	car.dragCoefficient = VehicleMath.dragCoefficient(spec, car.mass)
	self.Driving, self.Gear, self.Steer = car, 1, 0
	humanoid:SetStateEnabled(Enum.HumanoidStateType.Jumping, false)
	self.Input:SetFlag("vehicle", true)
	self._hud.Visible = true
	if not model:GetAttribute("Engine") then
		self.UI:Toast(
			`شغّل السيارة: {self.Input:Hint("Engine")} · النزول: {self.Input:Hint(
				"ExitVehicle"
			)}`
		)
	end
end

function VehicleController._finish(self: any, humanoid: Humanoid?)
	local car = self.Driving
	self.Driving, self.Speed = nil, 0
	self._hud.Visible = false
	if humanoid then
		humanoid:SetStateEnabled(Enum.HumanoidStateType.Jumping, true)
	end
	self.Input:SetFlag("vehicle", false)
	if car then
		for _, motor in car.motors do
			motor.AngularVelocity, motor.MotorMaxTorque = 0, 40000 -- واقفة على البارك
		end
	end
end

function VehicleController._controls(self: any, seat: VehicleSeat): (number, number)
	local throttle, steer = seat.ThrottleFloat, seat.SteerFloat
	if self.Input.Device == "gamepad" then
		for _, state in UserInputService:GetGamepadState(Enum.UserInputType.Gamepad1) do
			if state.KeyCode == Enum.KeyCode.ButtonR2 and state.Position.Z > 0.05 then
				throttle = state.Position.Z
			elseif state.KeyCode == Enum.KeyCode.ButtonL2 and state.Position.Z > 0.05 then
				throttle = -state.Position.Z
			end
		end
	end
	if self.UI:AnyMenu() or self.Input.Context ~= "vehicle" then
		return 0, 0
	end
	return math.clamp(throttle, -1, 1), math.clamp(steer, -1, 1)
end

function VehicleController._drive(self: any, dt: number)
	local car = self.Driving
	local chassis: BasePart, spec = car.chassis, car.spec
	if not chassis or not chassis.Parent then
		self:_finish(nil)
		return
	end
	local velocity = chassis.AssemblyLinearVelocity
	local forward = chassis.CFrame.LookVector
	local speed = velocity:Dot(forward)
	self.Speed = speed
	local throttle, steer = self:_controls(car.seat)
	local running = car.model:GetAttribute("Engine") == true
	local handbrake = self.Input:IsDown("Handbrake")
	self.Throttle = throttle

	-- المقود يثقل مع السرعة
	self.Steer += (steer - self.Steer) * math.min(1, dt * (if math.abs(steer) > 0.05 then 5 else 8))
	local angle = -self.Steer * VehicleMath.steerLimit(spec, speed)
	for _, name in { "FrontLeft", "FrontRight" } do
		local joint: HingeConstraint? = car.steers[name]
		if joint then
			joint.TargetAngle = angle * self._steerSign
		end
	end
	self:_calibrateSteer(car, angle)

	-- الغيارات والعزم
	self.Gear = VehicleMath.nextGear(spec, math.max(0, speed), self.Gear, math.max(0, throttle))
	local reversing = throttle < -0.05 and speed < 3
	local braking = (throttle < -0.05 and speed >= 3) or (throttle > 0.05 and speed < -3)
	local rpm = if running
		then VehicleMath.engineRPM(spec, speed, if reversing then 1 else self.Gear) + math.abs(throttle) * 260
		else 0
	self.RPM += (rpm - self.RPM) * math.min(1, dt * 7)
	local driven = if spec.drive == "AWD" then 4 else 2
	local radius = spec.wheelRadius
	local top = spec.topSpeedKmh / VehicleMath.KMH_PER_STUD
	for _, name in CORNERS do
		local motor: HingeConstraint = car.motors[name]
		local front = string.sub(name, 1, 5) == "Front"
		local isDriven = spec.drive == "AWD" or (spec.drive == "FWD") == front
		if handbrake and not front then
			motor.AngularVelocity, motor.MotorMaxTorque = 0, car.mass * spec.brakeDeceleration * radius * 0.6
		elseif braking then
			motor.AngularVelocity, motor.MotorMaxTorque =
				0,
				car.mass * spec.brakeDeceleration * radius / 4 * math.abs(throttle) * (if front
					then 1.2
					else 0.8)
		elseif running and reversing and isDriven then
			motor.AngularVelocity = -30 / radius * self._motorSign
			motor.MotorMaxTorque = VehicleMath.driveForce(spec, car.mass, 0, 1, 0.55 * -throttle)
				/ driven
				* radius
		elseif running and throttle > 0.05 and isDriven then
			motor.AngularVelocity = top * 1.05 / radius * self._motorSign
			motor.MotorMaxTorque = VehicleMath.driveForce(
				spec,
				car.mass,
				math.max(0, speed),
				self.Gear,
				throttle
			) / driven * radius
		else
			-- فرملة المحرك، والوقوف الكامل يثبت السيارة.
			motor.AngularVelocity = 0
			motor.MotorMaxTorque = if math.abs(speed) < 1.5 and math.abs(throttle) < 0.05
				then 30000
				else car.mass * 1.6 * radius / 4
		end
	end
	local drag: VectorForce? = car.drag
	if drag then
		drag.Force = -velocity * velocity.Magnitude * car.dragCoefficient
			- Vector3.new(velocity.X, 0, velocity.Z) * car.mass * 0.02
	end
	self:_calibrateMotor(running and throttle > 0.5 and not handbrake, speed, dt)
	self.Braking = braking or handbrake
end

-- لو كانت السيارة ترجع والبنزين للأمام فالإشارة معكوسة: نصححها مرة واحدة.
function VehicleController._calibrateMotor(self: any, pushing: boolean, speed: number, dt: number)
	self._wrongWay = if pushing and speed < -3.2 then self._wrongWay + dt else 0
	if self._wrongWay > 0.8 and not self._calibrated then
		self._motorSign, self._wrongWay, self._calibrated = -self._motorSign, 0, true
	elseif pushing and speed > 8 then
		self._calibrated = true
	end
end

function VehicleController._calibrateSteer(self: any, car: any, wanted: number)
	if self._steerChecked or math.abs(wanted) < 8 then
		return
	end
	local joint: HingeConstraint? = car.steers.FrontLeft
	local a, b = joint and joint.Attachment0, joint and joint.Attachment1
	if a and b then
		local _, yaw = (a.Parent :: BasePart).CFrame
			:ToObjectSpace((b.Parent :: BasePart).CFrame)
			:ToOrientation()
		if math.abs(math.deg(yaw)) > 4 then
			self._steerChecked = true
			if yaw * wanted < 0 then
				self._steerSign = -self._steerSign
			end
		end
	end
end

------------------------------------------------------------------------ المظهر
function VehicleController._view(self: any, model: Instance)
	if self._views[model] or not model:IsA("Model") then
		return
	end
	local view: any = {
		doors = {},
		lights = {},
		windows = {},
		blink = 0,
		windowOpen = 0,
		belt = model:FindFirstChild("BeltDriver"),
	}
	local doors, lights = model:WaitForChild("Doors", 5), model:WaitForChild("Lights", 5)
	if not doors or not lights then
		return
	end
	for _, door in doors:GetChildren() do
		local hinge = door:FindFirstChild("Hinge")
		local weld = hinge and hinge:FindFirstChild("BodyWeld") :: Weld?
		local glass = door:FindFirstChild("SideGlass")
		local glassWeld = glass and glass:FindFirstChild("BodyWeld") :: Weld?
		if weld then
			table.insert(view.doors, {
				name = door.Name,
				weld = weld,
				closed = weld.C0,
				open = 0,
				side = if string.find(door.Name, "Left") then -1 else 1,
			})
		end
		if glassWeld then
			table.insert(
				view.windows,
				{ weld = glassWeld, closed = glassWeld.C0, height = (glass :: BasePart).Size.Y }
			)
		end
	end
	for _, light in lights:GetChildren() do
		view.lights[light.Name] = view.lights[light.Name] or {}
		table.insert(view.lights[light.Name], light)
	end
	local steering = model:FindFirstChild("SteeringWheel")
	local hub = steering and steering:FindFirstChild("Hub")
	view.steering = hub and hub:FindFirstChild("BodyWeld")
	view.steeringRest = view.steering and view.steering.C0
	view.cluster = self:_cluster(model)
	self._views[model] = view
	CarVisual.Dress(model)
end

function VehicleController._cluster(self: any, model: Model): any
	local cluster, radio = model:FindFirstChild("Cluster"), model:FindFirstChild("Infotainment")
	local gui, screen =
		cluster and cluster:FindFirstChild("ClusterGui"), radio and radio:FindFirstChild("RadioGui")
	if not gui or not screen then
		return nil
	end
	local function label(
		parent: Instance,
		name: string,
		size: UDim2,
		position: UDim2,
		color: Color3
	): TextLabel
		return Kit.new("TextLabel", {
			Name = name,
			Size = size,
			Position = position,
			BackgroundTransparency = 1,
			TextScaled = true,
			FontFace = Theme.Bold,
			TextColor3 = color,
			Text = "",
			Parent = parent,
		})
	end
	return {
		speed = label(gui, "Speed", UDim2.fromScale(0.36, 0.62), UDim2.fromScale(0.32, 0.04), Theme.Text),
		unit = label(gui, "Unit", UDim2.fromScale(0.36, 0.22), UDim2.fromScale(0.32, 0.7), Theme.Muted),
		rpm = label(gui, "Rpm", UDim2.fromScale(0.28, 0.34), UDim2.fromScale(0.02, 0.3), Theme.Sand),
		fuel = label(gui, "Fuel", UDim2.fromScale(0.28, 0.34), UDim2.fromScale(0.7, 0.3), Theme.Green),
		clock = label(screen, "Clock", UDim2.fromScale(0.9, 0.42), UDim2.fromScale(0.05, 0.06), Theme.Text),
		target = label(screen, "Target", UDim2.fromScale(0.9, 0.3), UDim2.fromScale(0.05, 0.56), Theme.Sand),
	}
end

local function glow(parts: { BasePart }?, on: boolean, lit: Color3, dark: Color3)
	for _, part in parts or {} do
		part.Material = if on then Enum.Material.Neon else Enum.Material.Glass
		part.Color = if on then lit else dark
	end
end

function VehicleController._render(self: any, model: Instance, view: any, dt: number)
	local mine = self.Driving and self.Driving.model == model
	local open: string = (model:GetAttribute("OpenDoors") or "") :: any
	for _, door in view.doors do
		local target = if string.find(open, door.name, 1, true) then 1 else 0
		if door.open ~= target then
			door.open = if target > door.open
				then math.min(1, door.open + dt * 2.6)
				else math.max(0, door.open - dt * 2.6)
			door.weld.C0 = door.closed * CFrame.Angles(0, math.rad(62) * door.open * -door.side, 0)
		end
	end
	local windowTarget = if model:GetAttribute("Windows") then 1 else 0
	if view.windowOpen ~= windowTarget then
		view.windowOpen += math.clamp(windowTarget - view.windowOpen, -dt * 0.9, dt * 0.9)
		for _, window in view.windows do
			window.weld.C0 = window.closed * CFrame.new(0, -window.height * 0.92 * view.windowOpen, 0)
		end
	end
	if view.belt then
		view.belt.Transparency = if model:GetAttribute("Seatbelt") then 0 else 1
	end
	local lightsOn = model:GetAttribute("Lights") == true
	if view.lightsOn ~= lightsOn then
		view.lightsOn = lightsOn
		glow(view.lights.Headlight, lightsOn, Color3.fromRGB(255, 246, 228), Color3.fromRGB(232, 236, 240))
		for _, head in view.lights.Headlight or {} do
			head.Beam.Enabled = lightsOn
		end
	end
	local braking = mine and self.Braking == true
	local tail = if braking then 2 elseif lightsOn then 1 else 0
	if view.tail ~= tail then
		view.tail = tail
		glow(
			view.lights.TailLight,
			tail > 0,
			if tail == 2 then Color3.fromRGB(255, 40, 30) else Color3.fromRGB(170, 24, 18),
			Color3.fromRGB(120, 16, 14)
		)
		for _, lamp in view.lights.TailLight or {} do
			lamp.Glow.Enabled = tail > 0
			lamp.Glow.Brightness = tail
		end
	end
	local signal = model:GetAttribute("Signal") or "off"
	view.blink += dt
	local phase = signal ~= "off" and math.floor(view.blink * 2.8) % 2 == 0
	if view.phase ~= phase or view.signal ~= signal then
		view.phase, view.signal = phase, signal
		glow(
			view.lights.IndicatorLeft,
			phase and signal ~= "right",
			Color3.fromRGB(255, 160, 30),
			Color3.fromRGB(150, 90, 20)
		)
		glow(
			view.lights.IndicatorRight,
			phase and signal ~= "left",
			Color3.fromRGB(255, 160, 30),
			Color3.fromRGB(150, 90, 20)
		)
		if mine and signal ~= "off" then
			self.Audio:Play("indicator", { speed = if phase then 1 else 0.86 })
		end
	end
	local chassis = (model :: Model).PrimaryPart
	local horn = model:GetAttribute("Horn") == true
	if view.horn ~= horn then
		view.horn = horn
		self.Audio:Loop(`horn_{model:GetAttribute("VehicleId")}`, "horn", horn, { at = chassis })
	end
	local running = model:GetAttribute("Engine") == true
	if mine or view.running ~= running then
		local rpm = if mine then self.RPM else 900
		view.running = running
		if os.clock() > (view.soundAt or 0) or not running then
			view.soundAt = os.clock() + 0.1
			self.Audio:Loop(`engine_{model:GetAttribute("VehicleId")}`, "engine_loop", running, {
				at = chassis,
				speed = 0.55 + rpm / 4200,
				volume = 0.25 + math.abs(self.Throttle or 0) * 0.25,
			})
		end
	end
	if mine then
		if view.steering then
			view.steering.C0 = view.steeringRest * CFrame.Angles(0, 0, -self.Steer * math.rad(210))
		end
		self:_gauges(model, view)
	end
end

function VehicleController._gauges(self: any, model: Instance, view: any)
	if os.clock() < (self._gaugeAt or 0) then
		return
	end
	self._gaugeAt = os.clock() + 0.08
	local kmh = math.floor(math.abs(self.Speed) * VehicleMath.KMH_PER_STUD + 0.5)
	local fuel: number = (model:GetAttribute("Fuel") or 0) :: any
	local ratio = fuel / self.Driving.spec.tank
	local gear = if not model:GetAttribute("Engine")
		then "طافية"
		elseif self.Speed < -1 then "R"
		elseif math.abs(self.Speed) < 1 then "P"
		else tostring(self.Gear)
	local cluster = view.cluster
	if cluster then
		cluster.speed.Text = Format.arabicDigits(tostring(kmh))
		cluster.unit.Text = `كم/س · {Format.arabicDigits(gear)}`
		cluster.rpm.Text = Format.arabicDigits(string.format("%.1f", self.RPM / 1000))
		cluster.fuel.Text = `⛽ {Format.percent(ratio * 100)}`
		cluster.fuel.TextColor3 = if ratio < 0.12 then Theme.Red else Theme.Green
		cluster.clock.Text = Format.clock((workspace:GetAttribute("Clock") or 0) :: any)
		local target = self.UI:Target()
		cluster.target.Text = if target
			then Format.arabicDigits(
				string.format(
					"الهدف %.1f كم",
					(target - (model :: Model):GetPivot().Position).Magnitude * 0.28 / 1000
				)
			)
			else "أمان الله معك"
	end
	self._speedText.Text = Format.arabicDigits(tostring(kmh))
	self._gearText.Text = Format.arabicDigits(gear)
	self._fuelBar(ratio)
	self._rpmBar(self.RPM / self.Driving.spec.redlineRPM)
	self._beltText.Visible = model:GetAttribute("Seatbelt") ~= true
end

function VehicleController._buildHud(self: any)
	local screen = Kit.screen("VehicleHud", 9)
	self._hud = Kit.frame({
		AnchorPoint = Vector2.new(0.5, 1),
		Position = UDim2.new(0.5, 0, 1, -18),
		Size = UDim2.fromOffset(250, 84),
		BackgroundTransparency = 0.3,
		Visible = false,
		Parent = screen,
	}, { Kit.corner(16), Kit.stroke(Theme.Line, 1) })
	Kit.scale(self._hud)
	self._speedText = Kit.text("٠", 40, {
		Size = UDim2.fromOffset(110, 48),
		Position = UDim2.fromOffset(70, 4),
		TextXAlignment = Enum.TextXAlignment.Center,
		FontFace = Theme.Heavy,
		AutomaticSize = Enum.AutomaticSize.None,
		Parent = self._hud,
	})
	Kit.text("كم/س", 12, {
		Size = UDim2.fromOffset(60, 16),
		Position = UDim2.fromOffset(95, 48),
		TextXAlignment = Enum.TextXAlignment.Center,
		TextColor3 = Theme.Muted,
		Parent = self._hud,
	})
	self._gearText = Kit.text("P", 20, {
		Size = UDim2.fromOffset(56, 28),
		Position = UDim2.fromOffset(184, 14),
		TextXAlignment = Enum.TextXAlignment.Center,
		FontFace = Theme.Bold,
		TextColor3 = Theme.Sand,
		Parent = self._hud,
	})
	self._beltText = Kit.text("الحزام", 13, {
		Size = UDim2.fromOffset(56, 20),
		Position = UDim2.fromOffset(12, 18),
		TextXAlignment = Enum.TextXAlignment.Center,
		TextColor3 = Theme.Red,
		Parent = self._hud,
	})
	local _, fuel = Kit.bar(
		self._hud,
		Theme.Green,
		{ Size = UDim2.fromOffset(100, 5), Position = UDim2.fromOffset(12, 72) }
	)
	local _, rpm = Kit.bar(
		self._hud,
		Theme.Amber,
		{ Size = UDim2.fromOffset(100, 5), Position = UDim2.fromOffset(138, 72) }
	)
	self._fuelBar, self._rpmBar = fuel, rpm
end

return VehicleController
