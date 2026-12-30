--!strict
-- الحفظ: UpdateAsync + إعادة محاولة + قفل جلسة. إذا فشل التحميل لا يُلعب بقيم افتراضية فوق حفظ قديم أبدًا.
local HttpService = game:GetService("HttpService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local DataStoreAdapter = require(script.Parent.Parent.Systems.DataStoreAdapter)
local GameConfig = require(ReplicatedStorage.Shared.Config.GameConfig)
local Log = require(ReplicatedStorage.Shared.Utilities.Log)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local NPCConfig = require(ReplicatedStorage.Shared.Config.NPCConfig)
local Retry = require(ReplicatedStorage.Shared.Utilities.Retry)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local TableUtil = require(ReplicatedStorage.Shared.Utilities.TableUtil)

local DataService = { Name = "DataService", Dependencies = {}, Critical = true }

local START = GameConfig.Start

function DataService.Defaults(): any
	local relationships = {}
	for id, person in NPCConfig.People do
		relationships[id] = person.relationship
	end
	return {
		version = GameConfig.SaveVersion,
		money = START.Money,
		rank = START.Rank,
		xp = START.XP,
		discipline = START.Discipline,
		reputation = START.Reputation,
		needs = { energy = START.Energy, hunger = START.Hunger },
		clock = { day = 1, hour = GameConfig.StartClock },
		outfit = "sleep",
		story = {
			chapter = 1,
			step = 1,
			flags = {},
			completed = {},
			endings = {},
			finished = false,
			context = {},
		},
		transactions = {},
		vehicles = { { id = "v1", model = "naseem", fuel = 34, plate = "ح ز م ٢٤٦", dirt = 0.2 } },
		activeVehicle = "v1",
		homes = { owned = { "family_home" }, current = "family_home", furniture = {}, states = {} },
		inventory = {},
		relationships = relationships,
		memories = {},
		medals = {},
		service = {
			shifts = 0,
			wins = 0,
			losses = 0,
			leaveBalance = 2,
			leaveUntil = 0,
			retired = false,
			lastSalaryDay = 1,
		},
		phone = { messages = {}, alarms = { { hour = 5.5, enabled = true } }, photos = {}, news = {} },
		settings = {
			graphics = "AUTO",
			music = 0.6,
			effects = 0.8,
			ambience = 0.7,
			subtitles = true,
			subtitleSize = 1,
			headBob = true,
			sensitivity = 1,
			invertY = false,
			motion = true,
		},
		world = { damaged = {}, brokenPower = {} },
		missions = { active = {}, completed = {} },
	}
end

function DataService.Init(self: any, _context: any)
	self.Profiles = {} :: { [Player]: any }
	self.Loaded = Signal.new()
	self.Saved = Signal.new()
	self._dirty = {} :: { [Player]: boolean }
	self._session = game.JobId ~= "" and game.JobId or HttpService:GenerateGUID(false)
	self._store = self._store or DataStoreAdapter.open(GameConfig.DataStoreName, GameConfig.DataStoreScope)
	if self._store.Mode == "memory" then
		Log.info(
			"Data",
			"Studio بدون صلاحية API: الحفظ في الذاكرة لهذه الجلسة فقط"
		)
	end
end

function DataService.Start(self: any)
	task.spawn(function()
		while true do
			task.wait(GameConfig.AutosaveSeconds)
			for player in self.Profiles do
				task.spawn(function()
					self:Save(player, "autosave")
				end)
			end
		end
	end)
	game:BindToClose(function()
		local pending = 0
		for player in self.Profiles do
			pending += 1
			task.spawn(function()
				self:Release(player)
				pending -= 1
			end)
		end
		local deadline = os.clock() + 25
		while pending > 0 and os.clock() < deadline do
			task.wait(0.1)
		end
	end)
end

local function keyOf(player: Player): string
	return `player_{player.UserId}`
end

-- يعيد الملف، أو nil مع السبب: "locked" (مفتوح في سيرفر آخر) أو "failed" (تعذر الوصول).
function DataService.Load(self: any, player: Player): (any, string)
	local data: any = nil
	local locked = false
	local ok, message = Retry.run({
		attempts = 5,
		baseDelay = 1,
		maxDelay = 8,
		onError = function(err, attempt)
			Log.warn("Data", `load attempt {attempt}: {err}`)
		end,
	}, function()
		locked = false
		self._store.Update(keyOf(player), function(record: any)
			local now = os.time()
			local lock = record and record.lock
			if lock and lock.job ~= self._session and now - lock.at < GameConfig.SessionLockSeconds then
				locked = true
				return nil
			end
			record = record or {}
			data = record.data
			record.lock = { job = self._session, at = now }
			return record
		end)
		if locked then
			error("session locked by another server", 0)
		end
		return true
	end)
	if not ok then
		return nil, if locked then "locked" else `failed: {message}`
	end
	local status = if data then "loaded" else "new"
	local profile = TableUtil.reconcile(TableUtil.deepCopy(data or {}), DataService.Defaults())
	profile.version = GameConfig.SaveVersion
	self.Profiles[player] = profile
	self.Loaded:Fire(player, profile)
	return profile, status
end

function DataService.Get(self: any, player: Player): any
	return self.Profiles[player]
end

function DataService._write(self: any, player: Player, release: boolean): (boolean, string?)
	local profile = self.Profiles[player]
	if not profile then
		return false, "no profile"
	end
	local snapshot = TableUtil.deepCopy(profile)
	local conflict = false
	local ok, message = Retry.run({ attempts = 4, baseDelay = 1, maxDelay = 6 }, function()
		conflict = false
		self._store.Update(keyOf(player), function(record: any)
			record = record or {}
			if record.lock and record.lock.job ~= self._session then
				conflict = true -- جلسة أحدث تملك الملف، فلا نكتب فوقها
				return nil
			end
			if record.data and record.data.story and record.data.story.chapter ~= snapshot.story.chapter then
				record.previous = record.data -- نسخة احتياطية عند كل فصل جديد
			end
			record.data = snapshot
			record.lock = if release then nil else { job = self._session, at = os.time() }
			return record
		end)
		return true
	end)
	if conflict then
		return false, "conflict"
	end
	return ok, if ok then nil else tostring(message)
end

function DataService.Save(self: any, player: Player, reason: string): boolean
	local ok, message = self:_write(player, false)
	if not ok then
		Log.warn("Data", `save ({reason}) failed: {message}`)
	end
	self.Saved:Fire(player, ok, reason)
	return ok
end

function DataService.Release(self: any, player: Player)
	if self.Profiles[player] then
		local ok, message = self:_write(player, true)
		if not ok then
			Log.warn("Data", `final save failed: {message}`)
		end
		self.Profiles[player] = nil
		self._dirty[player] = nil
	end
end

-- يرسل نسخة من الملف للواجهة. النداءات المتتالية تُجمع في رسالة واحدة.
function DataService.Touch(self: any, player: Player)
	if self._dirty[player] or not self.Profiles[player] then
		return
	end
	self._dirty[player] = true
	task.delay(0.12, function()
		self._dirty[player] = nil
		local profile = self.Profiles[player]
		if profile and player.Parent then
			Net.Event("ProfileSync"):FireClient(player, profile)
		end
	end)
end

function DataService.Notify(self: any, player: Player, text: string, kind: string?)
	Net.Event("Notify"):FireClient(player, { text = text, kind = kind or "info" })
end

return DataService
