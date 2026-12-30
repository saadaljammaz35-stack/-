--!strict
-- محرك القصة: يشغل الفصول، يستكمل من آخر نقطة حفظ، ويدير المهام الجانبية بنفس المفسّر.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Conditions = require(ReplicatedStorage.Shared.Utilities.Conditions)
local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)
local Guard = require(script.Parent.Parent.Systems.Guard)
local Log = require(ReplicatedStorage.Shared.Utilities.Log)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local StepHandlers = require(script.Parent.Parent.Story.StepHandlers)
local StoryRunner = require(script.Parent.Parent.Story.StoryRunner)

local StoryService = {
	Name = "StoryService",
	Dependencies = {
		"DataService",
		"PlayerService",
		"TimeService",
		"WeatherService",
		"EmergencyService",
		"NPCService",
		"MissionService",
		"DialogueService",
		"EconomyService",
		"PhoneService",
		"RelationshipService",
		"PromotionService",
		"VehicleService",
		"InventoryService",
		"WorldStateService",
		"CheckpointService",
		"HousingService",
	},
}

function StoryService.Init(self: any, context: any)
	self.Services = context.Services
	self.Data, self.Players = context.Services.DataService, context.Services.PlayerService
	self.Chapters = {} :: { any }
	self.SideMissions = require(ReplicatedStorage.Shared.Config.SideMissionsConfig) :: any
	self._runners = {} :: { [Player]: any }
	self._side = {} :: { [Player]: any }
	for index = 1, 8 do
		local chapter = (require :: any)(script.Parent.Parent.Story.Chapters:FindFirstChild(`Chapter{index}`))
		assert(chapter.number == index, `chapter file {index} has number {chapter.number}`)
		self.Chapters[index] = chapter
	end
end

function StoryService.Start(self: any)
	-- فحص كل الفصول عند التشغيل: أي خطأ كتابي يظهر فورًا وليس في الفصل السابع.
	local probe = StepHandlers.build(self.Services, nil :: any, "story")
	for _, chapter in self.Chapters do
		for _, problem in StoryRunner.validate(chapter, probe) do
			Log.warn("Story", `chapter {chapter.number}: {problem}`)
		end
	end
	Guard.connect("CinematicDone", 3, 5, function(player, id)
		for _, runner in { self._runners[player] or false, self._side[player] or false } :: { any } do
			if runner and runner.cinematic and runner.cinematic.id == id then
				runner.cinematic.done:Fire()
			end
		end
	end)
	Guard.connect("StoryCommand", 1, 3, function(player, command)
		if command == "begin" then
			self:Begin(player)
		elseif command == "restart_chapter" then
			self:Restart(player, false)
		elseif command == "reset_story" then
			self:Restart(player, true)
		elseif command == "checkpoint" then
			self:Reload(player)
		end
	end)
	self.Players.Ready:Connect(function(player, profile, status)
		self.Services.WorldStateService:Restore(profile)
		self.Services.HousingService:ApplyFurniture(profile)
		if profile.world.memorialPalm then
			self.Services.HousingService:PlantPalm()
		end
		Net.Event("StoryEvent"):FireClient(player, {
			kind = "menu",
			fresh = status == "new",
			chapter = profile.story.chapter,
			title = self.Chapters[profile.story.chapter] and self.Chapters[profile.story.chapter].title
				or "الحياة بعد الخطر",
			finished = profile.story.finished,
			storage = self.Data._store.Mode,
			host = self.Players.Host == player,
		})
	end)
	self.Players.Leaving:Connect(function(player)
		if self._runners[player] then
			self._runners[player]:Cancel()
			self._runners[player] = nil
		end
	end)
	self.Services.PhoneService:Register("mission_start", function(player, id)
		self:StartSide(player, id)
	end)
	self.Services.PhoneService:Register("call_out", function(player, id)
		if self:IsIdle(player) then
			self.Services.NPCService:CallOut(player, id)
		end
	end)
	self.Services.PhoneService:Register("mission_cancel", function(player)
		self:CancelSide(player)
	end)
	self.Services.PromotionService.CanInterrupt = function(_, player: Player)
		return self:IsIdle(player)
	end
end

-- اللاعب حر: لا مشهد ولا حوار ولا مهمة دفاع.
function StoryService.IsIdle(self: any, player: Player): boolean
	local runner = self._runners[player]
	return not (runner and runner.cinematic)
		and not self.Services.DialogueService:IsActive(player)
		and self.Services.EmergencyService._sessions[player] == nil
		and self._side[player] == nil
		and self.Services.EmergencyService:State() == "NORMAL"
end

function StoryService._runner(self: any, player: Player): any
	local profile = self.Data:Get(player)
	local handlers = StepHandlers.build(self.Services, player, "story")
	return StoryRunner.new(self.Chapters, handlers, profile, {
		checkpoint = function()
			self.Services.CheckpointService:Save(player)
		end,
		chapterStart = function(chapter)
			Net.Event("StoryEvent"):FireClient(player, {
				kind = "chapter",
				number = chapter.number,
				title = chapter.title,
				subtitle = chapter.subtitle,
			})
		end,
		chapterEnd = function(chapter)
			self.Services.EconomyService:Reward(
				player,
				{ xp = EconomyConfig.XP.ChapterComplete, title = "إكمال فصل" }
			)
			Net.Event("StoryEvent"):FireClient(player, {
				kind = "chapter_done",
				number = chapter.number,
				title = chapter.title,
				next = self.Chapters[chapter.number + 1] and self.Chapters[chapter.number + 1].title,
			})
			task.wait(6)
		end,
	})
