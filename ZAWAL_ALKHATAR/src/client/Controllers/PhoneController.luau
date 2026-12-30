--!strict
-- الجوال: شاشة رئيسية وتطبيقات، مكالمات، منبه، تنبيهات، وكاميرا. يعمل بالماوس واللمس ويد التحكم.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.UI.Kit)
local MapData = require(ReplicatedStorage.Shared.Config.MapData)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local PhoneConfig = require(ReplicatedStorage.Shared.Config.PhoneConfig)
local Spots = require(ReplicatedStorage.Shared.Utilities.Spots)
local Theme = require(script.Parent.Parent.UI.Theme)

local PhoneController = {
	Name = "PhoneController",
	Dependencies = {
		"StateController",
		"InputController",
		"UIController",
		"CameraController",
		"AudioController",
		"AnimationController",
		"SettingsController",
	},
}

function PhoneController.Init(self: any, context: any)
	local services = context.Services
	self.Services = services
	self.State, self.Input, self.UI, self.Camera =
		services.StateController, services.InputController, services.UIController, services.CameraController
	self.Audio, self.Animation = services.AudioController, services.AnimationController
	self.App = nil :: string?
	self.IsOpen = false
end

function PhoneController.Start(self: any)
	self:_build()
	self._context = {
		Profile = function()
			return self.State.Profile
		end,
		Action = function(action: string, payload: any)
			Net.Event("PhoneAction"):FireServer(action, payload)
		end,
		Close = function()
			self:Close()
		end,
		Panel = function(name: string)
			self.Services.PanelController:Open({ panel = name })
		end,
		-- زر يحتاج ضغطتين حتى لا يُدفع أو يُمسح شي بالغلط.
		Confirm = function(
			parent: Instance,
			order: number,
			text: string,
			confirm: string,
			callback: () -> ()
		)
			local armed = false
			local button: TextButton
			button = Kit.button(
				text,
				{ LayoutOrder = order, TextSize = 15, TextWrapped = true, Parent = parent },
				function()
					if armed then
						callback()
						return
					end
					armed = true
					button.Text = confirm
					button.BackgroundColor3 = Color3.fromRGB(120, 60, 24)
					task.delay(3, function()
						if button.Parent then
							armed = false
							button.Text = text
							button.BackgroundColor3 = Theme.Raised
						end
					end)
				end
			)
		end,
		UI = self.UI,
		Camera = self.Camera,
		Settings = self.Services.SettingsController,
		Phone = self,
	}
	self.Input.Pressed:Connect(function(action)
		if self._viewfinder then
			return -- الكاميرا مفتوحة: أزرارها تخصها
		end
		if action == "Phone" then
			if self.IsOpen then
				self:Close()
			elseif not self.UI:AnyMenu() and self.UI.Playing and self.State.Profile then
				self:Open()
			end
		elseif action == "Back" and self.IsOpen then
			if self.App then
				self:Home()
			else
				self:Close()
			end
		end
	end)
	self.State:Observe(function(profile, previous)
		-- تغيير الإعدادات يبني صفوفه بنفسه؛ إعادة البناء تقطع السحب.
		if self.IsOpen and self.App ~= "Settings" and self.App ~= "Maps" and previous then
			self:_refresh()
		end
		self:_badge(profile)
	end)
	Net.Event("PhoneEvent").OnClientEvent:Connect(function(data)
		self:_event(data)
	end)
	Net.Event("CallEvent").OnClientEvent:Connect(function(data)
		self:_call(data)
	end)
	workspace:GetAttributeChangedSignal("Clock"):Connect(function()
		self._clock.Text = Format.clock((workspace:GetAttribute("Clock") or 0) :: any)
	end)
end

