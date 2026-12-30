--!strict
-- الطوارئ عند اللاعب: صفارات، شريط الحالة، ولوحة شبكة الدرع.
local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local DefenseView = require(script.Parent.Parent.UI.DefenseView)
local EmergencyConfig = require(ReplicatedStorage.Shared.Config.EmergencyConfig)
local Kit = require(script.Parent.Parent.UI.Kit)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)
local Theme = require(script.Parent.Parent.UI.Theme)

local EmergencyController = {
	Name = "EmergencyController",
	Dependencies = { "UIController", "AudioController", "EffectsController" },
}

function EmergencyController.Init(self: any, context: any)
	self.UI, self.Audio = context.Services.UIController, context.Services.AudioController
	self.View = nil :: any
end

function EmergencyController.Start(self: any)
	local screen = Kit.screen("Emergency", 15)
	self._banner = Kit.frame({
		AnchorPoint = Vector2.new(0.5, 0),
		Position = UDim2.new(0.5, 0, 0, -120),
		Visible = false,
		Size = UDim2.fromOffset(300, 40),
		BackgroundTransparency = 0.15,
		Parent = screen,
	}, { Kit.corner(20) })
	Kit.scale(self._banner)
	self._bannerText = Kit.text("", 18, {
		Size = UDim2.fromScale(1, 1),
		TextXAlignment = Enum.TextXAlignment.Center,
		FontFace = Theme.Bold,
		AutomaticSize = Enum.AutomaticSize.None,
		Parent = self._banner,
	})
	workspace:GetAttributeChangedSignal("EmergencyState"):Connect(function()
		self:Apply()
	end)
	self:Apply()
	Net.Event("DefenseEvent").OnClientEvent:Connect(function(data)
		self:_defense(data)
	end)
	task.spawn(function()
		while true do
			task.wait(1)
			self:_siren()
		end
	end)
end

function EmergencyController.Apply(self: any)
	local state: any = workspace:GetAttribute("EmergencyState") or "NORMAL"
	local profile = (EmergencyConfig.Profile :: any)[state]
	local shown = state ~= "NORMAL"
	self._bannerText.Text = profile.screen
	self._banner.BackgroundColor3 = (profile.color :: Color3):Lerp(Color3.new(), 0.45)
	if shown then
		self._banner.Visible = true
	end
	self.UI:SetToastTop(if shown then 126 else 66)
	local slide =
		Kit.tween(self._banner, Theme.Smooth, { Position = UDim2.new(0.5, 0, 0, if shown then 10 else -120) })
	slide.Completed:Once(function()
		self._banner.Visible = (workspace:GetAttribute("EmergencyState") or "NORMAL") ~= "NORMAL"
	end)
	self:_siren()
end

-- الصفارة تصدر من أقرب عمود، وتخفت كلما ابتعد.
function EmergencyController._siren(self: any)
	local profile = (EmergencyConfig.Profile :: any)[workspace:GetAttribute("EmergencyState") or "NORMAL"]
	local eye = workspace.CurrentCamera.CFrame.Position
	local nearest = 2000
	if profile.siren then
		for _, siren in CollectionService:GetTagged(Tags.Siren) do
			if siren:IsA("BasePart") and siren:IsDescendantOf(workspace) then
				nearest = math.min(nearest, (siren.Position - eye).Magnitude)
			end
		end
	end
	self.Audio:Loop(
		"siren",
		"siren",
		profile.siren,
		{ volume = math.clamp(0.75 - nearest / 3200, 0.12, 0.75) }
	)
end

function EmergencyController._defense(self: any, data: any)
	if data.kind == "start" then
		if self.View then
			self.View:Destroy()
		end
		self.UI:SetMenu("Defense", true)
		self.UI:SetHudVisible(false)
		self.View = DefenseView.new(function(index, answer)
			Net.Event("DefenseAnswer"):FireServer(index, answer)
		end)
		self.View:Start(data)
	elseif self.View and data.kind == "round" then
		self.View:Round(data)
	elseif self.View and data.kind == "result" then
		self.View:Result(data)
	elseif self.View and data.kind == "finish" then
		local view = self.View
		self.View = nil
		view:Finish(data)
		task.delay(if data.cancelled then 0 else 3.4, function()
			view:Destroy()
			self.UI:SetMenu("Defense", false)
			self.UI:SetHudVisible(true)
		end)
	end
end

return EmergencyController
