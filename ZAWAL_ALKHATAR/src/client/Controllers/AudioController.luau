--!strict
-- الأصوات: قوائم مشتركة، حلقات، وثلاث مجموعات صوت. الملف غير المرفوع يُتجاوز بهدوء.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local SoundService = game:GetService("SoundService")
local TweenService = game:GetService("TweenService")

local AudioConfig = require(ReplicatedStorage.Shared.Config.AudioConfig)
local Kit = require(script.Parent.Parent.UI.Kit)
local Net = require(ReplicatedStorage.Shared.Network.Net)

local AudioController = { Name = "AudioController", Dependencies = { "StateController", "UIController" } }

local AMBIENT = { wind_loop = true, rain_loop = true, shield_hum = true }

function AudioController.Init(self: any, context: any)
	self.State, self.UI = context.Services.StateController, context.Services.UIController
	self._groups = {} :: { [string]: SoundGroup }
	for _, name in { "Music", "Effects", "Ambience" } do
		local group = Instance.new("SoundGroup")
		group.Name = name
		group.Parent = SoundService
		self._groups[name] = group
	end
	self._pool = {} :: { [string]: { Sound } }
	self._loops = {} :: { [string]: Sound }
	self.Missing = {} :: { [string]: boolean }
end

function AudioController.Start(self: any)
	self.State:Observe(function(profile)
		self:Apply(profile.settings)
	end)
	Net.Event("StoryEvent").OnClientEvent:Connect(function(data)
		if data.kind == "sound" then
			local entry = (AudioConfig.Sounds :: any)[data.sound]
			if entry.looped or data.stop then
				self:Loop(`story_{data.sound}`, data.sound, not data.stop)
			else
				self:Play(data.sound)
			end
		elseif data.kind == "menu" or data.kind == "chapter" then
			self:Loop("theme", "theme_calm", data.kind == "menu")
		end
	end)
	Kit.Click = function()
		self:Play("ui_click")
	end
	self.UI.OnToast = function(kind: string?)
		self:Play("ui_notify", { speed = if kind == "bad" then 0.8 else 1 })
	end
end

function AudioController.Apply(self: any, settings: any)
	self._groups.Music.Volume = settings.music
	self._groups.Effects.Volume = settings.effects
	self._groups.Ambience.Volume = settings.ambience
end

function AudioController._make(self: any, name: string, parent: Instance?): Sound?
	local entry = (AudioConfig.Sounds :: any)[name]
	assert(entry, `unknown sound {name}`)
	if entry.id == "" then
		self.Missing[name] = true
		return nil
	end
	local sound = Instance.new("Sound")
	sound.Name = name
	sound.SoundId = entry.id
	sound.Volume = entry.volume
	sound.Looped = entry.looped == true
	sound.RollOffMaxDistance = 240
	sound.RollOffMinDistance = 12
	sound.SoundGroup = self._groups[if string.find(name, "theme")
		then "Music"
		elseif AMBIENT[name] then "Ambience"
		else "Effects"]
	sound.Parent = parent or SoundService
	return sound
end

function AudioController.Play(
	self: any,
	name: string,
	options: { speed: number?, volume: number?, at: Instance? }?
): Sound?
	local o: any = options or {}
	local sound: Sound? = nil
	if o.at then
		sound = self:_make(name, o.at)
		if sound then
			local once: Sound = sound
			once.Ended:Once(function()
				once:Destroy()
			end)
		end
	else
		local pool = self._pool[name] or {}
		self._pool[name] = pool
		for _, candidate in pool do
			if not candidate.IsPlaying then
				sound = candidate
				break
			end
		end
		if not sound and #pool < 4 then
			sound = self:_make(name)
			if sound then
				table.insert(pool, sound)
			end
		end
	end
	if not sound then
		return nil
	end
	local playing: Sound = sound
	playing.PlaybackSpeed = o.speed or 1
	playing.Volume = o.volume or (AudioConfig.Sounds :: any)[name].volume
	playing:Play()
	return playing
end

-- حلقة مستمرة بمفتاح. تكرار الاستدعاء يحدّث السرعة والصوت فقط.
function AudioController.Loop(
	self: any,
	key: string,
	name: string,
	on: boolean,
	options: { speed: number?, volume: number?, at: Instance? }?
): Sound?
	local o: any = options or {}
	local sound = self._loops[key]
	if on and not sound then
		sound = self:_make(name, o.at)
		if not sound then
			return nil
		end
		sound.Looped = true
		sound.Volume = 0
		self._loops[key] = sound
		sound:Play()
	end
	if not sound then
		return nil
	end
	if on then
		if o.speed then
			sound.PlaybackSpeed = o.speed
		end
		TweenService
			:Create(
				sound,
				TweenInfo.new(0.4),
				{ Volume = o.volume or (AudioConfig.Sounds :: any)[name].volume }
			)
			:Play()
	else
		self._loops[key] = nil
		TweenService:Create(sound, TweenInfo.new(0.6), { Volume = 0 }):Play()
		task.delay(0.7, function()
			sound:Destroy()
		end)
	end
	return sound
end

-- سطر مدبلج اختياري: يعيد true إذا وُجد ملفه.
function AudioController.Voice(self: any, key: string): boolean
	local id = AudioConfig.Voice[key]
	if not id then
		return false
	end
	if self._voice then
		self._voice:Destroy()
	end
	local sound = Instance.new("Sound")
	sound.SoundId = id
	sound.SoundGroup = self._groups.Effects
	sound.Parent = SoundService
	sound:Play()
	self._voice = sound
	return true
end

return AudioController
