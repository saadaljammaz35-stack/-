--!strict
-- الطبقات المشتركة: الشاشة الرئيسية، HUD، التعتيم، الإشعارات، والقوائم المفتوحة.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local UserInputService = game:GetService("UserInputService")

local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local GameConfig = require(ReplicatedStorage.Shared.Config.GameConfig)
local Kit = require(script.Parent.Parent.UI.Kit)
local MapData = require(ReplicatedStorage.Shared.Config.MapData)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local RanksConfig = require(ReplicatedStorage.Shared.Config.RanksConfig)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local Theme = require(script.Parent.Parent.UI.Theme)

local UIController = { Name = "UIController", Dependencies = { "StateController", "InputController" } }

function UIController.Init(self: any, context: any)
	self.State, self.Input = context.Services.StateController, context.Services.InputController
	self.MenusChanged = Signal.new()
	self.Began = Signal.new()
	self.Menus = {} :: { [string]: boolean }
	self.Playing = false
	self.Objectives = {} :: { [string]: any }
	self._hud = Kit.screen("HUD", 10)
	self._over = Kit.screen("Overlay", 60, true)
	self._fade = Kit.frame({
		Name = "Fade",
		Size = UDim2.fromScale(1, 1),
		BackgroundColor3 = Color3.new(0, 0, 0),
		ZIndex = 1,
		Parent = self._over,
	})
	self._fadeText = Kit.text("زوال الخطر", 34, {
		Position = UDim2.fromScale(0.1, 0.44),
		Size = UDim2.fromScale(0.8, 0.12),
		TextXAlignment = Enum.TextXAlignment.Center,
		FontFace = Theme.Heavy,
		ZIndex = 2,
		Parent = self._fade,
	})
end

function UIController.Start(self: any)
	self:_buildHud()
	Net.Event("Fade").OnClientEvent:Connect(function(data)
		self:Fade(data.to, data.seconds, if data.subtext then `{data.text}\n{data.subtext}` else data.text)
	end)
	Net.Event("Notify").OnClientEvent:Connect(function(data)
		self:Toast(data.text, data.kind)
	end)
	Net.Event("ObjectiveUpdate").OnClientEvent:Connect(function(data)
		self:_objective(data)
	end)
	Net.Event("StoryEvent").OnClientEvent:Connect(function(data)
		self:_story(data)
	end)
	self.State:Observe(function(profile, previous)
		self:_profile(profile, previous)
	end)
	workspace:GetAttributeChangedSignal("Clock"):Connect(function()
		self:_clock()
	end)
end

-- القوائم: تحرر الماوس وتوقف النظر.
function UIController.SetMenu(self: any, name: string, open: boolean)
	self.Menus[name] = if open then true else nil
	self.Input:SetFlag("menu", self:AnyMenu())
	self.MenusChanged:Fire(self:AnyMenu())
	if not open and not self:AnyMenu() then
		Kit.unfocus()
	end
end

function UIController.AnyMenu(self: any): boolean
	return next(self.Menus) ~= nil
end

function UIController.Fade(self: any, to: number, seconds: number, text: string?)
	self._fadeText.Text = text or ""
	local goal = { BackgroundTransparency = 1 - to }
	if seconds <= 0 then
		self._fade.BackgroundTransparency = 1 - to
		self._fadeText.TextTransparency = 1 - to
	else
		Kit.tween(self._fade, TweenInfo.new(seconds, Enum.EasingStyle.Sine), goal)
		Kit.tween(
			self._fadeText,
			TweenInfo.new(seconds, Enum.EasingStyle.Sine),
			{ TextTransparency = 1 - to }
		)
	end
end

local KIND_COLORS = { good = Theme.Green, bad = Theme.Red, info = Theme.Sand }

