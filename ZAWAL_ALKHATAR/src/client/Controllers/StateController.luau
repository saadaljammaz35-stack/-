--!strict
-- نسخة العميل من ملف اللاعب. كل الواجهات تقرأ من هنا وتستمع لتغير واحد.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Net = require(ReplicatedStorage.Shared.Network.Net)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)

local StateController = { Name = "StateController", Dependencies = {}, Critical = true }

function StateController.Init(self: any, _context: any)
	self.Profile = nil :: any
	self.Changed = Signal.new() -- (profile, previous)
	Net.Event("ProfileSync").OnClientEvent:Connect(function(profile)
		local previous = self.Profile
		self.Profile = profile
		self.Changed:Fire(profile, previous)
	end)
end

-- يستدعى الآن إذا وصل الملف، وعند كل تغيير.
function StateController.Observe(self: any, callback: (any, any) -> ()): any
	if self.Profile then
		callback(self.Profile, nil)
	end
	return self.Changed:Connect(callback)
end

return StateController
