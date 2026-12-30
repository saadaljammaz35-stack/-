--!strict
-- الجوال من جهة الخادم: رسائل، مكالمات، منبهات، صور، أخبار. بقية الأنظمة تسجل أوامر تطبيقاتها هنا.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Guard = require(script.Parent.Parent.Systems.Guard)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local PhoneConfig = require(ReplicatedStorage.Shared.Config.PhoneConfig)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)

local PhoneService = { Name = "PhoneService", Dependencies = { "DataService", "TimeService" } }

function PhoneService.Init(self: any, context: any)
	self.Data = context.Services.DataService
	self.Time = context.Services.TimeService
	self.AlarmRang = Signal.new()
	self.AppUsed = Signal.new() -- (player, action)
	self._handlers = {} :: { [string]: (Player, any) -> any }
	self._calls = {} :: { [Player]: { id: number, answer: any } }
	self._callId = 0
end

function PhoneService.Register(self: any, action: string, handler: (Player, any) -> any)
	assert(not self._handlers[action], `phone action {action} registered twice`)
	self._handlers[action] = handler
end

function PhoneService.Start(self: any)
	self:Register("messages_read", function(player)
		for _, message in self.Data:Get(player).phone.messages do
			message.read = true
		end
		self.Data:Touch(player)
	end)
	self:Register("alarm_add", function(player, payload)
		local alarms = self.Data:Get(player).phone.alarms
		local hour = Guard.finite(payload)
		if hour and hour >= 0 and hour < 24 and #alarms < PhoneConfig.MaxAlarms then
			table.insert(alarms, { hour = math.floor(hour * 4 + 0.5) / 4 % 24, enabled = true })
			table.sort(alarms, function(a: any, b: any)
				return a.hour < b.hour
			end)
			self.Data:Touch(player)
		end
	end)
	self:Register("alarm_toggle", function(player, payload)
		local alarm = self.Data:Get(player).phone.alarms[payload]
		if alarm then
			alarm.enabled = not alarm.enabled
			self.Data:Touch(player)
		end
	end)
	self:Register("alarm_remove", function(player, payload)
		local alarms = self.Data:Get(player).phone.alarms
		if type(payload) == "number" and alarms[payload] then
			table.remove(alarms, payload)
			self.Data:Touch(player)
		end
	end)
	self:Register("photo", function(player, payload)
		if
			typeof(payload) ~= "table"
			or typeof(payload.frame) ~= "CFrame"
			or type(payload.place) ~= "string"
		then
			return
		end
		local p, l = payload.frame.Position, payload.frame.LookVector
		if not Guard.finite(p.X) or not Guard.finite(p.Y) or not Guard.finite(p.Z) or l ~= l then
			return
		end
		local photos = self.Data:Get(player).phone.photos
		local function round(n: number): number
			return math.floor(n * 100 + 0.5) / 100
		end
		table.insert(photos, 1, {
			place = string.sub(payload.place, 1, 60),
			day = self.Time.Day,
			clock = self.Time.Hour,
			x = round(p.X),
			y = round(p.Y),
			z = round(p.Z),
			lx = round(l.X),
			ly = round(l.Y),
			lz = round(l.Z),
		})
		while #photos > PhoneConfig.MaxPhotos do
			table.remove(photos)
		end
		self.Data:Touch(player)
	end)
	self:Register("photo_remove", function(player, payload)
		local photos = self.Data:Get(player).phone.photos
		if type(payload) == "number" and photos[payload] then
			table.remove(photos, payload)
			self.Data:Touch(player)
		end
	end)
	self:Register("call_answer", function(player, payload)
		local call = self._calls[player]
		if call then
			call.answer:Fire(if payload == true then "accepted" else "declined")
		end
	end)

	Guard.connect("PhoneAction", 6, 12, function(player, action, payload)
		local handler = type(action) == "string" and self._handlers[action]
		if handler and self.Data:Get(player) then
			handler(player, payload)
			self.AppUsed:Fire(player, action)
		end
	end)

	-- المنبه: يفحص الدقائق التي عبرتها الساعة منذ آخر مرة.
	task.spawn(function()
		local last = self.Time:Total()
		while true do
			task.wait(1)
			local now = self.Time:Total()
			if now > last and now - last < 3 then
				for player, profile in self.Data.Profiles do
					for _, alarm in profile.phone.alarms do
						local due = math.floor(last / 24) * 24 + alarm.hour
						if due < last then
							due += 24
						end
						if alarm.enabled and due <= now then
							Net.Event("PhoneEvent"):FireClient(player, { kind = "alarm", hour = alarm.hour })
							self.AlarmRang:Fire(player, alarm.hour)
						end
					end
				end
			end
			last = now
		end
	end)
end

function PhoneService.Message(self: any, player: Player, from: string, text: string)
	local profile = self.Data:Get(player)
	local messages = profile.phone.messages
	table.insert(
		messages,
		1,
		{ from = from, text = text, day = self.Time.Day, clock = self.Time.Hour, read = false }
	)
	while #messages > PhoneConfig.MaxMessages do
		table.remove(messages)
	end
	self.Data:Touch(player)
	Net.Event("PhoneEvent"):FireClient(player, { kind = "message", from = from, text = text })
end

function PhoneService.News(self: any, title: string, body: string)
	for player, profile in self.Data.Profiles do
		table.insert(profile.phone.news, 1, { title = title, body = body, day = self.Time.Day })
		while #profile.phone.news > 20 do
			table.remove(profile.phone.news)
		end
		self.Data:Touch(player)
		Net.Event("PhoneEvent"):FireClient(player, { kind = "news", title = title })
	end
end

-- مكالمة واردة. تنتظر الرد وتعيد "accepted" أو "declined" أو "missed".
function PhoneService.Call(self: any, player: Player, from: string): string
	self._callId += 1
	local call = { id = self._callId, answer = Signal.new() }
	self._calls[player] = call
	Net.Event("CallEvent"):FireClient(player, { state = "ringing", from = from, id = call.id })
	task.delay(PhoneConfig.RingSeconds, function()
		if self._calls[player] == call then
			call.answer:Fire("missed")
		end
	end)
	local result = call.answer:Wait()
	if self._calls[player] == call then
		self._calls[player] = nil
	end
	Net.Event("CallEvent"):FireClient(
		player,
		{ state = if result == "accepted" then "connected" else "ended", from = from, id = call.id }
	)
	return result
end

function PhoneService.HangUp(self: any, player: Player, from: string)
	Net.Event("CallEvent"):FireClient(player, { state = "ended", from = from })
end

return PhoneService