function UIController.Toast(self: any, text: string, kind: string?)
	local color: Color3 = (KIND_COLORS :: any)[kind or "info"] or Theme.Sand
	local card = Kit.frame({
		Name = "Toast",
		Size = UDim2.new(1, 0, 0, 0),
		AutomaticSize = Enum.AutomaticSize.Y,
		BackgroundTransparency = 0.12,
		LayoutOrder = -math.floor(os.clock() * 10),
		Parent = self._toasts,
	}, { Kit.corner(10), Kit.pad(14, 9), Kit.stroke(color, 1, 0.5) })
	Kit.text(text, 16, { Parent = card })
	local children = self._toasts:GetChildren()
	if #children > 7 then
		for _, child in children do
			if child:IsA("Frame") and child ~= card then
				child:Destroy()
				break
			end
		end
	end
	local onToast: any = self.OnToast
	if onToast then
		onToast(kind)
	end
	task.delay(4.5, function()
		if card.Parent then
			Kit.tween(card, Theme.Smooth, { BackgroundTransparency = 1 })
			task.wait(0.3)
			card:Destroy()
		end
	end)
end

-- التنبيهات تنزل تحت شريط الطوارئ إذا ظهر.
function UIController.SetToastTop(self: any, pixels: number)
	Kit.tween(self._toasts, Theme.Smooth, { Position = UDim2.new(0.5, 0, 0, pixels) })
end

function UIController._buildHud(self: any)
	local hud = self._hud
	-- الهدف: أعلى اليمين
	self._objectives = Kit.clear({
		Name = "Objectives",
		AnchorPoint = Vector2.new(1, 0),
		Position = UDim2.new(1, -20, 0, 20),
		Size = UDim2.new(0, 330, 0, 0),
		AutomaticSize = Enum.AutomaticSize.Y,
		Parent = hud,
	}, {
		Kit.list(8, false, Enum.HorizontalAlignment.Right),
		Kit.new("UISizeConstraint", { MaxSize = Vector2.new(330, 400) }),
	})
	-- الحالة: أعلى اليسار
	local status = Kit.frame({
		Name = "Status",
		Position = UDim2.new(0, 20, 0, 20),
		Size = UDim2.new(0, 214, 0, 0),
		AutomaticSize = Enum.AutomaticSize.Y,
		BackgroundTransparency = 0.25,
		Parent = hud,
	}, { Kit.corner(12), Kit.pad(14, 10), Kit.list(5) })
	self._time = Kit.text("", 20, { FontFace = Theme.Bold, LayoutOrder = 1, Parent = status })
	self._money =
		Kit.text("", 17, { TextColor3 = Theme.Sand, FontFace = Theme.Bold, LayoutOrder = 2, Parent = status })
	self._rank = Kit.text("", 14, { TextColor3 = Theme.Muted, LayoutOrder = 3, Parent = status })
	self._bars = {}
	for index, item in
		{
			{ "hunger", "الأكل", Theme.Amber },
			{ "energy", "الطاقة", Theme.Blue },
			{ "stamina", "النفس", Theme.Green },
		} :: { any }
	do
		local row = Kit.clear({ Size = UDim2.new(1, 0, 0, 14), LayoutOrder = 3 + index, Parent = status })
		Kit.text(item[2], 12, {
			Size = UDim2.new(0, 44, 1, 0),
			AnchorPoint = Vector2.new(1, 0),
			Position = UDim2.fromScale(1, 0),
			TextColor3 = Theme.Muted,
			AutomaticSize = Enum.AutomaticSize.None,
			Parent = row,
		})
		local _, set =
			Kit.bar(row, item[3], { Size = UDim2.new(1, -52, 0, 6), Position = UDim2.new(0, 0, 0.5, -3) })
		self._bars[item[1]] = set
	end
	self._status = status
	Kit.scale(status)
	Kit.scale(self._objectives)
	self._toasts = Kit.clear({
		Name = "Toasts",
		AnchorPoint = Vector2.new(0.5, 0),
		Position = UDim2.new(0.5, 0, 0, 66),
		Size = UDim2.new(0, 360, 0, 0),
		AutomaticSize = Enum.AutomaticSize.Y,
		Parent = self._over,
	}, { Kit.list(6), Kit.new("UISizeConstraint", { MaxSize = Vector2.new(420, 600) }) })
	Kit.scale(self._toasts, Vector2.new(980, 620))
	-- الترجمة المشتركة
	self._subtitle = Kit.text("", 24, {
		Name = "Subtitle",
		AnchorPoint = Vector2.new(0.5, 1),
		Position = UDim2.new(0.5, 0, 0.93, 0),
		Size = UDim2.fromScale(0.76, 0),
		TextXAlignment = Enum.TextXAlignment.Center,
		FontFace = Theme.Bold,
		TextStrokeTransparency = 0.35,
		RichText = true,
		ZIndex = 5,
		Visible = false,
		Parent = self._over,
	})
	self._marker = Kit.frame({
		Name = "Marker",
		AnchorPoint = Vector2.new(0.5, 0.5),
		Size = UDim2.fromOffset(14, 14),
		Rotation = 45,
		BackgroundColor3 = Theme.Sand,
		Visible = false,
		Parent = hud,
	}, { Kit.stroke(Theme.Background, 2, 0) })
	self._markerText = Kit.text("", 14, {
		AnchorPoint = Vector2.new(0.5, 0),
		Size = UDim2.fromOffset(120, 20),
		TextXAlignment = Enum.TextXAlignment.Center,
		FontFace = Theme.Bold,
		TextStrokeTransparency = 0.4,
		Visible = false,
		Parent = hud,
	})
	self._save = Kit.text("يتم الحفظ...", 14, {
		AnchorPoint = Vector2.new(0, 1),
		Position = UDim2.new(0, 24, 1, -20),
		Size = UDim2.fromOffset(160, 22),
		TextXAlignment = Enum.TextXAlignment.Left,
		TextColor3 = Theme.Muted,
		TextTransparency = 1,
		Parent = self._over,
	})
	self._hud.Enabled = false
	self._targets = {} :: { [string]: Vector3 }
	game:GetService("RunService").RenderStepped:Connect(function()
		self:_markers()
	end)
