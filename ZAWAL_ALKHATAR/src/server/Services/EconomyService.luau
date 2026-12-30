--!strict
-- الفلوس على الخادم فقط: راتب، فواتير، مشتريات، وسجل عمليات.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local GameConfig = require(ReplicatedStorage.Shared.Config.GameConfig)
local RanksConfig = require(ReplicatedStorage.Shared.Config.RanksConfig)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)

local EconomyService = {
	Name = "EconomyService",
	Dependencies = { "DataService", "TimeService", "InventoryService", "PhoneService" },
}

function EconomyService.Init(self: any, context: any)
	self.Data = context.Services.DataService
	self.Time = context.Services.TimeService
	self.Inventory = context.Services.InventoryService
	self.Phone = context.Services.PhoneService
	self.Changed = Signal.new()
end

function EconomyService.Start(self: any)
	self.Time.DayPassed:Connect(function(day)
		for player, profile in self.Data.Profiles do
			if day - profile.service.lastSalaryDay >= EconomyConfig.SalaryEveryGameDays then
				self:PaySalary(player)
			end
		end
	end)
end

function EconomyService._record(self: any, profile: any, title: string, amount: number)
	table.insert(profile.transactions, 1, {
		title = title,
		amount = amount,
		balance = profile.money,
		day = self.Time.Day,
		clock = self.Time.Hour,
	})
	while #profile.transactions > EconomyConfig.TransactionHistory do
		table.remove(profile.transactions)
	end
end

function EconomyService.Add(self: any, player: Player, amount: number, title: string)
	local profile = self.Data:Get(player)
	amount = math.floor(amount + 0.5)
	if not profile or amount <= 0 then
		return
	end
	profile.money = math.min(EconomyConfig.MaxMoney, profile.money + amount)
	self:_record(profile, title, amount)
	self.Data:Touch(player)
	self.Changed:Fire(player, amount, title)
end

function EconomyService.CanAfford(self: any, player: Player, amount: number): boolean
	local profile = self.Data:Get(player)
	return profile ~= nil and profile.money >= amount
end

function EconomyService.Spend(self: any, player: Player, amount: number, title: string): boolean
	local profile = self.Data:Get(player)
	amount = math.floor(amount + 0.5)
	if not profile or amount < 0 then
		return false
	end
	if profile.money < amount then
		self.Data:Notify(player, `رصيدك ما يكفي. تحتاج {Format.money(amount)}`, "bad")
		return false
	end
	if amount > 0 then
		profile.money -= amount
		self:_record(profile, title, -amount)
		self.Data:Touch(player)
		self.Changed:Fire(player, -amount, title)
	end
	return true
end

function EconomyService.SalaryOf(self: any, profile: any): number
	local salary = RanksConfig[profile.rank].salary
	return if profile.service.retired
		then math.floor(salary * EconomyConfig.Retirement.PensionShare)
		else salary
end

function EconomyService.PaySalary(self: any, player: Player)
	local profile = self.Data:Get(player)
	profile.service.lastSalaryDay = self.Time.Day
	local salary = self:SalaryOf(profile)
	self:Add(
		player,
		salary,
		if profile.service.retired
			then "راتب التقاعد"
			else `راتب {RanksConfig[profile.rank].name}`
	)
	if not profile.service.retired then
		profile.service.leaveBalance += EconomyConfig.LeaveDaysPerSalary
	end
	local bill = (EconomyConfig.UtilityBill :: any)[profile.homes.current] or 0
	local paid = math.min(bill, profile.money)
	if paid > 0 then
		profile.money -= paid
		self:_record(profile, "فاتورة الكهرباء والماء", -paid)
	end
	self.Phone:Message(
		player,
		"بنك الديرة",
		`تم إيداع راتبك {Format.money(salary)} وخصم الفواتير {Format.money(paid)}. رصيدك الآن {Format.money(
			profile.money
		)}`
	)
	self.Data:Touch(player)
end

function EconomyService.BuyItem(self: any, player: Player, itemId: string): boolean
	for _, item in EconomyConfig.Shop do
		if item.id == itemId then
			if self:Spend(player, item.price, `شراء {item.name}`) then
				self.Inventory:Add(player, item.id)
				self.Data:Notify(player, `اشتريت {item.name}`, "good")
				return true
			end
			return false
		end
	end
	return false
end

-- خبرة وانضباط وسمعة من مكان واحد حتى تبقى الحدود محترمة.
function EconomyService.Reward(
	self: any,
	player: Player,
	reward: {
		money: number?,
		xp: number?,
		discipline: number?,
		reputation: number?,
		title: string?,
	}
)
	local profile = self.Data:Get(player)
	if not profile then
		return
	end
	if reward.money and reward.money > 0 then
		self:Add(player, reward.money, reward.title or "مكافأة")
	end
	profile.xp = math.max(0, profile.xp + (reward.xp or 0))
	local limits = GameConfig.Limits
	profile.discipline =
		math.clamp(profile.discipline + (reward.discipline or 0), limits.Discipline[1], limits.Discipline[2])
	profile.reputation =
		math.clamp(profile.reputation + (reward.reputation or 0), limits.Reputation[1], limits.Reputation[2])
	self.Data:Touch(player)
	self.Changed:Fire(player, reward.money or 0, reward.title or "reward")
end

return EconomyService
