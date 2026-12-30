-- يفتح كل شاشات اللعبة على مقاس شاشة معين ويصدّرها لقطات JSON يرسمها tests/ui/render.cjs.
-- lune run tests/ui <output folder> <desktop|touch|gamepad> [width height]
local fs = require("@lune/fs")
local process = require("@lune/process")
local roblox = require("@lune/roblox")
local Runtime = require("./runtime/Runtime")
local makeBot = require("./runtime/Bot")
local Snapshot = require("./runtime/Snapshot")
local Vector2, Vector3, Enum = roblox.Vector2, roblox.Vector3, roblox.Enum

local out, device = process.args[1], process.args[2] or "desktop"
local width, height = tonumber(process.args[3]) or 1280, tonumber(process.args[4]) or 720
local R = Runtime.new({
	place = "builds/ZawalAlKhatar.rbxl",
	rate = 10,
	device = device,
	viewport = Vector2.new(width, height),
	latency = 0,
})
R.startServer()
R.step(0.5)
R.join("Player1", 77)
local bot = makeBot(R, { touch = device == "touch" })
local snapshot = Snapshot(R)
local count = 0
local function shot(name)
	count += 1
	fs.writeFile(`{out}/{device}{width}_{string.format("%02d", count)}_{name}.json`, snapshot())
end
local function service(name)
	return R.require(
		"server",
		R.service("ServerScriptService")
			:FindFirstChild("Server")
			:FindFirstChild("Services")
			:FindFirstChild(name)
	)
end
local function event(name, ...)
	local remote = R.service("ReplicatedStorage"):FindFirstChild("Remotes"):FindFirstChild(name)
	local args = table.pack(...)
	R.scheduler:spawnAs("server", function()
		remote:FireClient(R.player, table.unpack(args, 1, args.n))
	end)
	R.step(0.3)
end
R.waitFor(function()
	return bot.find("ابدأ القصة")
end, 20, "menu")
R.step(3)
shot("menu")
local profile = service("DataService"):Get(R.player)
profile.story.finished, profile.story.chapter, profile.story.step = true, 9, 1
profile.story.flags.graduated, profile.story.flags.night1_won = true, true
profile.money, profile.inventory.car_keys, profile.inventory.medkit, profile.inventory.gahwa =
	1254300, 1, 2, 3
profile.rank, profile.service.shifts, profile.medals = 3, 7, { "steadfast", "shield" }
profile.homes.owned = { "family_home", "apartment" }
for index, message in
	{
		"الفطور جاهز يا ولدي، لا تتأخر",
		"لا تنسى تجيب خبز وأنت راجع",
		"الاجتماع الساعة ثمان في غرفة العمليات، كن جاهز بدري",
	}
do
	table.insert(profile.phone.messages, {
		from = ({ "أمي نورة", "ريم", "الرقيب ماجد" })[index],
		text = message,
		day = 3,
		clock = 7 + index,
		read = index > 1,
	})
end
table.insert(profile.phone.news, {
	title = "انتهاء صيانة شبكة الكهرباء في الحزم",
	body = "عادت الخدمة لكل البيوت، وشكرت الشركة أهالي الحي على صبرهم.",
	day = 2,
})
service("DataService"):Touch(R.player)
R.step(0.5)
bot.click(bot.find("ابدأ القصة") or bot.find("كمّل"))
R.step(6)
bot.moveTo(Vector3.new(0, 4, 0) + service("PlayerService"):Position(R.player))
event("ObjectiveUpdate", {
	slot = "story",
	id = "x",
	text = "وصّل ريم للمدرسة قبل الساعة سبع ونص، والبس الحزام",
	hint = "المدرسة شمال البيت، تابع العلامة",
	progress = 1,
	total = 3,
	position = service("PlayerService"):Position(R.player) + Vector3.new(120, 0, -300),
})
event("ObjectiveUpdate", { slot = "side", id = "y", text = "شنطة أم سعد", progress = 0, total = 1 })
event("Notify", { text = "وصلك راتبك: ٨,٦٠٠ ريال", kind = "good" })
event("Notify", { text = "تعبان... تحتاج نوم أو قهوة", kind = "bad" })
event("StoryEvent", {
	kind = "say",
	speaker = "أبوي سالم",
	text = "يا ولدي، الخطر إذا جا ما يفرق بين كبير وصغير. خلك سند لأمك وأختك، ولا تخلي بابنا يتقفل بوجه أحد.",
	seconds = 60,
})
R.step(0.5)
shot("hud")
event(
	"StoryEvent",
	{ kind = "chapter", number = 4, title = "ليلة القلق", subtitle = "بعد ستة أشهر" }
)
R.step(1.5)
shot("chapter_card")
R.step(8)
event("DialogueShow", {
	token = 1,
	speaker = "أمي نورة",
	text = "أبوك كان يقول: اللي يخاف على أهله ما ينام وبابه مفتوح. قم يا فهد، الفطور برد واللي وراك أكثر من اللي قدامك.",
	options = {
		"سمّي يمه، دقيقة وأنا عندك",
		"خليني أنام شوي بس",
		"وش صاير بالأخبار؟",
	},
	key = "x.y",
})
R.step(6)
shot("dialogue")
event("DialogueClose")
R.step(1)