end

function UIController.SetHudVisible(self: any, visible: boolean)
	self._hud.Enabled = visible and self.Playing
end

function UIController.SetStamina(self: any, value: number)
	self._bars.stamina(value)
end

function UIController.Subtitle(self: any, speaker: string?, text: string?)
	local profile = self.State.Profile
	if not text or (profile and not profile.settings.subtitles) then
		self._subtitle.Visible = false
		return
	end
	-- على الجوال: أضيق وأصغر حتى لا تغطي الترجمة أزرار اللمس.
	local touch = UserInputService.TouchEnabled and workspace.CurrentCamera.ViewportSize.Y < 500
	self._subtitle.Size = UDim2.fromScale(if touch then 0.48 else 0.76, 0)
	self._subtitle.Position = UDim2.fromScale(if touch then 0.42 else 0.5, 0.93)
	self._subtitle.TextSize = (if touch then 16 else 24)
		* (if profile then profile.settings.subtitleSize else 1)
	self._subtitle.Text = if speaker then `<font color="#E2BE80">{speaker}</font>: {text}` else text
	self._subtitle.Visible = true
end

function UIController._clock(self: any)
	local clock: number = (workspace:GetAttribute("Clock") or 0) :: any
	self._time.Text =
		`اليوم {Format.arabicDigits(tostring(workspace:GetAttribute("Day") or 1))} · {Format.clock(
			clock
		)}`
end