function PhoneController._build(self: any)
	local screen = Kit.screen("Phone", 34)
	self._screen = screen
	local body = Kit.frame({
		Name = "Body",
		AnchorPoint = Vector2.new(1, 1),
		Position = UDim2.new(1, -40, 1, 760),
		Size = UDim2.fromOffset(350, 670),
		BackgroundColor3 = Color3.fromRGB(8, 9, 12),
		Visible = false,
		Parent = screen,
	}, { Kit.corner(38), Kit.stroke(Color3.fromRGB(70, 74, 82), 3, 0) })
	Kit.scale(body, Vector2.new(900, 710))
	self._body = body
	local display = Kit.frame({
		Position = UDim2.fromOffset(10, 10),
		Size = UDim2.new(1, -20, 1, -20),
		BackgroundColor3 = Theme.Background,
		ClipsDescendants = true,
		Parent = body,
	}, {
		Kit.corner(30),
		Kit.new("UIGradient", {
			Rotation = 80,
			Color = ColorSequence.new(Color3.fromRGB(255, 255, 255), Color3.fromRGB(180, 160, 130)),
		}),
	})
	self._clock = Kit.text("", 13, {
		Position = UDim2.fromOffset(20, 8),
		Size = UDim2.fromOffset(120, 20),
		TextXAlignment = Enum.TextXAlignment.Left,
		FontFace = Theme.Bold,
		Parent = display,
	})
	self._title = Kit.text("", 20, {
		Position = UDim2.fromOffset(60, 34),
		Size = UDim2.new(1, -78, 0, 30),
		FontFace = Theme.Heavy,
		Parent = display,
	})
	self._back = Kit.button("‹", {
		Position = UDim2.fromOffset(14, 32),
		Size = UDim2.fromOffset(40, 34),
		TextSize = 26,
		Parent = display,
	}, function()
		if self.App then
			self:Home()
		else
			self:Close()
		end
	end)
	self._page = Kit.scroll(
		{ Position = UDim2.fromOffset(14, 76), Size = UDim2.new(1, -28, 1, -116), Parent = display },
		8
	)
	Kit.button("", {
		AnchorPoint = Vector2.new(0.5, 1),
		Position = UDim2.new(0.5, 0, 1, -10),
		Size = UDim2.fromOffset(120, 6),
		BackgroundColor3 = Theme.Text,
		BackgroundTransparency = 0.4,
		Selectable = false,
		Parent = display,
	}, function()
		self:Close()
	end)
end

function PhoneController.Open(self: any, app: string?)
	if not self.State.Profile then
		return
	end
	self.IsOpen = true
	self._body.Visible = true
	self.UI:SetMenu("Phone", true)
	self.Animation.PhoneOut = true
	Kit.tween(self._body, Theme.Smooth, { Position = UDim2.new(1, -40, 1, -16) })
	if app then
		self:OpenApp(app)
	else
		self:Home()
	end
end

function PhoneController.Close(self: any)
	if not self.IsOpen then
		return
	end
	self.IsOpen = false
	self.Animation.PhoneOut = false
	self.UI:SetMenu("Phone", false)
	Kit.tween(self._body, Theme.Smooth, { Position = UDim2.new(1, -40, 1, 760) })
	task.delay(0.35, function()
		if not self.IsOpen then
			self._body.Visible = false
		end
	end)
end

function PhoneController._clear(self: any)
	for _, child in self._page:GetChildren() do
		if child:IsA("GuiObject") then
			child:Destroy()
		end
	end
end

function PhoneController.Home(self: any)
	self.App = nil
	self:_clear()
	self._title.Text = "جوال فهد"
	self._page.CanvasPosition = Vector2.zero
	local grid = Kit.clear(
		{ Size = UDim2.new(1, 0, 0, 0), AutomaticSize = Enum.AutomaticSize.Y, Parent = self._page },
		{
			Kit.new("UIGridLayout", {
				CellSize = UDim2.fromOffset(92, 100),
				CellPadding = UDim2.fromOffset(8, 12),
				SortOrder = Enum.SortOrder.LayoutOrder,
				HorizontalAlignment = Enum.HorizontalAlignment.Right,
				StartCorner = Enum.StartCorner.TopRight,
			}),
		}
	)
	for order, app in PhoneConfig.Apps do
		local cell = Kit.clear({ LayoutOrder = order, Parent = grid })
		Kit.button(app.icon, {
			AnchorPoint = Vector2.new(0.5, 0),
			Position = UDim2.fromScale(0.5, 0),
			Size = UDim2.fromOffset(66, 66),
			TextSize = 30,
			BackgroundColor3 = app.color,
			Parent = cell,
		}, function()
			self:OpenApp(app.id)
		end)
		Kit.text(app.name, 13, {
			Position = UDim2.fromOffset(0, 70),
			Size = UDim2.new(1, 0, 0, 20),
			TextXAlignment = Enum.TextXAlignment.Center,
			Parent = cell,
		})
		if app.id == "Messages" and self._unread and self._unread > 0 then
			Kit.new("TextLabel", {
				Text = Format.arabicDigits(tostring(self._unread)),
				TextSize = 13,
				FontFace = Theme.Bold,
				BackgroundColor3 = Theme.Red,
				Position = UDim2.new(0.5, 18, 0, -4),
				Size = UDim2.fromOffset(24, 22),
				ZIndex = 3,
				Parent = cell,
			}, { Kit.corner(11) })
		end
	end
	if self.Input.Device == "gamepad" then
		Kit.focus(self._page)
	end
