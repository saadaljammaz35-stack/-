--!strict
-- حالة الطوارئ: آلة حالات تغير العالم كله (صفارات، كهرباء، مرور، ناس)، ومهمة الدفاع، وإعلان زوال الخطر.
local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local DefenseSession = require(script.Parent.Parent.Systems.DefenseSession)
local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)
local EmergencyConfig = require(ReplicatedStorage.Shared.Config.EmergencyConfig)
local Guard = require(script.Parent.Parent.Systems.Guard)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local StateMachine = require(ReplicatedStorage.Shared.Utilities.StateMachine)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)

local EmergencyService = {
	Name = "EmergencyService",
	Dependencies = {
		"DataService",
		"PlayerService",
		"WorldStateService",
		"EconomyService",
		"PhoneService",
		"RelationshipService",
	},
}

local PROFILE = EmergencyConfig.Profile :: any
local DAMAGE_POOL = { "villa3", "villa7", "villa10", "apartment2", "restaurant", "villa15" }
local POWER_BOXES = { "box1", "box2", "box3" }

function EmergencyService.Init(self: any, context: any)
	local services = context.Services
	self.Data, self.Players, self.World =
		services.DataService, services.PlayerService, services.WorldStateService
	self.Economy, self.Phone, self.Relations =
		services.EconomyService, services.PhoneService, services.RelationshipService
	self._rng = Random.new()
	self._sessions = {} :: { [Player]: any }
	self:_create("NORMAL")
end

function EmergencyService._create(self: any, initial: string)
	self.Machine = StateMachine.new({ initial = initial, transitions = EmergencyConfig.Transitions :: any })
	self.Changed = self.Changed or require(ReplicatedStorage.Shared.Utilities.Signal).new()
	self.Machine.Changed:Connect(function(state, previous)
		self:_apply(state)
		self.Changed:Fire(state, previous)
	end)
	self:_apply(initial)
end