function UIController._profile(self: any, profile: any, previous: any)
	self._money.Text = Format.money(profile.money)
	local rank: any = RanksConfig[profile.rank]
	self._rank.Text = if profile.service.retired
		then "متقاعد"
		elseif profile.story.flags.graduated then `{rank.name} · خبرة {Format.number(profile.xp)}`
		else "يوم التخرج"
	self._bars.hunger(profile.needs.hunger / 100)
	self._bars.energy(profile.needs.energy / 100)
	if previous and previous.money ~= profile.money then
		self._money.TextColor3 = if profile.money > previous.money then Theme.Green else Theme.Red
		Kit.tween(self._money, TweenInfo.new(1.4), { TextColor3 = Theme.Sand })
	end
end

function UIController._objective(self: any, data: any)
	local card = self._objectives:FindFirstChild(data.slot)
	self.Objectives[data.slot] = if data.done or data.cancelled then nil else data
	if data.done or data.cancelled then
		self._targets[data.slot] = nil
		if card then
			card.Name = "finished"
			if data.done then
				(card :: any).UIStroke.Color = Theme.Green
				Kit.tween(card, TweenInfo.new(1.2), { BackgroundTransparency = 0.6 })
			end
			local finished: Instance = card
			task.delay(1.2, function()
				finished:Destroy()
			end)
		end
		return
	end
	if not card or card:GetAttribute("Id") ~= data.id then
		if card then
			card:Destroy()
		end
		local created = Kit.frame({
			Name = data.slot,
			Size = UDim2.new(1, 0, 0, 0),
			AutomaticSize = Enum.AutomaticSize.Y,
			BackgroundTransparency = 0.2,
			LayoutOrder = if data.slot == "story" then 1 else 2,
			Parent = self._objectives,
		}, {
			Kit.corner(12),
			Kit.pad(16, 12),
			Kit.list(4, false, Enum.HorizontalAlignment.Right),
			Kit.stroke(if data.slot == "story" then Theme.Sand else Theme.Blue, 1, 0.4),
		})
		created:SetAttribute("Id", data.id)
		Kit.text(if data.slot == "story" then "القصة" else "مهمة جانبية", 12, {
			TextColor3 = if data.slot == "story" then Theme.Sand else Theme.Blue,
			LayoutOrder = 1,
			Parent = created,
		})
		Kit.text(data.text, 18, { Name = "Text", FontFace = Theme.Bold, LayoutOrder = 2, Parent = created })
		if data.hint then
			Kit.text(data.hint, 14, { TextColor3 = Theme.Muted, LayoutOrder = 3, Parent = created })
		end
		Kit.text(
			"",
			14,
			{ Name = "Progress", TextColor3 = Theme.Sand, LayoutOrder = 4, Visible = false, Parent = created }
		)
		card = created
	end
	if data.total > 1 then
		local progress = (card :: any).Progress
		progress.Text = Format.arabicDigits(`{data.progress} من {data.total}`)
		progress.Visible = true
	end
	self._targets[data.slot] = data.position
end

-- علامة الهدف على الشاشة مع المسافة بالمتر.
function UIController._markers(self: any)
	local target = self:Target()
	local camera = workspace.CurrentCamera
	local character = Players.LocalPlayer.Character
	local root = character and character:FindFirstChild("HumanoidRootPart") :: BasePart?
	if not target or not root or not self._hud.Enabled then
		self._marker.Visible, self._markerText.Visible = false, false
		return
	end
	local distance = (target - root.Position).Magnitude
	if self._targets.map and distance < 30 then
		self._targets.map = nil
		self:Toast("وصلت", "good")
		return
	end
	local point, onScreen = camera:WorldToViewportPoint(target + Vector3.new(0, 3, 0))
	local size = camera.ViewportSize
	local x, y = point.X :: number, point.Y :: number
	if point.Z < 0 then
		x, y = size.X - x, size.Y
	end
	if not onScreen then
		x, y = math.clamp(x, 76, size.X - 76), math.clamp(y, 90, size.Y - 90)
	end
	local inset: any = game:GetService("GuiService"):GetGuiInset()
	local visible = distance > 7
	self._marker.Visible, self._markerText.Visible = visible, visible
	self._marker.Position = UDim2.fromOffset(x - inset.X, y - inset.Y)
	self._markerText.Position = UDim2.fromOffset(x - inset.X, y - inset.Y + 14)
	self._markerText.Text = Format.distance(distance)