local PhoneConfig =
	R.require("client", R.service("ReplicatedStorage").Shared.Config:FindFirstChild("PhoneConfig"))
local phone = bot.client("PhoneController")
if device ~= "touch" or width > 700 then
	R.scheduler:spawnAs("client", function()
		phone:Open()
	end)
	R.step(1)
	shot("phone_home")
	for _, app in PhoneConfig.Apps do
		R.scheduler:spawnAs("client", function()
			phone:OpenApp(app.id)
		end)
		R.step(0.8)
		shot(`app_{app.id}`)
		R.scheduler:spawnAs("client", function()
			phone:Home()
		end)
		R.step(0.3)
	end
	R.scheduler:spawnAs("client", function()
		phone:Close()
	end)
	R.step(1)
end
event("CallEvent", { state = "ringing", from = "الرقيب ماجد", id = 5 })
R.step(1)
shot("call")
event("CallEvent", { state = "ended", from = "الرقيب ماجد", id = 5 })
R.step(1)
local panels = bot.client("PanelController")
for _, data in
	{
		{
			panel = "Letter",
			title = "رسالة أبوي",
			text = "ولدي فهد،\n\nإذا وصلتك هالرسالة فأنا إما رجعت لكم بخير، أو صرت عند اللي أرحم مني ومنك. لا تشيل هم أحد يا ولدي، شيل هم اللي قدامك وبس.\n\nالبيت أمانة، وأمك أمانة، وريم أمانة. والديرة كلها أمانة في رقبة كل من يقدر.\n\nأبوك سالم",
		},
		{ panel = "Shop", shop = "grocery" },
		{ panel = "Wardrobe" },
		{ panel = "Dealer" },
	}
do
	event("ShowPanel", data)
	R.step(1)
	shot(`panel_{data.panel}`)
	R.scheduler:spawnAs("client", function()
		panels:Close()
	end)
	R.step(0.8)
end
event("Ceremony", {
	rank = "وكيل رقيب",
	chevrons = 3,
	salary = 9600,
	text = "تقديرًا لانضباطك وإخلاصك",
})
R.step(2)
shot("ceremony")
R.step(12)

local Puzzle =
	R.require("client", R.service("ReplicatedStorage").Shared.Utilities:FindFirstChild("PuzzleLogic"))
local Emergency =
	R.require("client", R.service("ReplicatedStorage").Shared.Config:FindFirstChild("EmergencyConfig"))
service("PlayerService"):SetOutfit(R.player, "military")
R.scheduler:spawnAs("server", function()
	service("EmergencyService"):StartDefense(R.player, "normal")
end)
local seen = {}
for _ = 1, 160 do
	R.step(0.5)
	local view = bot.client("EmergencyController").View
	local session = service("EmergencyService")._sessions[R.player]
	if not session then
		break
	end
	if session.round and view and view.index == session.round.index and not view.sent then
		if not seen[session.round.kind] then
			seen[session.round.kind] = true
			R.step(2)
			shot(`defense_{session.round.kind}`)
		end
		local answer = Puzzle.solve(session.round)
		R.scheduler:spawnAs("client", function()
			view:_send(answer)
		end)
	end
end
R.step(1)
shot("defense_result")
R.step(8)
local _ = Emergency

-- داخل السيارة
local vehicles = service("VehicleService")
local Spots = R.require("server", R.service("ReplicatedStorage").Shared.Utilities:FindFirstChild("Spots"))
vehicles:SpawnActive(R.player, Spots.Upright("HomeDriveway"))
R.step(0.5)
bot.use(vehicles:Active(R.player).model)
R.step(1.5)
shot("driving")
R.scheduler:spawnAs("client", function()
	bot.client("InputController"):Press("ExitVehicle")
end)
R.step(1)
R.scheduler:spawnAs("client", function()
	phone:OpenViewfinder()
end)
R.step(1)
shot("viewfinder")
for _, e in R.scheduler.errors do
	print("ERROR", e.side, e.message)
end
print(`{device} {width}x{height}: {count} screens`)
for _, p in bot.problems do
	print("PROBLEM", p)
end
process.exit(if #R.scheduler.errors == 0 and #bot.problems == 0 and count >= 32 then 0 else 1)
