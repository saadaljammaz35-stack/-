--!strict
-- الترقيات: تتحقق من الشروط، وتقيم حفلًا في ساحة القاعدة بحضور الزملاء.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local PromotionRules = require(ReplicatedStorage.Shared.Utilities.PromotionRules)
local RanksConfig = require(ReplicatedStorage.Shared.Config.RanksConfig)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)

local PromotionService = { Name = "PromotionService", Dependencies = { "DataService", "PlayerService", "EconomyService", "PhoneService", "NPCService", "VehicleService" } }

PromotionService.Medals = {
	graduation = "وسام التخرج", steadfast = "وسام الثبات", rescue = "وسام الإنقاذ", shield = "وسام درع الصحراء", loyalty = "وسام الوفاء", service = "وسام الخدمة الطويلة",
} :: { [string]: string }

function PromotionService.Init(self: any, context: any)
	local services = context.Services
	self.Data, self.Players, self.Economy, self.Phone, self.NPCs, self.Vehicles = services.DataService, services.PlayerService, services.EconomyService, services.PhoneService, services.NPCService, services.VehicleService
	self.Promoted = Signal.new()
	self._offered = {} :: { [Player]: number }
	self._busy = {} :: { [Player]: boolean }
end

function PromotionService.Start(self: any)
	self.Economy.Changed:Connect(function(player)
		self:_offer(player)
	end)
	self.Phone:Register("promotion_attend", function(player)
		local ready = PromotionRules.evaluate(self.Data:Get(player))
		if ready and not self._busy[player] and self:CanInterrupt(player) then
			self:Ceremony(player)
		elseif not ready then
			self.Data:Notify(player, "باقي عليك شروط، شفها في منصة درع")
		else
			self.Data:Notify(player, "خلّص اللي بيدك أول، والحفل ينتظرك")
		end
	end)
end

-- القصة تستبدل هذه الدالة حتى لا يقطع الحفل مشهدًا أو مهمة دفاع.
function PromotionService.CanInterrupt(self: any, _player: Player): boolean
	return true
end

function PromotionService._offer(self: any, player: Player)
	local profile = self.Data:Get(player)
	if not profile or self._offered[player] == profile.rank then
		return
	end
	if PromotionRules.evaluate(profile) then
		self._offered[player] = profile.rank
		self.Phone:Message(player, "منصة درع", `استوفيت شروط الترقية إلى {RanksConfig[profile.rank + 1].name}. افتح منصة درع واحضر حفل التكريم.`)
	end
end

-- يضبط الرتبة مباشرة ويعرض بطاقة التكريم. تستخدمه القصة داخل مشاهدها.
function PromotionService.SetRank(self: any, player: Player, rank: number, text: string?)
	local profile = self.Data:Get(player)
	assert(RanksConfig[rank], "unknown rank")
	local previous = profile.rank
	profile.rank = rank
	if profile.outfit == "military" then
		self.Players:SetOutfit(player, "military")
	end
	Net.Event("Ceremony"):FireClient(player, { rank = RanksConfig[rank].name, chevrons = RanksConfig[rank].chevrons, salary = RanksConfig[rank].salary, text = text })
	self.Data:Touch(player)
	self.Promoted:Fire(player, rank, previous)
end

function PromotionService.AwardMedal(self: any, player: Player, id: string)
	assert(PromotionService.Medals[id], `unknown medal {id}`)
	local profile = self.Data:Get(player)
	if not table.find(profile.medals, id) then
		table.insert(profile.medals, id)
		self.Data:Notify(player, `حصلت على {PromotionService.Medals[id]}`, "good")
		self.Data:Touch(player)
	end
end

function PromotionService.Fade(self: any, player: Player, to: number, seconds: number)
	Net.Event("Fade"):FireClient(player, { to = to, seconds = seconds })
	task.wait(seconds)
end

function PromotionService.Ceremony(self: any, player: Player)
	self._busy[player] = true
	local profile = self.Data:Get(player)
	local root = self.Players:Root(player)
	local back = root and root.CFrame
	local outfit = profile.outfit
	self:Fade(player, 1, 0.8)
	self.Players:SetOutfit(player, "military")
	self.Players:Teleport(player, "ParadePlayer")
	self.NPCs:Cast("ceremony_commander", "majid", "ParadeCommander", "Idle", { rank = 7 })
	for index = 1, 12 do
		self.NPCs:Cast(`ceremony_soldier{index}`, "soldier", `ParadeSoldier{index}`, "Idle", { rank = 1 })
	end
	task.wait(0.6)
	self:Fade(player, 0, 0.8)
	self:SetRank(player, profile.rank + 1, "تقديرًا لانضباطك وإخلاصك")
	self.Economy:Add(player, RanksConfig[profile.rank].salary * 0.25, "مكافأة الترقية")
	if profile.service.shifts >= EconomyConfig.Retirement.MinimumShifts then
		self:AwardMedal(player, "service")
	end
	task.wait(9)
	if player.Parent then
		self:Fade(player, 1, 0.8)
		self.Players:SetOutfit(player, outfit)
		if back then
			self.Players:Teleport(player, back)
		end
		self:Fade(player, 0, 0.8)
	end
	self.NPCs:Uncast("ceremony_commander")
	for index = 1, 12 do
		self.NPCs:Uncast(`ceremony_soldier{index}`)
	end
	self._busy[player] = nil
	if player.Parent then
		self.Data:Save(player, "promotion")
	end
end

return PromotionService
