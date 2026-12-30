--!strict
-- المشاهد: لقطات كاميرا متتابعة، شريطان سينمائيان، ترجمة متزامنة، وتخطي. وكاميرا ثابتة للحوار.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local TweenService = game:GetService("TweenService")

local Kit = require(script.Parent.Parent.UI.Kit)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local Theme = require(script.Parent.Parent.UI.Theme)

local CinematicController = {
	Name = "CinematicController",
	Dependencies = { "InputController", "UIController", "CameraController", "AudioController" },
}

function CinematicController.Init(self: any, context: any)
	local services = context.Services
	self.Input, self.UI, self.Camera, self.Audio =
		services.InputController, services.UIController, services.CameraController, services.AudioController
	self.Active = nil :: any
end

function CinematicController.Start(self: any)
	local screen = Kit.screen("Cinematic", 40, true)
	self._top = Kit.frame({
		BackgroundColor3 = Color3.new(),
		Size = UDim2.fromScale(1, 0.105),
		Position = UDim2.fromScale(0, -0.11),
		Parent = screen,
	})
	self._bottom = Kit.frame({
		BackgroundColor3 = Color3.new(),
		Size = UDim2.fromScale(1, 0.105),
		Position = UDim2.fromScale(0, 1.01),
		Parent = screen,
	})
	self._skip = Kit.text("", 14, {
		AnchorPoint = Vector2.new(0, 1),
		Position = UDim2.new(0, 28, 1, -14),
		Size = UDim2.fromOffset(200, 24),
		TextXAlignment = Enum.TextXAlignment.Left,
		TextColor3 = Theme.Muted,
		Visible = false,
		Parent = screen,
	})
	Net.Event("Cinematic").OnClientEvent:Connect(function(data)
		if data.release then
			self:_close()
		else
			self:Play(data)
		end
	end)
	self.Input.Pressed:Connect(function(action)
		local active = self.Active
		-- أول ثانية ما تنحسب: اللاعب ممكن يكون للحين يضغط لإنهاء الحوار اللي قبل المشهد.
		if action == "Skip" and active and active.skippable and not active.hold and active.t > 1 then
			self:_finish()
		end
	end)
end

function CinematicController._bars(self: any, shown: boolean)
	local info = TweenInfo.new(0.5, Enum.EasingStyle.Quint, Enum.EasingDirection.Out)
	Kit.tween(self._top, info, { Position = UDim2.fromScale(0, if shown then 0 else -0.11) })
	Kit.tween(self._bottom, info, { Position = UDim2.fromScale(0, if shown then 0.895 else 1.01) })
end

function CinematicController.Play(self: any, data: any)
	local shots, start = {}, 0
	for _, shot in data.shots do
		table.insert(shots, { start = start, finish = start + shot.duration, shot = shot })
		start += shot.duration
	end
	local active = {
		id = data.id,
		shots = shots,
		length = math.max(start, data.duration or 0),
		t = 0,
		subtitles = data.subtitles,
		subtitle = 0,
		hold = data.hold == true,
		skippable = data.skippable,
	}
	self.Active = active
	self:_bars(data.bars ~= false)
	self._skip.Visible = active.skippable == true and not active.hold
	self._skip.Text = `تخطي: {self.Input:Hint("Skip")}`
	self.UI:SetHudVisible(false)
	if not active.hold then
		self.Input:SetFlag("cinematic", true)
	end
	if data.sound then
		self.Audio:Play(data.sound)
	end
	self.Camera.Override = function(dt: number): (CFrame, number)
		return self:_frame(active, dt)
	end
end

function CinematicController._frame(self: any, active: any, dt: number): (CFrame, number)
	active.t += dt
	local t = active.t
	local current = active.shots[#active.shots]
	for _, entry in active.shots do
		if t < entry.finish then
			current = entry
			break
		end
	end
	for index = active.subtitle + 1, #active.subtitles do
		local line = active.subtitles[index]
		if t >= line.at then
			active.subtitle = index
			self.UI:Subtitle(line.speaker, line.text)
			active.subtitleEnd = line.at + line.seconds
		end
	end
	if active.subtitleEnd and t >= active.subtitleEnd then
		active.subtitleEnd = nil
		self.UI:Subtitle(nil, nil)
	end
	if t >= active.length and not active.hold and not active.done then
		active.done = true
		task.defer(function()
			if self.Active == active then
				self:_finish()
			end
		end)
	end
	local shot = current.shot
	local alpha = math.clamp((t - current.start) / math.max(shot.duration, 0.01), 0, 1)
	local eased = TweenService:GetValue(alpha, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut)
	local frame = shot.from:Lerp(shot.to, eased)
	-- اهتزاز يد خفيف حتى لا تبدو اللقطة آلية.
	local clock = os.clock() * 0.6
	frame *= CFrame.Angles(math.noise(clock, 3) * 0.006, math.noise(clock, 7) * 0.006, 0)
	return frame, shot.fov + (shot.fovTo - shot.fov) * eased
end

function CinematicController._finish(self: any)
	local active = self.Active
	if not active then
		return
	end
	self:_close()
	Net.Event("CinematicDone"):FireServer(active.id)
end

function CinematicController._close(self: any)
	self.Active = nil
	self.Camera.Override = nil
	self._skip.Visible = false
	self:_bars(false)
	self.UI:Subtitle(nil, nil)
	self.UI:SetHudVisible(true)
	self.Input:SetFlag("cinematic", false)
end

return CinematicController