end

function StoryService.Begin(self: any, player: Player)
	local profile = self.Data:Get(player)
	if not profile or self._runners[player] then
		return
	end
	if self.Players.Host ~= player then
		self.Data:Notify(
			player,
			"القصة تخص صاحب السيرفر. تقدر تتجول معه في الحي"
		)
		return
	end
	local runner = self:_runner(player)
	self._runners[player] = runner
	self.Services.TimeService:SetPaused(profile.story.chapter == 1 and profile.story.step <= 1)
	if profile.story.finished then
		Net.Event("Fade"):FireClient(player, { to = 0, seconds = 1 })
		return
	end
	if profile.story.chapter > 1 or profile.story.step > 1 then
		runner:Resume()
		Net.Event("Fade"):FireClient(player, { to = 0, seconds = 1.2 })
	end
	task.spawn(function()
		local ok, message = (xpcall :: any)(function()
			runner:Run()
		end, function(err: any)
			return `{err}\n{debug.traceback(nil, 2)}`
		end)
		if not ok then
			Log.warn("Story", `chapter {profile.story.chapter} step {profile.story.step}: {message}`)
			self.Data:Notify(
				player,
				"صار خطأ في المشهد. افتح الإعدادات واختر: ارجع لآخر نقطة حفظ",
				"bad"
			)
		end
	end)
end

function StoryService._stop(self: any, player: Player)
	local runner = self._runners[player]
	if runner then
		runner:Cancel()
		if runner.cinematic then
			runner.cinematic.done:Fire()
		end
		self._runners[player] = nil
	end
	self.Services.MissionService:Cancel(player, "story")
	self:CancelSide(player)
	local session = self.Services.EmergencyService._sessions[player]
	if session then
		session:Cancel()
	end
	self.Services.NPCService:ClearCast()
	Net.Event("StoryEvent"):FireClient(player, { kind = "reset" })
	task.wait(1.5)
end

-- يعيد تحميل آخر نقطة حفظ داخل نفس الجلسة.
function StoryService.Reload(self: any, player: Player)
	self:_stop(player)
	self.Services.EmergencyService:Restore("NORMAL")
	self.Services.WorldStateService:SetPower(1)
	self:Begin(player)
end

function StoryService.Restart(self: any, player: Player, whole: boolean)
	local profile = self.Data:Get(player)
	if not profile or self.Players.Host ~= player then
		return
	end
	self:_stop(player)
	local story = profile.story
	if whole then
		story.chapter, story.flags, story.completed, story.finished = 1, {}, {}, false
		self.Services.PlayerService:SetOutfit(player, "sleep")
		profile.inventory.car_keys = nil
	elseif story.finished then
		return
	end
	story.step, story.context = 1, {}
	profile.world.damaged, profile.world.brokenPower = {}, {}
	self.Services.WorldStateService:Restore(profile)
	self.Services.EmergencyService:Restore("NORMAL")
	self.Services.WorldStateService:SetPower(1)
	for id, agent in self.Services.NPCService.Agents do
		if agent.hold then
			self.Services.NPCService:Release(id)
		end
	end
	self:Begin(player)
end

function StoryService.Available(self: any, player: Player): { any }
	local profile = self.Data:Get(player)
	local list = {}
	for _, mission in self.SideMissions do
		if not profile.missions.completed[mission.id] and Conditions.check(mission.when, profile) then
			table.insert(list, mission)
		end
	end
	return list
end

function StoryService.StartSide(self: any, player: Player, id: any): boolean
	local profile = self.Data:Get(player)
	if self._side[player] then
		self.Data:Notify(player, "عندك مهمة شغالة. خلصها أول")
		return false
	end
	for _, mission in self:Available(player) do
		if mission.id == id then
			-- ملف ظل: نفس بيانات اللاعب، لكن خطوات المهمة لا تلمس تقدم القصة الرئيسية.
			local shadow = setmetatable({
				story = {
					chapter = 1,
					step = 1,
					flags = profile.story.flags,
					completed = {},
					endings = {},
					finished = false,
					context = {},
				},
			}, { __index = profile })
			local chapter = { number = 1, title = mission.title, subtitle = "", steps = mission.steps }
			local runner = StoryRunner.new(
				{ chapter },
				StepHandlers.build(self.Services, player, "side"),
				shadow,
				{}
			)
			self._side[player] = runner
			profile.missions.active = { [id] = true }
			self.Data:Touch(player)
			task.spawn(function()
				local ok, finished: any = pcall(function()
					return runner:Run()
				end)
				self._side[player] = nil
				if not self.Data:Get(player) then
					return
				end
				profile.missions.active = {}
				if ok and finished then
					profile.missions.completed[id] = if mission.repeatable then nil else true
					self.Services.EconomyService:Reward(player, mission.reward)
					self.Data:Notify(player, `أنجزت: {mission.title}`, "good")
					self.Data:Save(player, "side mission")
				elseif not ok then
					Log.warn("Story", `side mission {id}: {finished}`)
				end
				self.Data:Touch(player)
			end)
			return true
		end
	end
	return false
end

function StoryService.CancelSide(self: any, player: Player)
	local runner = self._side[player]
	if runner then
		runner:Cancel()
		self.Services.MissionService:Cancel(player, "side")
	end
end

return StoryService