end

function PhoneController.OpenApp(self: any, id: string)
	for _, app in PhoneConfig.Apps do
		if app.id == id then
			self.App = id
			self._title.Text = app.name
			self._page.CanvasPosition = Vector2.zero
			self:_refresh()
			if self.Input.Device == "gamepad" then
				Kit.focus(self._page)
			end
			return
		end
	end
	error(`unknown app {id}`)
end

function PhoneController._refresh(self: any)
	if not self.App then
		return
	end
	local at = self._page.CanvasPosition
	self:_clear()
	local module = script.Parent.Parent.UI.Apps:FindFirstChild(self.App);
	(require :: any)(module)(self._page, self._context)
	self._page.CanvasPosition = at
end

function PhoneController._badge(self: any, profile: any)
	local unread = 0
	for _, message in profile.phone.messages do
		if not message.read then
			unread += 1
		end
	end
	if unread ~= self._unread then
		self._unread = unread
		if self.IsOpen and not self.App then
			self:Home()
		end
	end
end

function PhoneController._event(self: any, data: any)
	if data.kind == "message" then
		self.UI:Toast(`{data.from}: {data.text}`, "info")
	elseif data.kind == "news" then
		self.UI:Toast(`عاجل: {data.title}`, "info")
	elseif data.kind == "alarm" then
		self.Audio:Loop("alarm", "alarm_phone", true)
		self._alarm = (self._alarm or 0) + 1
		local token = self._alarm
		self.UI:Toast(
			if data.text then `المنبه: {data.text}` else `المنبه: {Format.clock(data.hour)}`,
			"info"
		)
		task.delay(if data.text then 60 else 9, function()
			if self._alarm == token then
				self.Audio:Loop("alarm", "alarm_phone", false)
			end
		end)
	elseif data.kind == "alarm_off" then
		self._alarm = (self._alarm or 0) + 1
		self.Audio:Loop("alarm", "alarm_phone", false)
	end
end

function PhoneController._call(self: any, data: any)
	if self._callCard then
		self._callCard:Destroy()
		self._callCard = nil
	end
	self.Audio:Loop("ringtone", "ringtone", data.state == "ringing")
	self.UI:SetMenu("Call", data.state == "ringing")
	self.Animation.PhoneOut = data.state ~= "ended" or self.IsOpen
	if data.state == "ended" then
		return
	end
	if data.state == "ringing" then
		self:Close()
		self.Animation.PhoneOut = true
	end
	local card = Kit.frame({
		AnchorPoint = Vector2.new(0.5, 0),
		Position = UDim2.new(0.5, 0, 0, 70),
		Size = UDim2.fromOffset(360, 0),
		AutomaticSize = Enum.AutomaticSize.Y,
		BackgroundColor3 = Theme.Background,
		BackgroundTransparency = 0.08,
		Parent = self._screen,
	}, { Kit.corner(20), Kit.pad(20, 16), Kit.list(10), Kit.stroke(Theme.Green, 1) })
	Kit.scale(card)
	self._callCard = card
	Kit.text(
		data.from,
		24,
		{
			FontFace = Theme.Heavy,
			TextXAlignment = Enum.TextXAlignment.Center,
			LayoutOrder = 1,
			Parent = card,
		}
	)
	Kit.text(if data.state == "ringing" then "يتصل بك..." else "على الخط", 15, {
		TextColor3 = Theme.Muted,
		TextXAlignment = Enum.TextXAlignment.Center,
		LayoutOrder = 2,
		Parent = card,
	})
	if data.state == "ringing" then
		local row = Kit.clear(
			{ Size = UDim2.new(1, 0, 0, 50), LayoutOrder = 3, Parent = card },
			{ Kit.list(14, true) }
		)
		Kit.button("رد", {
			Size = UDim2.new(0.5, -7, 1, 0),
			BackgroundColor3 = Color3.fromRGB(38, 140, 76),
			LayoutOrder = 2,
			Parent = row,
		}, function()
			Net.Event("PhoneAction"):FireServer("call_answer", true)
		end)
		Kit.button("رفض", {
			Size = UDim2.new(0.5, -7, 1, 0),
			BackgroundColor3 = Color3.fromRGB(168, 48, 40),
			LayoutOrder = 1,
			Parent = row,
		}, function()
			Net.Event("PhoneAction"):FireServer("call_answer", false)
		end)
		if self.Input.Device == "gamepad" then
			Kit.focus(card)
		end
	end
