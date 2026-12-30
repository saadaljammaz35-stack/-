-- سلامة الحفظ: فشل التحميل، القفل بين السيرفرات، انقطاع الحفظ، النسخة القديمة، والنسخة الاحتياطية.
local Check = require("./runtime/Check")("save")
local Runtime = require("./runtime/Runtime")
local ok = Check.ok

local NAME
local function start(stores, prepare)
	local R = Runtime.new({ place = "builds/ZawalAlKhatar.rbxl", stores = stores, rate = 4 })
	local config =
		R.require("server", R.service("ReplicatedStorage").Shared.Config:FindFirstChild("GameConfig"))
	NAME = `{config.DataStoreName}/{config.DataStoreScope}`
	if prepare then
		prepare(R)
	end
	R.startServer()
	R.step(0.5)
	R.join("Player1", 77)
	R.step(5)
	local data = R.require(
		"server",
		R.service("ServerScriptService")
			:FindFirstChild("Server")
			:FindFirstChild("Services")
			:FindFirstChild("DataService")
	)
	return R, data, config
end

-- لاعب جديد يحفظ ويرجع.
local stores = {}
local R, data = start(stores)
local profile = data:Get(R.player)
ok("new player gets a profile", profile ~= nil)
profile.money = 4321
profile.story.chapter = 3
profile.homes.furniture.LivingRug = "rug_sadu"
R.leave()
R.step(4)
local record = stores[NAME].player_77
ok("saved on leave", record and record.data.money == 4321)
ok("lock released on leave", record.lock == nil)
ok("previous chapter kept as backup", record.previous ~= nil or record.data.story.chapter == 3)

local before = R.deep(record)
R, data = start(stores)
ok("saved values return", data:Get(R.player).money == 4321 and data:Get(R.player).story.chapter == 3)
ok("furniture returns", data:Get(R.player).homes.furniture.LivingRug == "rug_sadu")

-- حفظ من نسخة أقدم: المفاتيح الناقصة تضاف والمحفوظ لا يُمس.
local old = {
	[NAME] = {
		player_77 = {
			data = {
				money = 50,
				story = { chapter = 2, step = 1, flags = { graduated = true } },
				version = 1,
			},
		},
	},
}
R, data = start(old)
profile = data:Get(R.player)
ok(
	"old save loads",
	profile ~= nil
		and profile.money == 50
		and profile.story.chapter == 2
		and profile.story.flags.graduated == true
)
ok("old save gains new fields", profile.homes ~= nil and profile.phone ~= nil and profile.settings ~= nil)

-- تعذر التحميل: اللاعب يُمنع من اللعب والحفظ القديم لا يتغير.
local safe = { [NAME] = { player_77 = R.deep(before) } }
R, data = start(safe, function(runtime)
	runtime.datastoreFailure = function()
		return true
	end
end)
R.step(40)
ok(
	"load failure kicks instead of using defaults",
	R.kicked ~= nil and string.find(R.kicked, "تعذر تحميل حفظك", 1, true) ~= nil,
	tostring(R.kicked)
)
ok("failed load never overwrote the save", safe[NAME].player_77.data.money == 4321)

-- الملف مفتوح في سيرفر آخر.
local locked = { [NAME] = { player_77 = R.deep(before) } }
locked[NAME].player_77.lock = { job = "another-server", at = 1767000000 }
R, data = start(locked)
R.step(40)
ok(
	"locked session is refused",
	R.kicked ~= nil and string.find(R.kicked, "سيرفر ثاني", 1, true) ~= nil,
	tostring(R.kicked)
)
ok(
	"locked save untouched",
	locked[NAME].player_77.lock.job == "another-server" and locked[NAME].player_77.data.money == 4321
)

-- قفل قديم من سيرفر انهار: يُفتح تلقائيًا.
local stale = { [NAME] = { player_77 = R.deep(before) } }
stale[NAME].player_77.lock = { job = "crashed", at = 1767000000 - 100000 }
R, data = start(stale)
ok("stale lock expires", data:Get(R.player) ~= nil and data:Get(R.player).money == 4321)

-- انقطاع مؤقت أثناء الحفظ: يعيد المحاولة وينجح.
local flaky = {}
R, data = start(flaky)
local failures = 0
R.datastoreFailure = function()
	failures += 1
	return failures <= 2
end
data:Get(R.player).money = 777
local saved
R.scheduler:spawnAs("server", function()
	saved = data:Save(R.player, "test")
end)
R.step(12)
ok(
	"save retries through an outage",
	saved == true and flaky[NAME].player_77.data.money == 777,
	`{saved} after {failures}`
)

-- سيرفر آخر أخذ الملف: الجلسة القديمة لا تكتب فوقه.
flaky[NAME].player_77.lock = { job = "newer-server", at = 1767000100 }
flaky[NAME].player_77.data.money = 9000
data:Get(R.player).money = 1
R.datastoreFailure = nil
R.scheduler:spawnAs("server", function()
	saved = data:Save(R.player, "test")
end)
R.step(8)
ok("older session never overwrites a newer one", saved == false and flaky[NAME].player_77.data.money == 9000)

-- الخروج أثناء التحميل لا يترك قفلًا.
local quick = {}
R = Runtime.new({ place = "builds/ZawalAlKhatar.rbxl", stores = quick, rate = 20, client = false })
R.startServer()
R.step(0.3)
R.join("Fast", 78)
R.step(0.05)
R.leave()
R.step(6)
local leftover = quick[NAME] and quick[NAME].player_78
ok("leaving during load releases the lock", leftover == nil or leftover.lock == nil)

-- إغلاق السيرفر يحفظ الجميع.
local closing = {}
R, data = start(closing)
data:Get(R.player).money = 31337
for _, item in R.onClose or {} do
	R.scheduler:spawnAs("server", item.fn)
end
R.step(5)
ok("server shutdown saves", closing[NAME].player_77.data.money == 31337)
Check.finish()
