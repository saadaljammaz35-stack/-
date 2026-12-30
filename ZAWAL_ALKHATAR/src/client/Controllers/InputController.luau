--!strict
-- مصدر واحد للأزرار: كيبورد وماوس، يد تحكم، ولمس. الأفعال تتبع السياق (مشي، سيارة، مشهد، قائمة).
local ContextActionService = game:GetService("ContextActionService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local UserInputService = game:GetService("UserInputService")

local InputConfig = require(ReplicatedStorage.Shared.Config.InputConfig)
local Kit = require(script.Parent.Parent.UI.Kit)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local Theme = require(script.Parent.Parent.UI.Theme)

local InputController = { Name = "InputController", Dependencies = {} }

local CONTEXTS: { [string]: { string } } = {
	Back = { "menu" },
	Interact = { "foot", "viewfinder" },
	Phone = { "foot", "vehicle", "menu", "viewfinder" },
	Sprint = { "foot" },
	Crouch = { "foot" },
	Skip = { "cinematic" },
	Engine = { "vehicle" },
	Lights = { "vehicle" },
	SignalLeft = { "vehicle" },
	SignalRight = { "vehicle" },
	Horn = { "vehicle" },
	Seatbelt = { "vehicle" },
	Windows = { "vehicle" },
	VehicleCamera = { "vehicle" },
	Handbrake = { "vehicle" },
	ExitVehicle = { "vehicle" },
}
-- أماكن أزرار اللمس محسوبة حول زر القفز الرسمي: { الفعل، الاسم، المكان، الحجم } على شاشة جوال.
local TOUCH: { [string]: { any } } = {
	foot = {
		{ "Interact", "تفاعل", UDim2.new(1, -98, 1, -182), 78 },
		{ "Sprint", "ركض", UDim2.new(1, -176, 1, -92), 62 },
		{ "Crouch", "انحنِ", UDim2.new(1, -166, 1, -156), 54 },
		{ "Phone", "جوال", UDim2.new(1, -244, 1, -86), 54 },
	},
	vehicle = {
		{ "ExitVehicle", "نزول", UDim2.new(1, -92, 1, -152), 56 },
		{ "Handbrake", "فرامل", UDim2.new(1, -176, 1, -92), 64 },
		{ "Horn", "بوري", UDim2.new(1, -166, 1, -156), 52 },
		{ "Engine", "تشغيل", UDim2.new(1, -242, 1, -86), 56 },
		{ "Lights", "أنوار", UDim2.new(1, -232, 1, -146), 50 },
		{ "VehicleCamera", "كاميرا", UDim2.new(1, -298, 1, -148), 48 },
		{ "Seatbelt", "حزام", UDim2.new(1, -298, 1, -202), 48 },
		{ "SignalLeft", "◀", UDim2.new(0.5, -124, 1, -62), 44 },
		{ "SignalRight", "▶", UDim2.new(0.5, 80, 1, -62), 44 },
	},
	cinematic = { { "Skip", "تخطي", UDim2.new(1, -98, 1, -96), 72 } },
	menu = {},
	viewfinder = {
		{ "Interact", "صوّر", UDim2.new(1, -98, 1, -182), 78 },
		{ "Phone", "خروج", UDim2.new(1, -176, 1, -92), 62 },
	},
}

function InputController.Init(self: any, _context: any)
	self.Pressed = Signal.new() -- (action)
	self.Released = Signal.new()
	self.DeviceChanged = Signal.new()
	self.ContextChanged = Signal.new()
	self.Context = "menu"
	self.Flags = { menu = true } :: { [string]: boolean }
	self.Device = if UserInputService.TouchEnabled and not UserInputService.KeyboardEnabled
		then "touch"
		elseif UserInputService.GamepadEnabled and not UserInputService.MouseEnabled then "gamepad"
		else "keyboard"
	self.Look = Vector2.zero -- حركة النظر المتراكمة منذ آخر قراءة
	self._down = {} :: { [string]: boolean }
	self._stick = Vector2.zero
	self._byKey = {} :: { [Enum.KeyCode]: { string } }
	for action, keys in InputConfig :: any do
		for _, key in keys do
			self._byKey[key] = self._byKey[key] or {}
			table.insert(self._byKey[key], action)
		end
	end
end

function InputController.Start(self: any)
	UserInputService.InputBegan:Connect(function(input, _processed)
		self:_device(input)
		if UserInputService:GetFocusedTextBox() then
			return
		end
		for _, action in self._byKey[input.KeyCode] or {} do
			self:Press(action)
		end
	end)
	UserInputService.InputEnded:Connect(function(input)
		for _, action in self._byKey[input.KeyCode] or {} do
			self:Release(action)
		end
		if input.KeyCode == Enum.KeyCode.Thumbstick2 then
			self._stick = Vector2.zero
		end
	end)
	UserInputService.InputChanged:Connect(function(input, processed)
		if input.UserInputType == Enum.UserInputType.MouseMovement then
			if UserInputService.MouseBehavior == Enum.MouseBehavior.LockCenter then
				self.Look += Vector2.new(input.Delta.X, input.Delta.Y) * 0.0042
			end
		elseif input.UserInputType == Enum.UserInputType.Touch and not processed then
			self.Look += Vector2.new(input.Delta.X, input.Delta.Y) * 0.0075
		elseif input.KeyCode == Enum.KeyCode.Thumbstick2 then
			local v = Vector2.new(input.Position.X, -input.Position.Y)
			self._stick = if v.Magnitude > 0.14 then v * v.Magnitude else Vector2.zero
		end
		self:_device(input)
	end)
	if UserInputService.TouchEnabled then
		self._gui = Kit.screen("TouchButtons", 5)
	end
	self:_apply("menu")
end

function InputController._device(self: any, input: InputObject)
	local kind = input.UserInputType
	local device = if kind == Enum.UserInputType.Touch
		then "touch"
		elseif string.find(kind.Name, "Gamepad") then "gamepad"
		elseif kind == Enum.UserInputType.Keyboard or string.find(kind.Name, "Mouse") then "keyboard"
		else self.Device
	if device ~= self.Device then
		self.Device = device
		self.DeviceChanged:Fire(device)
	end
end

function InputController.Press(self: any, action: string)
	if not table.find(CONTEXTS[action], self.Context) then
		return
	end
	self._down[action] = true
	self.Pressed:Fire(action)
end

function InputController.Release(self: any, action: string)
	if self._down[action] then
		self._down[action] = nil
		self.Released:Fire(action)
	end
end

function InputController.IsDown(self: any, action: string): boolean
	return self._down[action] == true
end

-- يقرأ حركة النظر ويصفرها. dt لعصا اليد لأنها سرعة وليست مسافة.
function InputController.TakeLook(self: any, dt: number): Vector2
	local look = self.Look + self._stick * dt * 2.6
	self.Look = Vector2.zero
	return look
end

-- الأنظمة ترفع علمًا (قائمة، مشهد، سيارة) والسياق يُحسب بالأولوية، فلا يلغي نظام سياق غيره.
function InputController.SetFlag(self: any, flag: string, on: boolean)
	self.Flags[flag] = if on then true else nil
	local f = self.Flags
	local context = if f.cinematic
		then "cinematic"
		elseif f.menu then "menu"
		elseif f.viewfinder then "viewfinder"
		elseif f.vehicle then "vehicle"
		else "foot"
	if context ~= self.Context then
		self:_apply(context)
	end
	self:SetMovement(context == "foot" or context == "vehicle" or context == "viewfinder")
end

function InputController._apply(self: any, context: string)
	for action in table.clone(self._down) do
		self:Release(action)
	end
	self.Context = context
	if context == "vehicle" then
		-- المسافة فرامل يد داخل السيارة: نمنع القفز من المقعد.
		ContextActionService:BindActionAtPriority("ZawalSinkJump", function()
			return Enum.ContextActionResult.Sink
		end, false, 4000, Enum.KeyCode.Space, Enum.KeyCode.ButtonA)
	else
		ContextActionService:UnbindAction("ZawalSinkJump")
	end
	self:_touch(context)
	self.ContextChanged:Fire(context)
end

function InputController._touch(self: any, context: string)
	if not self._gui then
		return
	end
	self._gui:ClearAllChildren()
	-- زر القفز الرسمي أكبر وأعلى على الأجهزة اللوحية، فتكبر الأزرار حوله بنفس النسبة.
	local view = workspace.CurrentCamera.ViewportSize
	local tablet = math.min(view.X, view.Y) > 500
	local spread = if tablet then 1.7 else 1
	local dash = 125 * math.clamp(math.min(view.X / 1180, view.Y / 700), 0.5, 1.5) + 14 -- نصف عرض العداد
	for _, item in TOUCH[context] do
		local action = item[1]
		local at: UDim2 = item[3]
		local side = at.X.Scale == 1 -- أزرار الوسط حول العداد لا تكبر معه
		local grow = if side then spread else 1
		local size = math.round(item[4] * grow)
		local button = Kit.new("TextButton", {
			Name = action,
			Text = item[2],
			Position = UDim2.new(
				at.X.Scale,
				if side
					then at.X.Offset * grow - (if tablet then 8 else 0)
					elseif at.X.Offset < 0 then -dash - size
					else dash,
				at.Y.Scale,
				at.Y.Offset * grow - (if tablet and side then 57 else 0)
			),
			Size = UDim2.fromOffset(size, size),
			BackgroundColor3 = Theme.Surface,
			BackgroundTransparency = 0.35,
			TextColor3 = Theme.Text,
			FontFace = Theme.Bold,
			TextSize = math.round(14 * grow),
			AutoButtonColor = true,
			Parent = self._gui,
		}, { Kit.corner(size), Kit.stroke(Theme.Line, 1) })
		button.InputBegan:Connect(function(input: InputObject)
			if input.UserInputType == Enum.UserInputType.Touch then
				self:Press(action)
			end
		end)
		button.InputEnded:Connect(function(input: InputObject)
			if input.UserInputType == Enum.UserInputType.Touch then
				self:Release(action)
			end
		end)
	end
end

-- اسم الزر المعروض في التلميحات.
function InputController.Hint(self: any, action: string): string
	local keys = (InputConfig :: any)[action]
	if self.Device == "touch" then
		-- اسم الزر المرسوم على الشاشة. السياق الحالي أولًا لأن نفس الفعل يتغير اسمه.
		for _, list in { TOUCH[self.Context], TOUCH.foot, TOUCH.vehicle } do
			for _, item in list do
				if item[1] == action then
					return item[2]
				end
			end
		end
		return "اضغط"
	end
	return if self.Device == "gamepad" then string.gsub(keys[2].Name, "Button", "") else keys[1].Name
end

-- تعطيل المشي أثناء المشاهد والقوائم الكاملة.
function InputController.SetMovement(self: any, enabled: boolean)
	if self._movement == enabled then
		return
	end
	self._movement = enabled
	local scripts = Players.LocalPlayer:FindFirstChild("PlayerScripts")
	local module = scripts and scripts:FindFirstChild("PlayerModule")
	if module then
		local controls = (require :: any)(module):GetControls()
		if enabled then
			controls:Enable()
		else
			controls:Disable()
		end
	end
end

return InputController