end

function UIController.SetWaypoint(self: any, position: Vector3?)
	self._targets.map = position
end

function UIController.HasWaypoint(self: any): boolean
	return self._targets.map ~= nil
end

function UIController.Target(self: any): Vector3?
	return self._targets.map or self._targets.story or self._targets.side
end

function UIController._story(self: any, data: any)
	if data.kind == "menu" then
		self:_mainMenu(data)
	elseif data.kind == "say" then
		self:Subtitle(data.speaker, data.text)
		self._sayToken = (self._sayToken or 0) + 1
		local token = self._sayToken
		task.delay(data.seconds, function()
			if self._sayToken == token then
				self:Subtitle(nil, nil)
			end
		end)
	elseif data.kind == "chapter" then
		self:Card(`الفصل {Format.arabicDigits(tostring(data.number))}`, data.title, data.subtitle, 5)
	elseif data.kind == "chapter_done" then
		self:Card(
			"اكتمل الفصل",
			data.title,
			if data.next then `الجاي: {data.next}` else "اكتملت القصة",
			5
		)
	elseif data.kind == "card" then
		self:Card("", data.title, data.subtitle, data.seconds)
	elseif data.kind == "ending" then
		self:Card("النهاية", data.title, data.text, 13)
	elseif data.kind == "allclear" then
		self:Card("إعلان", "زوال الخطر", data.text, 7, Theme.Green)
	elseif data.kind == "saving" then
		self._save.TextTransparency = 0
		Kit.tween(
			self._save,
			TweenInfo.new(1.4, Enum.EasingStyle.Quad, Enum.EasingDirection.In, 0, false, 1),
			{ TextTransparency = 1 }
		)
	elseif data.kind == "reset" then
		self:Subtitle(nil, nil)
		table.clear(self.Objectives)
		for slot in self._targets do
			self._targets[slot] = nil
		end
		for _, child in self._objectives:GetChildren() do
			if child:IsA("Frame") then
				child:Destroy()
			end
		end
	end
end

-- بطاقة عنوان وسط الشاشة.
function UIController.Card(
	self: any,
	top: string,
	title: string,
	detail: string?,
	seconds: number,
	color: Color3?
)
	if self._card then
		self._card:Destroy()
	end
	local card = Kit.clear({
		Name = "Card",
		AnchorPoint = Vector2.new(0.5, 0.5),
		Position = UDim2.fromScale(0.5, 0.42),
		Size = UDim2.fromScale(0.7, 0),
		AutomaticSize = Enum.AutomaticSize.Y,
		ZIndex = 6,
		Parent = self._over,
	}, { Kit.list(10) })
	self._card = card
	local labels = {
		Kit.text(top, 18, {
			TextXAlignment = Enum.TextXAlignment.Center,
			TextColor3 = color or Theme.Sand,
			LayoutOrder = 1,
			ZIndex = 6,
			TextTransparency = 1,
			TextStrokeTransparency = 1,
			Parent = card,
		}),
		Kit.text(title, 46, {
			TextXAlignment = Enum.TextXAlignment.Center,
			FontFace = Theme.Heavy,
			LayoutOrder = 2,
			ZIndex = 6,
			TextTransparency = 1,
			TextStrokeTransparency = 1,
			Parent = card,
		}),
		Kit.text(detail or "", 20, {
			TextXAlignment = Enum.TextXAlignment.Center,
			LayoutOrder = 3,
			ZIndex = 6,
			TextTransparency = 1,
			TextStrokeTransparency = 1,
			Parent = card,
		}),
	}
	for index, label in labels do
		Kit.tween(
			label,
			TweenInfo.new(0.7, Enum.EasingStyle.Sine, Enum.EasingDirection.Out, 0, false, index * 0.18),
			{ TextTransparency = 0, TextStrokeTransparency = 0.6 }
		)
	end
	task.delay(seconds, function()
		if self._card == card then
			for _, label in labels do
				Kit.tween(label, TweenInfo.new(0.7), { TextTransparency = 1, TextStrokeTransparency = 1 })
			end
			task.wait(0.8)
			card:Destroy()
		end
	end)
