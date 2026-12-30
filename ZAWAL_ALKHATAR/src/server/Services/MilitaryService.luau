--!strict
-- الخدمة العسكرية الخيالية: المناوبات، الإجازات، التقاعد، وبوابات القاعدة.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local RanksConfig = require(ReplicatedStorage.Shared.Config.RanksConfig)
local Spots = require(ReplicatedStorage.Shared.Utilities.Spots)

local MilitaryService = {
	Name = "MilitaryService",
	Dependencies = {
		"DataService",
		"PlayerService",
		"EconomyService",
		"PhoneService",
		"EmergencyService",
		"TimeService",
		"MissionService",
		"WorldStateService",
		"InteractionService",
		"StoryService",
	},
}

local SHIFT_HOURS = 6

function MilitaryService.Init(self: any, context: any)
	local services = context.Services
	self.Data, self.Players, self.Economy, self.Phone, self.Emergency =
		services.DataService,
		services.PlayerService,
		services.EconomyService,
		services.PhoneService,
		services.EmergencyService
	self.Time, self.Missions, self.World, self.Interaction, self.Story =
		services.TimeService,
		services.MissionService,
		services.WorldStateService,
		services.InteractionService,
		services.StoryService
	self._shift = {} :: { [Player]: boolean }
end

function MilitaryService.Start(self: any)
	self.Interaction:Register("DefenseConsole", function(player)
		local expected = self.Interaction.Expected[player]
		if expected and expected.defense_console then
			return true
		end
		self.Data:Notify(
			player,
			"اللوحة جاهزة. ابدأ مناوبة من منصة درع في الجوال"
		)
		return false
	end)
	self.Interaction:Register("ReadLetter", function()
		return true -- القصة تعرض نص الرسالة بعد اكتمال الهدف
	end)
	self.Phone:Register("shift_start", function(player)
		self:Shift(player)
	end)
	self.Phone:Register("leave_request", function(player, payload)
		self:Leave(player, payload)
	end)
	self.Phone:Register("retire", function(player)
		self:Retire(player)
	end)
	task.spawn(function()
		while true do
			task.wait(0.7)
			self:_gates()
		end
	end)
end

-- الحاجز ينفتح لمن يقترب من البوابة ويقفل بعده.
function MilitaryService._gates(self: any)
	local open = false
	local gate = Spots.Get("BaseGate").Position
	for player in self.Data.Profiles do
		local position = self.Players:Position(player)
		if position and (position - gate).Magnitude < 95 then
			open = true
		end
	end
	for index = 1, 2 do
		local barrier = self.World:Find(`base_gate_{index}`)
		if barrier and (barrier:GetAttribute("State") == "Open") ~= open then
			barrier:SetAttribute("State", if open then "Open" else "Closed")
			for _, part in barrier:GetDescendants() do
				if part:IsA("BasePart") then
					part.CanCollide = not open
				end
			end
		end
	end
end

function MilitaryService.AtBase(self: any, player: Player): boolean
	local position = self.Players:Position(player)
	return position ~= nil and (position - Spots.Get("BaseEntry").Position).Magnitude < 420
end

function MilitaryService.Shift(self: any, player: Player): boolean
	local profile = self.Data:Get(player)
	if self._shift[player] then
		return false
	end
	local problem = if profile.service.retired
		then "أنت متقاعد، ارتح يا بطل"
		elseif not profile.story.flags.graduated then "لازم تتخرج أول"
		elseif self.Time.Day < profile.service.leaveUntil then "أنت بإجازة، استمتع بأهلك"
		elseif not self:AtBase(player) then "لازم تكون في القاعدة"
		elseif profile.outfit ~= "military" then "البس بدلتك العسكرية أول"
		elseif profile.needs.energy < 15 then "تعبان، نم أول"
		elseif not self.Story:IsIdle(player) then "خلّص اللي بيدك أول"
		else nil
	if problem then
		self.Data:Notify(player, problem)
		return false
	end
	self._shift[player] = true
	task.spawn(function()
		local ok = self.Missions:Run(player, {
			id = "shift_console",
			text = "استلم لوحة شبكة الدرع في غرفة العمليات",
			kind = "interact",
			interact = { "defense_console" },
		}, "side")
		if ok and self.Data:Get(player) then
			local result = self.Emergency:StartDefense(
				player,
				if profile.rank >= 4 then "normal" elseif profile.rank >= 2 then "easy" else "drill"
			)
			if not result.cancelled and self.Data:Get(player) then
				Net.Event("Fade"):FireClient(
					player,
					{ to = 1, seconds = 1, text = "بعد ست ساعات من المناوبة" }
				)
				task.wait(1.4)
				self.Time:Advance(SHIFT_HOURS)
				profile.service.shifts += 1
				profile.needs.energy = math.max(5, profile.needs.energy - 20)
				self.Economy:Reward(player, {
					money = EconomyConfig.Rewards.ShiftBase * (1 + profile.rank * 0.15),
					xp = EconomyConfig.XP.Shift,
					discipline = 2,
					reputation = 1,
					title = "بدل مناوبة",
				})
				task.wait(0.6)
				Net.Event("Fade"):FireClient(player, { to = 0, seconds = 1 })
				self.Data:Save(player, "shift")
			end
		end
		self._shift[player] = nil
	end)
	return true
end

function MilitaryService.Leave(self: any, player: Player, id: any): boolean
	local profile = self.Data:Get(player)
	for _, leave in EconomyConfig.Leave do
		if leave.id == id then
			if profile.service.leaveBalance < leave.days then
				self.Data:Notify(
					player,
					`رصيد إجازاتك {profile.service.leaveBalance} يوم فقط`
				)
				return false
			end
			if not profile.story.finished and profile.story.chapter < 4 then
				self.Data:Notify(player, "ما تنعطى إجازات في أول الخدمة")
				return false
			end
			profile.service.leaveBalance -= leave.days
			profile.service.leaveUntil = self.Time.Day + leave.days
			self.Phone:Message(
				player,
				"منصة درع",
				`تمت الموافقة على {leave.name}. ترجع للدوام بعد {leave.days} أيام.`
			)
			self.Data:Touch(player)
			return true
		end
	end
	return false
end

function MilitaryService.Retire(self: any, player: Player): boolean
	local profile = self.Data:Get(player)
	local rules = EconomyConfig.Retirement
	if profile.service.retired then
		return false
	end
	if
		profile.rank < rules.MinimumRank
		or profile.service.shifts < rules.MinimumShifts
		or not profile.story.finished
	then
		self.Data:Notify(
			player,
			`التقاعد يحتاج رتبة {RanksConfig[rules.MinimumRank].name} و{rules.MinimumShifts} مناوبة وإكمال القصة`
		)
		return false
	end
	profile.service.retired = true
	self.Economy:Add(
		player,
		RanksConfig[profile.rank].salary * rules.BonusMonths,
		"مكافأة نهاية الخدمة"
	)
	self.Phone:Message(
		player,
		"منصة درع",
		"شكرًا على خدمتك. اسمك محفوظ عندنا، والباب مفتوح لك دايم."
	)
	Net.Event("Ceremony"):FireClient(player, {
		rank = "متقاعد",
		chevrons = RanksConfig[profile.rank].chevrons,
		salary = self.Economy:SalaryOf(profile),
		text = "نهاية خدمة مشرّفة",
	})
	self.Data:Touch(player)
	return true
end

return MilitaryService
