--!strict
-- الحوار: نص يظهر حرفًا حرفًا، خيارات بالماوس أو الأرقام أو اللمس أو يد التحكم، وصوت اختياري.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local UserInputService = game:GetService("UserInputService")

local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.UI.Kit)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local Theme = require(script.Parent.Parent.UI.Theme)

local DialogueController = {
	Name = "DialogueController",
	Dependencies = { "InputController", "UIController", "CameraController", "AudioController" },
}

local NUMBER_KEYS =
	{ [Enum.KeyCode.One] = 1, [Enum.KeyCode.Two] = 2, [Enum.KeyCode.Three] = 3, [Enum.KeyCode.Four] = 4 }

function DialogueController.Init(self: any, context: any)
	local services = context.Services
	self.Input, self.UI, self.Camera, self.Audio =
		services.InputController, services.UIController, services.CameraController, services.AudioController
	self.Current = nil :: any
end

function DialogueController.Start(self: any)
	local screen = Kit.screen("Dialogue", 42)
	self._panel = Kit.new("TextButton", {
		Text = "",
		AutoButtonColor = false,
		Selectable = false,
		AnchorPoint = Vector2.new(0.5, 1),
		Position = UDim2.new(0.5, 0, 1, -34),
		Size = UDim2.new(0, 760, 0, 0),
		AutomaticSize = Enum.AutomaticSize.Y,
		BackgroundColor3 = Theme.Background,
		BackgroundTransparency = 0.18,
		Visible = false,
		Parent = screen,
	}, {
		Kit.corner(16),
		Kit.pad(24, 18),
		Kit.list(10, false, Enum.HorizontalAlignment.Right),
		Kit.stroke(Theme.Sand, 1, 0.6),
	})
	Kit.scale(self._panel, Vector2.new(900, 640))
	self._speaker = Kit.text(
		"",
		17,
		{ TextColor3 = Theme.Sand, FontFace = Theme.Bold, LayoutOrder = 1, Parent = self._panel }
	)
	self._text = Kit.text("", 24, { LayoutOrder = 2, Parent = self._panel })
	self._options = Kit.clear({
		Size = UDim2.new(1, 0, 0, 0),
		AutomaticSize = Enum.AutomaticSize.Y,
		LayoutOrder = 3,
		Parent = self._panel,
	}, { Kit.list(8) })
	self._hint = Kit.text("اضغط للمتابعة", 13, {
		TextColor3 = Theme.Muted,
		TextXAlignment = Enum.TextXAlignment.Left,
		LayoutOrder = 4,
		Parent = self._panel,
	})
	self._panel.Activated:Connect(function()
		self:Advance()
	end)
	Net.Event("DialogueShow").OnClientEvent:Connect(function(data)
		self:Show(data)
	end)
	Net.Event("DialogueClose").OnClientEvent:Connect(function()
		self:Close()
	end)
	UserInputService.InputBegan:Connect(function(input)
		if not self.Current or UserInputService:GetFocusedTextBox() then
			return
		end
		local choice = (NUMBER_KEYS :: any)[input.KeyCode]
		if choice then
			self:Choose(choice)
		elseif
			input.KeyCode == Enum.KeyCode.E
			or input.KeyCode == Enum.KeyCode.Space
			or input.KeyCode == Enum.KeyCode.Return
			or input.KeyCode == Enum.KeyCode.ButtonX
		then
			self:Advance()
		end
	end)
	RunService.RenderStepped:Connect(function(dt)
		local current = self.Current
		if current and current.shown < current.length then
			current.shown = math.min(current.length, current.shown + dt * 46)
			self._text.MaxVisibleGraphemes = math.floor(current.shown)
		end
	end)
end

function DialogueController.Show(self: any, data: any)
	self.Current = {
		token = data.token,
		options = data.options,
		shown = 0,
		length = utf8.len(data.text) or 0,
		openedAt = os.clock(),
	}
	self._speaker.Text = data.speaker or ""
	self._text.Text = data.text
	self._text.MaxVisibleGraphemes = 0
	self._panel.Visible = true
	self._options:ClearAllChildren()
	Kit.list(8).Parent = self._options
	for index, text in data.options do
		Kit.button(`{Format.arabicDigits(tostring(index))}. {text}`, {
			LayoutOrder = index,
			TextXAlignment = Enum.TextXAlignment.Right,
			TextWrapped = true,
			Parent = self._options,
		}, function()
			self:Choose(index)
		end)
		local created = self._options:GetChildren()
		Kit.pad(16, 4).Parent = created[#created]
	end
	self._hint.Visible = #data.options == 0
	self.Camera.Speaker = if data.source and data.source:IsA("Model") then data.source else nil
	self.UI:SetMenu("Dialogue", true)
	self.UI:Subtitle(nil, nil)
	self.Audio:Voice(data.key)
	if self.Input.Device == "gamepad" and #data.options > 0 then
		Kit.focus(self._options)
	end
end

-- أول ضغطة تكمل النص، والثانية تنتقل.
function DialogueController.Advance(self: any)
	local current = self.Current
	if not current or os.clock() - current.openedAt < 0.2 then
		return
	end
	if current.shown < current.length then
		current.shown = current.length
		self._text.MaxVisibleGraphemes = -1
	elseif #current.options == 0 then
		Net.Event("DialogueAdvance"):FireServer(current.token)
	end
end

function DialogueController.Choose(self: any, index: number)
	local current = self.Current
	if current and current.options[index] then
		self.Current = nil
		self._options:ClearAllChildren()
		Net.Event("DialogueChoose"):FireServer(current.token, index)
	end
end

function DialogueController.Close(self: any)
	self.Current = nil
	self._panel.Visible = false
	self.Camera.Speaker = nil
	self.UI:SetMenu("Dialogue", false)
end

return DialogueController