end

------------------------------------------------------------------------ الكاميرا
local function placeName(position: Vector3): string
	local best, distance = "حي الحزم", 260
	for _, place in MapData.Places do
		local d = (Spots.Get(place.spot).Position - position).Magnitude
		if d < distance then
			best, distance = place.name, d
		end
	end
	return best
end

function PhoneController.OpenViewfinder(self: any)
	self:Close()
	self.UI:SetHudVisible(false)
	self.UI:SetMenu("Viewfinder", false)
	self.Animation.PhoneOut = true
	local screen = Kit.screen("Viewfinder", 33, true)
	Kit.frame({
		AnchorPoint = Vector2.new(0.5, 0.5),
		Position = UDim2.fromScale(0.5, 0.5),
		Size = UDim2.fromScale(0.72, 0.76),
		BackgroundTransparency = 1,
		Parent = screen,
	}, { Kit.stroke(Theme.Text, 2, 0.2) })
	Kit.text(`صوّر: {self.Input:Hint("Interact")} · خروج: {self.Input:Hint("Phone")}`, 16, {
		AnchorPoint = Vector2.new(0.5, 1),
		Position = UDim2.fromScale(0.5, 0.96),
		Size = UDim2.fromScale(0.6, 0),
		TextXAlignment = Enum.TextXAlignment.Center,
		Visible = self.Input.Device ~= "touch", -- على اللمس أزرار "صوّر" و"خروج" ظاهرة
		Parent = screen,
	})
	local flash = Kit.frame({
		Size = UDim2.fromScale(1, 1),
		BackgroundColor3 = Color3.new(1, 1, 1),
		BackgroundTransparency = 1,
		Parent = screen,
	})
	self.Input:SetFlag("viewfinder", true)
	self._viewfinder = true
	local connection: any
	connection = self.Input.Pressed:Connect(function(action)
		if action == "Interact" then
			local frame = workspace.CurrentCamera.CFrame
			flash.BackgroundTransparency = 0.1
			Kit.tween(flash, TweenInfo.new(0.5), { BackgroundTransparency = 1 })
			Net.Event("PhoneAction"):FireServer("photo", { frame = frame, place = placeName(frame.Position) })
			self.UI:Toast("انحفظت الصورة", "good")
		elseif action == "Phone" then
			connection:Disconnect()
			screen:Destroy()
			self.Animation.PhoneOut = self.IsOpen
			self.Input:SetFlag("viewfinder", false)
			task.defer(function()
				self._viewfinder = false
			end)
			self.UI:SetHudVisible(true)
		end
	end)
end

-- يرجع بالنظر لمكان اللقطة ست ثواني.
function PhoneController.ShowPhoto(self: any, photo: any)
	self:Close()
	local position = Vector3.new(photo.x, photo.y, photo.z)
	local frame = CFrame.lookAt(position, position + Vector3.new(photo.lx, photo.ly, photo.lz))
	local screen = Kit.screen("Photo", 33, true)
	Kit.frame(
		{ Size = UDim2.fromScale(1, 1), BackgroundTransparency = 1, Parent = screen },
		{ Kit.stroke(Theme.Text, 26, 0) }
	)
	Kit.text(`{photo.place} · {Format.arabicDigits(`يوم {photo.day}`)}`, 20, {
		AnchorPoint = Vector2.new(0.5, 1),
		Position = UDim2.fromScale(0.5, 0.95),
		Size = UDim2.fromScale(0.6, 0),
		TextXAlignment = Enum.TextXAlignment.Center,
		Parent = screen,
	})
	local override = function(): (CFrame, number)
		return frame, 60
	end
	self.Camera.Override = override
	self.UI:SetHudVisible(false)
	task.delay(6, function()
		screen:Destroy()
		if self.Camera.Override == override then
			self.Camera.Override = nil
			self.UI:SetHudVisible(true)
		end
	end)
end

return PhoneController
