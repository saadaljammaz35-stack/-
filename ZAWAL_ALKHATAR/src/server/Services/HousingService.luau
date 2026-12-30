--!strict
-- السكن: شراء، سكن أو تأجير، أثاث يظهر في الصالة، والنوم.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Builder = require(ReplicatedStorage.WorldGen.Builder)
local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)
local Furniture = require(ReplicatedStorage.WorldGen.Interiors.Furniture)
local HousingConfig = require(ReplicatedStorage.Shared.Config.HousingConfig)
local MapData = require(ReplicatedStorage.Shared.Config.MapData)
local PalmTreeGenerator = require(ReplicatedStorage.WorldGen.Environment.PalmTreeGenerator)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local Spots = require(ReplicatedStorage.Shared.Utilities.Spots)

local HousingService = {
	Name = "HousingService",
	Dependencies = {
		"DataService",
		"PlayerService",
		"TimeService",
		"InteractionService",
		"EconomyService",
		"PhoneService",
		"EmergencyService",
		"InventoryService",
	},
}

local RENT_SHARE = 0.012 -- دخل الإيجار مع كل راتب كنسبة من قيمة العقار

function HousingService.Init(self: any, context: any)
	local services = context.Services
	self.Data, self.Players, self.Time, self.Interaction =
		services.DataService, services.PlayerService, services.TimeService, services.InteractionService
	self.Economy, self.Phone, self.Emergency, self.Inventory =
		services.EconomyService, services.PhoneService, services.EmergencyService, services.InventoryService
	self._sleeping = {} :: { [Player]: boolean }
end

function HousingService.Find(self: any, id: any): any
	for _, home in HousingConfig do
		if home.id == id then
			return home
		end
	end
	return nil
end

function HousingService.Start(self: any)
	self.Interaction:Register("Sleep", function(player)
		return self:Sleep(player)
	end)
	self.Interaction:Register("OwnedHome", function(player, door)
		local id = door:GetAttribute("HomeId")
		if table.find(self.Data:Get(player).homes.owned, id) then
			return self:Sleep(player)
		end
		self.Data:Notify(player, "البيت معروض للبيع في تطبيق العقارات")
		return false
	end)
	-- المتجر: بدون غرض يفتح القائمة، ومع غرض يشتري. المسافة يتحقق منها InteractionService.
	self.Interaction:Register("OpenShop", function(player, counter, item)
		if type(item) == "string" then
			return self.Economy:BuyItem(player, item)
		end
		Net.Event("ShowPanel")
			:FireClient(player, { panel = "Shop", shop = counter:GetAttribute("Shop"), instance = counter })
		return true
	end)
	self.Interaction:Register("ShopBuy", function(player, shelf)
		return self.Economy:BuyItem(player, shelf:GetAttribute("Item"))
	end)
	self.Phone:Register("item_use", function(player, item)
		if type(item) == "string" then
			self.Inventory:Consume(player, item)
		end
	end)
	self.Phone:Register("home_buy", function(player, payload)
		self:Buy(player, payload)
	end)
	self.Phone:Register("home_live", function(player, payload)
		local profile = self.Data:Get(player)
		if table.find(profile.homes.owned, payload) then
			profile.homes.current = payload
			self.Data:Touch(player)
			self.Data:Notify(
				player,
				`صرت تسكن في {self:Find(payload).name}. باقي عقاراتك تتأجر تلقائيًا`,
				"good"
			)
		end
	end)
	self.Phone:Register("furniture_buy", function(player, payload)
		self:BuyFurniture(player, payload)
	end)
	self.Time.DayPassed:Connect(function(day)
		for player, profile in self.Data.Profiles do
			if profile.service.lastSalaryDay == day then
				self:_rent(player, profile)
			end
		end
	end)
	-- باب لكل عقار معروض.
	for _, home in HousingConfig do
		if home.forSale then
			local frame = Spots.Upright(home.spot)
			local sign = Instance.new("Part")
			sign.Name = "HomeSign"
			sign.Size = Vector3.new(4, 2.4, 0.3)
			sign.Anchored = true
			sign.CanCollide = false
			sign.Color = Color3.fromRGB(30, 84, 66)
			sign.CFrame = frame * CFrame.new(4, 1.5, 1.2)
			sign:SetAttribute("HomeId", home.id)
			sign:SetAttribute("Action", "OwnedHome")
			sign:SetAttribute("Prompt", home.name)
			sign:AddTag("Interactable")
			Builder.Sign(
				nil,
				sign,
				`{home.name} — تطبيق العقارات`,
				Enum.NormalId.Front,
				Color3.new(1, 1, 1),
				true
			)
			sign.Parent = workspace
		end
	end
end

function HousingService._rent(self: any, player: Player, profile: any)
	for _, id in profile.homes.owned do
		local home = self:Find(id)
		if home and home.price > 0 and id ~= profile.homes.current then
			self.Economy:Add(player, home.price * RENT_SHARE, `إيجار {home.name}`)
		end
	end
end

function HousingService.Buy(self: any, player: Player, id: any): boolean
	local home = self:Find(id)
	local profile = self.Data:Get(player)
	if not home or not home.forSale or table.find(profile.homes.owned, id) then
		return false
	end
	if not self.Economy:Spend(player, home.price, `شراء {home.name}`) then
		return false
	end
	table.insert(profile.homes.owned, id)
	self.Phone:Message(
		player,
		"عقارات الحزم",
		`مبروك عليك {home.name}! تقدر تسكنه أو تخليه للإيجار من التطبيق.`
	)
	self.Data:Touch(player)
	self.Data:Save(player, "home purchase")
	return true
end

