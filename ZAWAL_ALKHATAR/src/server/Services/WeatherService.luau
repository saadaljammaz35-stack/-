--!strict
-- الطقس: يتغير عشوائيًا كل بضع ساعات، والقصة تقدر تثبته.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local WeatherConfig = require(ReplicatedStorage.Shared.Config.WeatherConfig)

local WeatherService = { Name = "WeatherService", Dependencies = { "TimeService" } }

function WeatherService.Init(self: any, context: any)
	self.Time = context.Services.TimeService
	self.Current = "clear"
	self.Locked = false
	self.Changed = Signal.new()
	self._rng = Random.new()
	self._nextChange = 0
	workspace:SetAttribute("Weather", self.Current)
end

function WeatherService.Start(self: any)
	self._nextChange = self.Time:Total() + self:_interval()
	self.Time.HourPassed:Connect(function()
		if not self.Locked and self.Time:Total() >= self._nextChange then
			self:_apply(self:Roll())
			self._nextChange = self.Time:Total() + self:_interval()
		end
	end)
end

function WeatherService._interval(self: any): number
	return self._rng:NextNumber(WeatherConfig.ChangeEveryGameHours[1], WeatherConfig.ChangeEveryGameHours[2])
end

function WeatherService.Roll(self: any): string
	local total = 0
	for _, weight in WeatherConfig.Weights :: any do
		total += weight
	end
	local roll = self._rng:NextNumber() * total
	for kind, weight in WeatherConfig.Weights :: any do
		roll -= weight
		if roll <= 0 then
			return kind
		end
	end
	return "clear"
end

function WeatherService._apply(self: any, kind: string)
	assert((WeatherConfig.Kinds :: any)[kind], `unknown weather {kind}`)
	if kind ~= self.Current then
		self.Current = kind
		workspace:SetAttribute("Weather", kind)
		self.Changed:Fire(kind)
	end
end

function WeatherService.Set(self: any, kind: string, locked: boolean?)
	self.Locked = locked == true
	self:_apply(kind)
end

return WeatherService
