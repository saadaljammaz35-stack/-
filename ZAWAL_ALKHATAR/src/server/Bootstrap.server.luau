--!strict
-- نقطة تشغيل الخادم الوحيدة: ينشئ القنوات ثم يحمل الخدمات مرتبة حسب تبعياتها.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Log = require(ReplicatedStorage.Shared.Utilities.Log)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local ServiceLoader = require(ReplicatedStorage.Shared.Utilities.ServiceLoader)

local started = os.clock()
Net.Setup()

local services = ServiceLoader.load(script.Parent:WaitForChild("Services"), "Server")
local report = ServiceLoader.run(services, { Services = services }, "Server")

local failed = 0
for _ in report.failed do
	failed += 1
end
workspace:SetAttribute("ServerReady", true)
Log.info(
	"Server",
	string.format(
		"%d خدمة شغالة، %d فشلت، خلال %.2f ثانية",
		#report.started,
		failed,
		os.clock() - started
	)
)
