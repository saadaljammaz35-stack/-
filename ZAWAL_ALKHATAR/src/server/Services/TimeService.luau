--!strict
-- ساعة العالم. القيمة على workspace كـAttributes، والعميل يحرك السماء بينها بسلاسة.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local GameConfig = require(ReplicatedStorage.Shared.Config.GameConfig)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)

local TimeService = { Name = "TimeService", Dependencies = { "DataService" } }

function TimeService.Init(self: any, context: any)
	self.Data = context.Services.DataService
	self.Hour = GameConfig.StartClock
	self.Day = 1
	self.Paused = true -- يبدأ مع أول تحكم للاعب
	self.HourPassed = Signal.new()
	self.DayPassed = Signal.new()
	self:_publish()
end

function TimeService._publish(self: any)
	workspace:SetAttribute("Clock", self.Hour)
	workspace:SetAttribute("Day", self.Day)
	workspace:SetAttribute("ClockRunning", not self.Paused)
end

function TimeService.Start(self: any)
	task.spawn(function()
		while true do
			local dt = task.wait(1)
			if not self.Paused then
				self:Advance(dt / GameConfig.SecondsPerGameHour)
			end
		end
	end)
end

-- يقدم الساعة ويطلق أحداث كل ساعة ويوم تم عبورها، حتى عند النوم.
function TimeService.Advance(self: any, hours: number)
	local target = self.Hour + hours
	local whole = math.floor(self.Hour)
	self.Hour = target
	while whole + 1 <= target do
		whole += 1
		if whole % 24 == 0 then
			self.Day += 1
			self.DayPassed:Fire(self.Day)
		end
		self.HourPassed:Fire(whole % 24, self.Day)
	end
	self.Hour = target % 24
	for _, profile in self.Data.Profiles do
		profile.clock.day, profile.clock.hour = self.Day, self.Hour
	end
	self:_publish()
end

-- يضبط الساعة للأمام فقط: ساعة أصغر من الحالية تعني اليوم التالي.
function TimeService.AdvanceTo(self: any, hour: number)
	local delta = (hour - self.Hour) % 24
	if delta > 0.001 then
		self:Advance(delta)
	end
end

function TimeService.Set(self: any, day: number, hour: number)
	self.Day, self.Hour = day, hour % 24
	self:_publish()
end

function TimeService.SetPaused(self: any, paused: boolean)
	self.Paused = paused
	self:_publish()
end

-- عدد الساعات المطلقة منذ بداية اللعبة، للمقارنات.
function TimeService.Total(self: any): number
	return self.Day * 24 + self.Hour
end

return TimeService
