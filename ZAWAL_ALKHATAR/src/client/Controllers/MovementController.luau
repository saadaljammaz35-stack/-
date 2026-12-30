--!strict
-- المشي والركض والانحناء والنفس. الخادم يضبط السرعة، والعميل يطبقها فورًا للاستجابة.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local GameConfig = require(ReplicatedStorage.Shared.Config.GameConfig)
local Net = require(ReplicatedStorage.Shared.Network.Net)

local MovementController = {
	Name = "MovementController",
	Dependencies = {
		"StateController",
		"InputController",
		"UIController",
		"CameraController",
		"AudioController",
	},
}

local MOVE = GameConfig.Movement

function MovementController.Init(self: any, context: any)
	local services = context.Services
	self.State, self.Input, self.UI, self.Camera, self.Audio =
		services.StateController,
		services.InputController,
		services.UIController,
		services.CameraController,
		services.AudioController
	self.Mode = "walk"
	self.Stamina = MOVE.StaminaMax
	self._restAt = 0
	self._step = 0
	self._crouched = false
end

function MovementController.Start(self: any)
	self.Input.Pressed:Connect(function(action)
		if action == "Crouch" then
			self._crouched = not self._crouched
		elseif action == "Sprint" then
			self._crouched = false
			if self.Input.Device ~= "keyboard" then
				self._sprintLock = not self._sprintLock -- في الجوال واليد: ضغطة تشغل وضغطة تطفي
			end
		end
	end)
	self.Input.ContextChanged:Connect(function()
		self._sprintLock, self._crouched = false, false
	end)
	RunService.Heartbeat:Connect(function(dt)
		self:Update(dt)
	end)
end

function MovementController.Update(self: any, dt: number)
	local character = Players.LocalPlayer.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if not humanoid then
		return
	end
	local moving = humanoid.MoveDirection.Magnitude > 0.1 and humanoid.SeatPart == nil
	local wants = self.Input.Context == "foot"
		and moving
		and (self.Input:IsDown("Sprint") or self._sprintLock)
	local sprinting = wants
		and (if self.Mode == "sprint" then self.Stamina > 0 else self.Stamina > MOVE.StaminaSprintMinimum)
	if sprinting then
		self.Stamina = math.max(0, self.Stamina - MOVE.StaminaDrainPerSecond * dt)
		self._restAt = os.clock() + MOVE.StaminaRegenDelay
		if self.Stamina <= 0 then
			self._sprintLock = false
			self.Audio:Play("breath")
		end
	elseif os.clock() > self._restAt then
		self.Stamina = math.min(MOVE.StaminaMax, self.Stamina + MOVE.StaminaRegenPerSecond * dt)
	end
	local mode = if self._crouched then "crouch" elseif sprinting then "sprint" else "walk"
	if mode ~= self.Mode then
		self.Mode = mode
		humanoid.WalkSpeed = if mode == "crouch"
			then MOVE.CrouchSpeed
			elseif mode == "sprint" then MOVE.SprintSpeed
			else MOVE.WalkSpeed
		Net.Event("MoveMode"):FireServer(mode)
	end
	self.Camera.Sprinting = sprinting
	self.Camera.Crouch.Target = if self._crouched then 1 else 0
	local shown = math.floor(self.Stamina / 2)
	if shown ~= self._shown then
		self._shown = shown
		self.UI:SetStamina(self.Stamina / MOVE.StaminaMax)
	end
	-- صوت الخطوة حسب المسافة المقطوعة
	if moving and humanoid.FloorMaterial ~= Enum.Material.Air then
		self._step += self.Camera.Speed * dt
		if self._step > (if mode == "sprint" then 6.4 else 4.6) then
			self._step = 0
			self.Audio:Play(
				"footstep",
				{ speed = 0.9 + math.random() * 0.2, volume = if mode == "crouch" then 0.08 else nil }
			)
		end
	end
end

return MovementController
