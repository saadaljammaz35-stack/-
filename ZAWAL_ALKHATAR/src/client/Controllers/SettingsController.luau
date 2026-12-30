--!strict
-- الإعدادات: تطبق فورًا على الجهاز ثم تُرسل للخادم ليحفظها.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Net = require(ReplicatedStorage.Shared.Network.Net)

local SettingsController = { Name = "SettingsController", Dependencies = { "StateController" } }

function SettingsController.Init(self: any, context: any)
	self.State = context.Services.StateController
	self._pending = {} :: { [string]: any }
end

function SettingsController.Start(self: any)
	-- تجميع التغييرات السريعة (سحب المؤشر) في إرسال واحد.
	task.spawn(function()
		while true do
			task.wait(0.4)
			local key, value = next(self._pending)
			if key then
				self._pending[key] = nil
				Net.Event("SettingsChanged"):FireServer(key, value)
			end
		end
	end)
end

function SettingsController.Get(self: any, key: string): any
	return self.State.Profile.settings[key]
end

function SettingsController.Set(self: any, key: string, value: any)
	local profile = self.State.Profile
	if not profile or profile.settings[key] == value then
		return
	end
	local previous = table.clone(profile)
	previous.settings = table.clone(profile.settings)
	profile.settings[key] = value
	self._pending[key] = value
	self.State.Changed:Fire(profile, previous)
end

return SettingsController