function EmergencyService.Start(self: any)
	Guard.connect("DefenseAnswer", 12, 20, function(player, index, answer)
		local session = self._sessions[player]
		if session and type(index) == "number" and (type(answer) == "number" or type(answer) == "table") then
			session:Answer(index, answer)
		end
	end)
	self.Players.Leaving:Connect(function(player)
		if self._sessions[player] then
			self._sessions[player]:Cancel()
		end
	end)
	task.spawn(function()
		while true do
			task.wait(self._rng:NextNumber(6, 11))
			local show = PROFILE[self.Machine.State].skyShow
			if show > 0 then
				local kinds = EmergencyConfig.SkyEvents
				local pick = kinds[self._rng:NextInteger(1, #kinds)]
				Net.Event("SkyEvent")
					:FireAllClients({ id = pick.id, seed = self._rng:NextInteger(1, 1e6), power = show })
			end
		end
	end)
end

function EmergencyService._apply(self: any, state: string)
	local profile = PROFILE[state]
	workspace:SetAttribute("EmergencyState", state)
	if profile.power < (workspace:GetAttribute("Power") :: any or 1) then
		self.World:SetPower(profile.power)
	end
	for _, screen in CollectionService:GetTagged(Tags.AlertScreen) do
		screen:SetAttribute("Text", profile.screen)
		screen:SetAttribute("TextColor", profile.color)
	end
end

function EmergencyService.State(self: any): string
	return self.Machine.State
end

-- أقصر طريق قانوني بين حالتين، ثم يمر على كل حالة فيه.
function EmergencyService._path(self: any, target: string): { string }?
	local queue: { { string } } = { { self.Machine.State } }
	local seen = { [self.Machine.State] = true }
	while #queue > 0 do
		local path = table.remove(queue, 1) :: { string }
		if path[#path] == target then
			return path
		end
		for _, state in (EmergencyConfig.Transitions :: any)[path[#path]] do
			if not seen[state] then
				seen[state] = true
				local copy = table.clone(path)
				table.insert(copy, state)
				table.insert(queue, copy)
			end
		end
	end
	return nil
end

function EmergencyService.GoTo(self: any, target: string, pause: number?)
	local path = self:_path(target)
	assert(path, `no path from {self.Machine.State} to {target}`)
	for index = 2, #path do
		self.Machine:Go(path[index])
		if index < #path then
			task.wait(pause or 1)
		end
	end
end

-- استرجاع مباشر من الحفظ، بدون المرور بالانتقالات.
function EmergencyService.Restore(self: any, state: string)
	if state ~= self.Machine.State then
		self:_create(state)
		self.World:SetPower(PROFILE[state].power)
	end
end

-- يشغل الألغاز وينتظر النتيجة. لا يغير القصة، فقط يعيد النتيجة.
function EmergencyService.StartDefense(self: any, player: Player, difficulty: string): any
	assert(not self._sessions[player], "defense already running")
	local bonus = (if self.Relations:Get(player, "turki") >= 65 then 1 else 0)
		+ (if self.Relations:Get(player, "saud") >= 65 then 1 else 0)
	local session = DefenseSession.new(difficulty, {
		bonusSeconds = bonus,
		send = function(message)
			if player.Parent then
				Net.Event("DefenseEvent"):FireClient(player, message)
			end
		end,
	})
	self._sessions[player] = session
	local ok, result = pcall(function()
		return session:Run()
	end)
	self._sessions[player] = nil
	if not ok then
		error(result, 0)
	end
	local profile = self.Data:Get(player)
	if profile and not result.cancelled then
		local xp = EconomyConfig.XP
		if result.success then
			profile.service.wins += 1
			self.Economy:Reward(player, {
				money = math.floor(EconomyConfig.Rewards.DefenseBase * (0.6 + result.score * 0.8)),
				xp = xp.DefenseSuccess,
				discipline = 3,
				reputation = 4,
				title = "مكافأة مهمة الدرع",
			})
		else
			profile.service.losses += 1
			self.Economy:Reward(player, { xp = xp.DefenseFailure, reputation = -2 })
		end
	end
	return result
end

-- أثر الفشل: مبان متضررة ولوحات كهرباء تحتاج إصلاح.
function EmergencyService.ApplyFailure(self: any, player: Player, severity: number): { string }
	local profile = self.Data:Get(player)
	local damaged = {}
	for index = 1, math.min(severity, #DAMAGE_POOL) do
		self.World:SetDamaged(profile, DAMAGE_POOL[index], true)
		table.insert(damaged, DAMAGE_POOL[index])
	end
	self.World:BreakPower(profile, { table.unpack(POWER_BOXES, 1, math.clamp(severity, 1, 3)) })
	self.Data:Touch(player)
	return damaged
end

function EmergencyService.RepairBuildings(self: any, player: Player)
	local profile = self.Data:Get(player)
	for id in table.clone(profile.world.damaged) do
		self.World:SetDamaged(profile, id, false)
	end
	self.Data:Touch(player)
end

-- الكهرباء ترجع بالتدريج، ثم إعلان زوال الخطر، ثم الوضع الطبيعي.
function EmergencyService.AllClear(self: any, announcement: string?)
	if self.Machine.State == "NORMAL" then
		self:GoTo("ALERT", 0.5)
	end
	if self.Machine.State ~= "ALL_CLEAR" and self.Machine.State ~= "ALERT" then
		self:GoTo("RECOVERY", 0.5)
	end
	local from: number = (workspace:GetAttribute("Power") or 0) :: any
	for step = 1, 8 do
		self.World:SetPower(from + (1 - from) * step / 8)
		task.wait(EmergencyConfig.PowerRestoreSeconds / 8)
	end
	self:GoTo("ALL_CLEAR", 0.5)
	Net.Event("StoryEvent")
		:FireAllClients({ kind = "allclear", text = announcement or "زوال الخطر" })
	self.Phone:News(
		"زوال الخطر",
		announcement
			or "أعلنت الجهات المختصة زوال الخطر وعودة الحياة إلى طبيعتها."
	)
	task.wait(EmergencyConfig.AllClearHoldSeconds)
	if self.Machine.State == "ALL_CLEAR" then
		self.Machine:Go("NORMAL")
	end
end

return EmergencyService