function HousingService.BuyFurniture(self: any, player: Player, id: any): boolean
	local profile = self.Data:Get(player)
	for _, item in EconomyConfig.Furniture do
		if item.id == id and profile.homes.furniture[item.slot] ~= id then
			if self.Economy:Spend(player, item.price, `أثاث: {item.name}`) then
				profile.homes.furniture[item.slot] = id
				self:ApplyFurniture(profile)
				self.Data:Notify(player, `وصل {item.name} للبيت`, "good")
				self.Data:Touch(player)
				return true
			end
			return false
		end
	end
	return false
end

-- يبني الأثاث المشترى في صالة بيت العائلة بنفس مولدات الأثاث.
function HousingService.ApplyFurniture(self: any, profile: any)
	local world = workspace:WaitForChild("World")
	local old = world:FindFirstChild("PurchasedFurniture")
	if old then
		old:Destroy()
	end
	local model = Instance.new("Model")
	model.Name = "PurchasedFurniture"
	model.Parent = world
	local b = Builder.new(model, MapData.LotCFrame(MapData.LotById("home")), Builder.context())
	local owned = profile.homes.furniture
	local rgb, M = Color3.fromRGB, Enum.Material
	if owned.LivingTV then
		b:Part(
			"BigScreen",
			Vector3.new(9.4, 5.2, 0.3),
			Vector3.new(4, 7.6, -3.9),
			rgb(12, 12, 14),
			M.Glass,
			{ collide = false }
		)
		b:Part(
			"BigScreenFrame",
			Vector3.new(9.8, 5.6, 0.2),
			Vector3.new(4, 7.6, -4.05),
			rgb(40, 42, 46),
			M.Metal,
			{ collide = false }
		)
	end
	if owned.LivingSofa then
		Furniture.sofa(b, CFrame.new(14.4, 1, 5) * CFrame.Angles(0, math.rad(90), 0), 9, rgb(58, 82, 78))
	end
	if owned.LivingRug then
		b:Part(
			"SaduRug",
			Vector3.new(15, 0.12, 11),
			Vector3.new(4, 1.09, 6),
			rgb(140, 30, 34),
			M.Fabric,
			{ collide = false, shadow = false }
		)
		for index = -3, 3 do
			b:Part(
				"SaduBand",
				Vector3.new(15, 0.14, 0.5),
				Vector3.new(4, 1.1, 6 + index * 1.5),
				if index % 2 == 0 then rgb(24, 22, 22) else rgb(232, 214, 180),
				M.Fabric,
				{ collide = false, shadow = false }
			)
		end
	end
	if owned.LivingPlant then
		for _, x in { -1.4, 16 } do
			Furniture.plant(b, Vector3.new(x, 1, -2.6))
		end
	end
	if owned.CoffeeCorner then
		b:Part("CoffeeBar", Vector3.new(6, 3.4, 1.6), Vector3.new(12.6, 2.7, 16.2), rgb(92, 58, 36), M.Wood)
		b:Part(
			"CoffeeMachine",
			Vector3.new(1.6, 1.8, 1.3),
			Vector3.new(11.4, 5.3, 16.2),
			rgb(180, 184, 188),
			M.Metal
		)
		local cup =
			b:Cylinder("CoffeeCup", 0.6, 0.7, Vector3.new(13.4, 4.8, 16), rgb(240, 236, 226), M.SmoothPlastic)
		b:Interact(cup, "DrinkCoffee", "قهوة من ركنك", {})
	end
end

-- نخلة سالم: تُزرع مرة وتبقى مع الحفظ.
function HousingService.PlantPalm(_self: any)
	local world = workspace:WaitForChild("World")
	if world:FindFirstChild("MemorialPalm") then
		return
	end
	local model = Instance.new("Model")
	model.Name = "MemorialPalm"
	model.Parent = world
	local frame = Spots.Upright("ParkCenter") * CFrame.new(8, -3, -8)
	local b = Builder.new(model, frame, Builder.context())
	PalmTreeGenerator.palm(b, CFrame.identity, 18, 3, 7)
	local plaque = b:Part(
		"Plaque",
		Vector3.new(4, 1.6, 0.4),
		CFrame.new(0, 1.2, -3) * CFrame.Angles(math.rad(-20), 0, 0),
		Color3.fromRGB(196, 170, 110),
		Enum.Material.Marble
	)
	b:Sign(plaque, "نخلة سالم", Enum.NormalId.Front, Color3.fromRGB(40, 32, 20))
end

function HousingService.Sleep(self: any, player: Player, wakeHour: number?): boolean
	if self._sleeping[player] then
		return false
	end
	if
		(require(ReplicatedStorage.Shared.Config.EmergencyConfig).Profile :: any)[self.Emergency:State()].npcReact
	then
		self.Data:Notify(player, "كيف تنام والوضع كذا؟")
		return false
	end
	self._sleeping[player] = true
	Net.Event("Fade"):FireClient(player, { to = 1, seconds = 1, text = "نوم العافية" })
	task.wait(1.2)
	local hours = ((wakeHour or 5.5) - self.Time.Hour) % 24
	self.Time:AdvanceTo(wakeHour or 5.5)
	local profile = self.Data:Get(player)
	if profile then
		profile.needs.energy = math.clamp(profile.needs.energy + 30 + hours * 9, 0, 100)
		profile.needs.hunger = math.max(18, profile.needs.hunger)
		self.Data:Touch(player)
		self.Data:Save(player, "sleep")
	end
	task.wait(0.8)
	if player.Parent then
		Net.Event("Fade"):FireClient(player, { to = 0, seconds = 1.2 })
	end
	self._sleeping[player] = nil
	return true
end

return HousingService
