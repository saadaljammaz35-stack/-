--!strict
-- بوابة كل طلب قادم من العميل: حد للسرعة، وعزل للأخطاء. الخادم لا يثق بأي قيمة يرسلها العميل.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Players = game:GetService("Players")

local Log = require(ReplicatedStorage.Shared.Utilities.Log)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local RateLimiter = require(ReplicatedStorage.Shared.Utilities.RateLimiter)

local Guard = {}

function Guard.connect(
	name: string,
	perSecond: number,
	burst: number,
	handler: (player: Player, ...any) -> ()
)
	local limiter = RateLimiter.new(perSecond, burst)
	Net.Event(name).OnServerEvent:Connect(function(player: Player, ...: any)
		if not limiter:Allow(player) then
			return
		end
		local ok, message = pcall(handler, player, ...)
		if not ok then
			Log.warn("Remote", `{name}: {message}`)
		end
	end)
	Players.PlayerRemoving:Connect(function(player)
		limiter:Forget(player)
	end)
end

function Guard.finite(value: any): number?
	if type(value) == "number" and value == value and math.abs(value) < 1e6 then
		return value
	end
	return nil
end

return Guard
