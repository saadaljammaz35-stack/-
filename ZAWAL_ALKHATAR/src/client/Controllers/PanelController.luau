--!strict
-- ألواح المكان: الدولاب، المتجر، معرض السيارات، رسالة، وحفل الترقية.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.UI.Kit)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local Rows = require(script.Parent.Parent.UI.Rows)
local Theme = require(script.Parent.Parent.UI.Theme)
local VehicleConfig = require(ReplicatedStorage.Shared.Config.VehicleConfig)

local PanelController = {
	Name = "PanelController",
	Dependencies = {
		"StateController",
		"InputController",
		"UIController",
		"AudioController",
		"PhoneController",
	},
}

local CAR_COLORS = {
	Color3.fromRGB(236, 236, 232),
	Color3.fromRGB(196, 184, 160),
	Color3.fromRGB(34, 36, 40),
	Color3.fromRGB(120, 124, 130),
	Color3.fromRGB(150, 24, 28),
	Color3.fromRGB(30, 56, 104),
	Color3.fromRGB(44, 74, 56),
}
local OUTFITS = {
	{ "military", "البدلة العسكرية", "للدوام والمناوبات" },
	{ "thobe", "ثوب وشماغ", "للمناسبات والحي" },
	{ "sport", "رياضي", "للحديقة والملعب" },
	{ "sleep", "ملابس البيت", "للراحة والنوم" },
}
local SHOPS = {
	grocery = { title = "البقالة", items = { "water", "tamr", "gahwa", "medkit" } },
	restaurant = { title = "مطعم الديرة", items = { "kabsa", "shawarma", "gahwa", "water" } },
}

function PanelController.Init(self: any, context: any)
	local services = context.Services
	self.State, self.Input, self.UI, self.Phone =
		services.StateController, services.InputController, services.UIController, services.PhoneController
end

function PanelController.Start(self: any)
	Net.Event("ShowPanel").OnClientEvent:Connect(function(data)
		self:Open(data)
	end)
	Net.Event("Ceremony").OnClientEvent:Connect(function(data)
		self:Ceremony(data)
	end)
	self.Input.Pressed:Connect(function(action)
		if action == "Back" and self._screen then
			self:Close()
		end
	end)
end

function PanelController.Close(self: any)
	if self._screen then
		self._screen:Destroy()
		self._screen = nil
		self.UI:SetMenu("Panel", false)
	end
end

function PanelController._frame(self: any, title: string, width: number): ScrollingFrame
	self:Close()
	local screen = Kit.screen("Panel", 32, true)
	self._screen = screen
	self.UI:SetMenu("Panel", true)
	local panel = Kit.frame({
		AnchorPoint = Vector2.new(0.5, 0.5),
		Position = UDim2.fromScale(0.5, 0.5),
		Size = UDim2.fromOffset(width, 540),
		BackgroundColor3 = Theme.Background,
		BackgroundTransparency = 0.06,
		Parent = screen,
	}, { Kit.corner(20), Kit.stroke(Theme.Sand, 1, 0.5) })
	Kit.scale(panel, Vector2.new(width + 100, 620))
	Kit.text(title, 24, {
		FontFace = Theme.Heavy,
		Position = UDim2.fromOffset(90, 16),
		Size = UDim2.new(1, -114, 0, 34),
		Parent = panel,
	})
	Kit.button(
		"✕",
		{ Position = UDim2.fromOffset(18, 16), Size = UDim2.fromOffset(42, 36), Parent = panel },
		function()
			self:Close()
		end
	)
	return Kit.scroll(
		{ Position = UDim2.fromOffset(20, 66), Size = UDim2.new(1, -40, 1, -84), Parent = panel },
		8
	)
end

function PanelController.Open(self: any, data: any)
	if data.panel == "Phone" then
		self.Phone:Open()
	elseif data.panel == "Letter" then
		self:_letter(data)
	elseif data.panel == "Wardrobe" then
		self:_wardrobe(data.instance)
	elseif data.panel == "Shop" then
		self:_shop(data)
	elseif data.panel == "Dealer" then
		self:_dealer()
	end
	if self._screen and self.Input.Device == "gamepad" then
		Kit.focus(self._screen)
	end
end

function PanelController._letter(self: any, data: any)
	local page = self:_frame(data.title, 560)
	Kit.text(data.text, 21, { TextColor3 = Theme.Text, LineHeight = 1.4, Parent = page })
end

function PanelController._wardrobe(self: any, instance: Instance)
	local page = self:_frame("الدولاب", 440)
	local current = self.State.Profile.outfit
	for order, outfit in OUTFITS do
		local card = Rows.item(
			page,
			order,
			outfit[2],
			outfit[3],
			if current == outfit[1] then "لابسها" else nil,
			Theme.Green
		)
		Kit.button("البس", { Size = UDim2.new(1, 0, 0, 38), LayoutOrder = 3, Parent = card }, function()
			Net.Event("Interact"):FireServer(instance, outfit[1])
			self:Close()
		end)
	end
end