end

-- الشاشة الرئيسية فوق لقطة حية من الحي.
function UIController._mainMenu(self: any, data: any)
	local profile = self.State.Profile
	local continuing = not data.fresh
		and (profile == nil or profile.story.chapter > 1 or profile.story.step > 1)
	local screen = Kit.screen("MainMenu", 50, true)
	self:SetMenu("Main", true)
	local shade = Kit.frame({
		Size = UDim2.fromScale(1, 1),
		BackgroundColor3 = Theme.Background,
		BackgroundTransparency = 0.15,
		Parent = screen,
	}, {
		Kit.new("UIGradient", {
			Transparency = NumberSequence.new({
				NumberSequenceKeypoint.new(0, 0.65),
				NumberSequenceKeypoint.new(1, 0),
			}),
		}),
	})
	local column = Kit.clear({
		AnchorPoint = Vector2.new(1, 0.5),
		Position = UDim2.new(1, -64, 0.5, 0),
		Size = UDim2.new(0, 380, 0, 0),
		AutomaticSize = Enum.AutomaticSize.Y,
		Parent = shade,
	}, {
		Kit.list(14, false, Enum.HorizontalAlignment.Right),
		Kit.new("UISizeConstraint", { MaxSize = Vector2.new(380, 900) }),
	})
	Kit.scale(column)
	Kit.text("زوال الخطر", 62, { FontFace = Theme.Heavy, LayoutOrder = 1, Parent = column })
	Kit.text("قصة من حي الحزم", 20, { TextColor3 = Theme.Sand, LayoutOrder = 2, Parent = column })
	Kit.text(
		if data.finished
			then "أكملت القصة. الحي مفتوح لك."
			elseif continuing then `الفصل {Format.arabicDigits(tostring(data.chapter))}: {data.title}`
			else "ثمانية فصول، قرارات تغيّر النهاية",
		16,
		{ TextColor3 = Theme.Muted, LayoutOrder = 3, Parent = column }
	)
	local function begin()
		if not self.Playing then
			self.Playing = true
			self:Fade(1, 0.5)
			task.wait(0.6)
			screen:Destroy()
			self:SetMenu("Main", false)
			self:SetHudVisible(true)
			self.Began:Fire()
			Net.Event("StoryCommand"):FireServer("begin")
			if not data.host then
				self:Fade(0, 1)
			end
		end
	end
	Kit.button(if continuing then "كمّل" else "ابدأ القصة", {
		BackgroundColor3 = Theme.Sand,
		TextColor3 = Theme.Background,
		TextSize = 20,
		Size = UDim2.new(1, 0, 0, 56),
		LayoutOrder = 4,
		Parent = column,
	}, begin)
	if data.storage == "memory" then
		Kit.text(
			"تجربة داخل Studio: الحفظ مؤقت لهذه الجلسة. فعّل API Services للحفظ الدائم.",
			13,
			{ TextColor3 = Theme.Amber, LayoutOrder = 5, Parent = column }
		)
	end
	Kit.text(
		`كل الأحداث والشخصيات والقاعدة خيالية. الإصدار {GameConfig.Version}`,
		12,
		{ TextColor3 = Theme.Muted, LayoutOrder = 6, Parent = column }
	)
	Kit.text(
		`الشوارع: {MapData.Credit}\n{MapData.BuildingsCredit}`,
		12,
		{ TextColor3 = Theme.Muted, LayoutOrder = 7, Parent = column }
	)
	self:Fade(0, 1.2)
	if UserInputService.GamepadEnabled then
		Kit.focus(column)
	end
end

return UIController
