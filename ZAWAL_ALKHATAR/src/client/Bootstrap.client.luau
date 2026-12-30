--!strict
-- نقطة تشغيل العميل الوحيدة: تحمل المتحكمات مرتبة ثم تخبر الخادم أن الواجهة جاهزة.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local StarterGui = game:GetService("StarterGui")

if not game:IsLoaded() then
	game.Loaded:Wait()
end
ReplicatedStorage:WaitForChild("Remotes")

local Log = require(ReplicatedStorage.Shared.Utilities.Log)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local ServiceLoader = require(ReplicatedStorage.Shared.Utilities.ServiceLoader)

for _, kind in
	{
		Enum.CoreGuiType.Health,
		Enum.CoreGuiType.Backpack,
		Enum.CoreGuiType.PlayerList,
		Enum.CoreGuiType.EmotesMenu,
	}
do
	pcall(function()
		StarterGui:SetCoreGuiEnabled(kind, false)
	end)
end

local controllers = ServiceLoader.load(script.Parent:WaitForChild("Controllers"), "Client")
local report = ServiceLoader.run(controllers, { Services = controllers, Root = script.Parent }, "Client")
for name, message in report.failed do
	Log.warn("Client", `{name}: {message}`)
end
Net.Event("ClientReady"):FireServer()