function PanelController._shop(self: any, data: any)
	local shop: any = (SHOPS :: any)[data.shop] or SHOPS.grocery
	local page = self:_frame(shop.title, 460)
	for order, id in shop.items do
		for _, item in EconomyConfig.Shop do
			if item.id == id then
				local card = Rows.item(
					page,
					order,
					item.name,
					if item.hunger + item.energy > 0
						then Format.arabicDigits(`الأكل +{item.hunger} · الطاقة +{item.energy}`)
						else "تحتاجها في مهام الإنقاذ",
					Format.money(item.price)
				)
				Kit.button(
					"اشترِ",
					{ Size = UDim2.new(1, 0, 0, 38), LayoutOrder = 3, Parent = card },
					function()
						Net.Event("Interact"):FireServer(data.instance, item.id)
					end
				)
			end
		end
	end
	Kit.text(
		"اللي تشتريه تلقاه في تطبيق الشنطة بالجوال",
		13,
		{ TextColor3 = Theme.Muted, LayoutOrder = 20, Parent = page }
	)
end

function PanelController._dealer(self: any)
	local page = self:_frame("معرض السيارات", 620)
	Kit.text(
		`رصيدك: {Format.money(self.State.Profile.money)}`,
		17,
		{ TextColor3 = Theme.Sand, FontFace = Theme.Bold, LayoutOrder = 0, Parent = page }
	)
	local list: { any } = {}
	for _, spec in VehicleConfig :: any do
		if spec.forSale then
			table.insert(list, spec)
		end
	end
	table.sort(list, function(a: any, b: any)
		return a.price < b.price
	end)
	for order, spec in list do
		local card = Rows.item(
			page,
			order,
			spec.name,
			Format.arabicDigits(
				`{spec.class} · {spec.topSpeedKmh} كم/س · ٠-١٠٠ في {spec.zeroToHundred} ث · {spec.seats} مقاعد · تانكي {spec.tank} لتر`
			),
			Format.money(spec.price)
		)
		local color = 1
		local row = Kit.clear(
			{ Size = UDim2.new(1, 0, 0, 38), LayoutOrder = 3, Parent = card },
			{ Kit.list(8, true) }
		)
		local swatches: { Frame } = {}
		for index, swatch in CAR_COLORS do
			local button = Kit.button("", {
				Size = UDim2.fromOffset(36, 36),
				BackgroundColor3 = swatch,
				LayoutOrder = -index,
				Parent = row,
			}, function()
				color = index
				for i, other in swatches do
					(other :: any).UIStroke.Thickness = if i == index then 3 else 0
				end
			end)
			Kit.stroke(Theme.Sand, if index == 1 then 3 else 0, 0).Parent = button
			swatches[index] = button :: any
		end
		self.Phone._context.Confirm(
			card,
			4,
			"اشترِ",
			`أكد الشراء: {Format.money(spec.price)}`,
			function()
				Net.Event("PhoneAction"):FireServer("car_buy", { model = spec.id, color = color })
				self:Close()
			end
		)
	end
end

-- حفل الترقية: شرائط ذهبية تنزل ثم الرتبة والراتب.
function PanelController.Ceremony(self: any, data: any)
	local screen = Kit.screen("Ceremony", 45, true)
	local card = Kit.clear({
		AnchorPoint = Vector2.new(0.5, 0.5),
		Position = UDim2.fromScale(0.5, 0.36),
		Size = UDim2.fromOffset(620, 300),
		Parent = screen,
	}, { Kit.list(10) })
	Kit.scale(card)
	local badge = Kit.frame({
		Size = UDim2.fromOffset(120, 130),
		BackgroundColor3 = Color3.fromRGB(62, 66, 42),
		LayoutOrder = 1,
		Parent = card,
	}, { Kit.corner(14), Kit.stroke(Theme.Sand, 3, 0) })
	for index = 1, data.chevrons do
		for _, side in { -1, 1 } do
			Kit.frame({
				AnchorPoint = Vector2.new(0.5, 0.5),
				Position = UDim2.new(0.5, side * 20, 0, 18 + index * 22),
				Size = UDim2.fromOffset(46, 9),
				Rotation = side * 24,
				BackgroundColor3 = Color3.fromRGB(222, 182, 92),
				Parent = badge,
			}, { Kit.corner(2) })
		end
	end
	Kit.text(data.rank, 48, {
		FontFace = Theme.Heavy,
		TextXAlignment = Enum.TextXAlignment.Center,
		TextColor3 = Theme.Sand,
		LayoutOrder = 2,
		TextStrokeTransparency = 0.5,
		Parent = card,
	})
	Kit.text(data.text or "", 22, {
		TextXAlignment = Enum.TextXAlignment.Center,
		LayoutOrder = 3,
		TextStrokeTransparency = 0.5,
		Parent = card,
	})
	Kit.text(`الراتب: {Format.money(data.salary)}`, 18, {
		TextXAlignment = Enum.TextXAlignment.Center,
		LayoutOrder = 4,
		TextStrokeTransparency = 0.5,
		Parent = card,
	})
	for index = 1, 36 do
		local strip = Kit.frame({
			Position = UDim2.new((index * 37 % 100) / 100, 0, -0.05, 0),
			Size = UDim2.fromOffset(7, 16),
			Rotation = index * 47,
			BackgroundColor3 = if index % 3 == 0
				then Theme.Green
				elseif index % 3 == 1 then Theme.Sand
				else Theme.Text,
			Parent = screen,
		})
		Kit.tween(
			strip,
			TweenInfo.new(
				3 + index % 7 * 0.4,
				Enum.EasingStyle.Sine,
				Enum.EasingDirection.In,
				0,
				false,
				index % 9 * 0.12
			),
			{
				Position = UDim2.new((index * 37 % 100) / 100, (index % 5 - 2) * 40, 1.1, 0),
				Rotation = index * 47 + 420,
			}
		)
	end
	task.delay(7, function()
		screen:Destroy()
	end)
end

return PanelController
