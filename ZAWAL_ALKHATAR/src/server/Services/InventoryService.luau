--!strict
-- الأغراض: مفاتيح، أكل، أدوات. الأكل يغير الجوع والطاقة.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)

local InventoryService = { Name = "InventoryService", Dependencies = { "DataService" } }

InventoryService.Names = {
	car_keys = "مفاتيح السيارة",
	office_key = "مفتاح مكتب أبوي",
	father_letter = "رسالة أبوي",
	father_badge = "شارة أبوي",
	shield_part = "قطعة شبكة الدرع",
} :: { [string]: string }
InventoryService.Meals = {
	home_meal = { name = "أكل البيت", hunger = 38, energy = 6 },
	breakfast = { name = "فطور أمي", hunger = 45, energy = 12 },
	coffee = { name = "قهوة", hunger = 2, energy = 24 },
} :: { [string]: any }

function InventoryService.Init(self: any, context: any)
	self.Data = context.Services.DataService
	for _, item in EconomyConfig.Shop do
		InventoryService.Names[item.id] = item.name
	end
end

function InventoryService.Has(self: any, player: Player, item: string): boolean
	local profile = self.Data:Get(player)
	return profile ~= nil and (profile.inventory[item] or 0) > 0
end

function InventoryService.Add(self: any, player: Player, item: string, count: number?)
	local profile = self.Data:Get(player)
	profile.inventory[item] = (profile.inventory[item] or 0) + (count or 1)
	self.Data:Touch(player)
end

function InventoryService.Remove(self: any, player: Player, item: string, count: number?): boolean
	local profile = self.Data:Get(player)
	local have = profile.inventory[item] or 0
	local need = count or 1
	if have < need then
		return false
	end
	profile.inventory[item] = if have > need then have - need else nil
	self.Data:Touch(player)
	return true
end

function InventoryService.Feed(self: any, player: Player, hunger: number, energy: number)
	local needs = self.Data:Get(player).needs
	needs.hunger = math.clamp(needs.hunger + hunger, 0, 100)
	needs.energy = math.clamp(needs.energy + energy, 0, 100)
	self.Data:Touch(player)
end

-- يأكل غرضًا من الشنطة.
function InventoryService.Consume(self: any, player: Player, item: string): boolean
	for _, entry in EconomyConfig.Shop do
		if entry.id == item and (entry.hunger > 0 or entry.energy > 0) and self:Remove(player, item) then
			self:Feed(player, entry.hunger, entry.energy)
			self.Data:Notify(player, `بالعافية: {entry.name}`, "good")
			return true
		end
	end
	return false
end

return InventoryService
