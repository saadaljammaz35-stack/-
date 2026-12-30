-- الحياة الحرة بعد القصة: الجوال وكل تطبيقاته، الشراء، السيارات، البيوت، المناوبات، الترقية، المهام الجانبية، والحفظ.
local process = require("@lune/process")
local roblox = require("@lune/roblox")
local Runtime = require("./runtime/Runtime")
local makeBot = require("./runtime/Bot")
local Vector3, CFrame, Enum = roblox.Vector3, roblox.CFrame, roblox.Enum

local began = os.clock()
local passed, failed = 0, {}
local function check(name, ok, detail)
	if ok then
		passed += 1
	else
		table.insert(failed, `{name}{if detail then ` ({detail})` else ""}`)
	end
end
local stores = {}
local R, bot, server, profile
local function attach(prepare, device)
	R = Runtime.new({ place = "builds/ZawalAlKhatar.rbxl", rate = 6, stores = stores, device = device })
	R.startServer()
	R.step(0.5)
	R.join("Player1", 77)
	bot = makeBot(R, {})
	server = function(name)
		return R.require(
			"server",
			R.service("ServerScriptService")
				:FindFirstChild("Server")
				:FindFirstChild("Services")
				:FindFirstChild(name)
		)
	end
	R.waitFor(function()
		return bot.find("ابدأ القصة") or bot.find("كمّل")
	end, 20, "main menu")
	profile = server("DataService"):Get(R.player)
	if prepare then
		prepare(profile)
	end
	bot.click(bot.find("ابدأ القصة") or bot.find("كمّل"))
	R.step(2)
end
local function report(label)
	for _, e in R.scheduler.errors do
		table.insert(failed, `{label}: ERROR {e.side}: {string.sub(e.message, 1, 700)}`)
	end
	for _, w in R.warnings() do
		table.insert(failed, `{label}: WARN {w.side}: {string.sub(w.text, 1, 400)}`)
	end
	for _, p in bot.problems do
		table.insert(failed, `{label}: {p}`)
	end
	table.clear(R.scheduler.errors)
	table.clear(R.logs)
	table.clear(bot.problems)
end
local function spot(name)
	return R.require("server", R.service("ReplicatedStorage").Shared.Utilities:FindFirstChild("Spots"))
		.Upright(name)
end
local function phone(app)
	local controller = bot.client("PhoneController")
	-- مثل اللاعب: يخلص الحوار أو اللوحة المفتوحة قبل ما يطلع الجوال.
	for _ = 1, 60 do
		if controller.IsOpen or not bot.client("UIController"):AnyMenu() then
			break
		end
		local dialogue = bot.client("DialogueController").Current
		if dialogue then
			if #dialogue.options > 0 then
				bot.click("١. ")
			else
				bot.key(Enum.KeyCode.Space)
			end
		end
		R.step(0.5)
	end
	if not controller.IsOpen then
		bot.key(Enum.KeyCode.P)
	end
	if controller.App then
		bot.key(Enum.KeyCode.Backspace)
	end
	R.scheduler:spawnAs("client", function()
		controller:OpenApp(app)
	end)
	R.step(0.3)
	return controller._page
end
local function closePhone()
	if bot.client("PhoneController").IsOpen then
		bot.key(Enum.KeyCode.P)
	end
	R.step(0.5)
end
local function pageButton(page, text, near)
	for _, button in bot.buttons() do
		if button:IsDescendantOf(page) and string.find(button.Text, text, 1, true) then
			if not near then
				return button
			end
			for _, label in button.Parent:GetDescendants() do
				if label:IsA("TextLabel") and string.find(label.Text, near, 1, true) then
					return button
				end
			end
		end
	end
	return nil
end
-- زر التأكيد يحتاج ضغطتين.
local function confirm(page, text, near)
	local button = pageButton(page, text, near)
	if not button then
		return false
	end
	bot.click(button)
	bot.click(button)
	R.step(0.8)
	return true
end
local function nearest(action, from)
	local best, distance = nil, math.huge
	for _, instance in R.instances.getTagged("Interactable") do
		if instance:GetAttribute("Action") == action then
			local d = (bot.positionOf(instance) - from).Magnitude
			if d < distance then
				best, distance = instance, d
			end
		end
	end
	return best, distance
end

local part = process.args[1] or "phone"
attach(function(p)
	p.story.finished, p.story.chapter, p.story.step = true, 9, 1
	p.story.flags.graduated, p.story.flags.night1_won, p.story.flags.knows_father, p.story.flags.ending =
		true, true, true, "home"
	p.inventory.car_keys = 1
	p.money = 1200000
end, part == "touch" and "touch" or nil)
check("free roam begins", bot.client("UIController").Playing)
check("HUD visible", bot.client("UIController")._hud.Enabled)

if part == "phone" then
	for _, app in
		{
			"Calls",
			"Messages",
			"Maps",
			"Bank",
			"News",
			"Camera",
			"Photos",
			"Bag",
			"Tasks",
			"Military",
			"RealEstate",
			"Cars",
			"Alarm",
			"Settings",
		}
	do
		local page = phone(app)
		local count = 0
		for _, child in page:GetDescendants() do
			if child:IsA("TextLabel") or child:IsA("TextButton") then
				count += 1
			end
		end
		check(`app {app} has content`, count >= 1, `{count} labels`)
	end
	-- كل تطبيق معرّف في الإعدادات له ملف.
	local config =
		R.require("client", R.service("ReplicatedStorage").Shared.Config:FindFirstChild("PhoneConfig"))
	check("14 apps configured", #config.Apps == 14, tostring(#config.Apps))
	report("open apps")

	local page = phone("Maps")
	for _, text in { "+", "−", "▶", "▲", "موقعي" } do
		bot.click(pageButton(page, text))
	end
	bot.click(
		pageButton(page, "المدرسة") or pageButton(page, "الحديقة") or pageButton(page, "كم")
	)
	check("map waypoint set", bot.client("UIController"):HasWaypoint())
	check(
		"map credit visible",
		(function()
			for _, label in page:GetDescendants() do
				if label:IsA("TextLabel") and string.find(label.Text, "OpenStreetMap", 1, true) then
					return true
				end
			end
			return false
		end)()
	)
	bot.click(pageButton(phone("Maps"), "إلغاء الوجهة"))
	check("map waypoint cleared", not bot.client("UIController"):HasWaypoint())

	page = phone("Alarm")
	local alarms = #profile.phone.alarms
	bot.click(pageButton(page, "+ ساعة"))
	bot.click(pageButton(page, "أضف منبه"))
	R.step(0.5)
	check("alarm added", #profile.phone.alarms == alarms + 1)
	bot.click(pageButton(page, "أوقفه"))
	R.step(0.5)
	bot.click(pageButton(page, "حذف"))
	R.step(0.5)
	check("alarm removed", #profile.phone.alarms == alarms)

	page = phone("Settings")
	bot.click(pageButton(page, "منخفض"))
	R.step(0.5)
	check("graphics saved", profile.settings.graphics == "LOW", profile.settings.graphics)
	check("graphics applied", bot.client("GraphicsController").LevelName == "LOW")
	bot.click(pageButton(page, "فائق"))
	R.step(0.5)
	check("ultra applied", bot.client("GraphicsController").LevelName == "ULTRA")

	phone("Camera")
	bot.click(pageButton(bot.client("PhoneController")._page, "افتح الكاميرا"))
	R.step(0.3)
	bot.key(Enum.KeyCode.E)
	R.step(0.6)
	check("photo taken", #profile.phone.photos == 1)
	bot.key(Enum.KeyCode.P)
	R.step(0.3)
	check(
		"camera closed, back on foot",
		bot.client("InputController").Context == "foot",
		bot.client("InputController").Context
	)
	page = phone("Photos")
	bot.click(pageButton(page, "شف اللقطة"))
	R.step(1)
	check("photo view overrides the camera", bot.client("CameraController").Override ~= nil)
	R.step(7)
	check("camera returns to player", bot.client("CameraController").Override == nil)

	page = phone("Calls")
	bot.click(pageButton(page, "اتصل"))
	R.step(20)
	bot.key(Enum.KeyCode.Space)
	report("phone actions")

	page = phone("RealEstate")
	local money = profile.money
	check("buy apartment", confirm(page, "اشترِ", "عمارة الحزم"))
	check("apartment owned", table.find(profile.homes.owned, "apartment") ~= nil)
	check("apartment charged", profile.money == money - 145000, `{money} -> {profile.money}`)
	page = phone("RealEstate")
	bot.click(pageButton(page, "اسكن هنا"))
	R.step(0.5)
	check("living in apartment", profile.homes.current == "apartment")
	for _ = 1, 5 do
		local buy = pageButton(bot.client("PhoneController")._page, "اشترِ ووصّل")
		if buy then
			bot.click(buy)
			R.step(0.6)
		end
	end
	local pieces = 0
	for _ in profile.homes.furniture do
		pieces += 1
	end
	check("all furniture bought", pieces == 5, tostring(pieces))
	check(
		"furniture built in the world",
		R.workspace:FindFirstChild("World"):FindFirstChild("PurchasedFurniture") ~= nil
	)

	page = phone("Military")
	check("leave request", pageButton(page, "إجازة يومين") ~= nil)
	bot.click(pageButton(page, "إجازة يومين"))
	R.step(0.5)
	closePhone()
	report("purchases")
elseif part == "endurance" then
	-- نفس الدورة عشر مرات: جوال، سيارة، موت ورجوع. لا شيء يتراكم.
	local vehicles = server("VehicleService")
	local own = { count = 0 }
	for _, side in { "server", "client" } do
		local Signal =
			R.require(side, R.service("ReplicatedStorage").Shared.Utilities:FindFirstChild("Signal"))
		local connect = Signal.Connect
		Signal.Connect = function(self, fn)
			local connection = connect(self, fn)
			own.count += 1
			local disconnect = connection.Disconnect
			connection.Disconnect = function(c)
				if c.Connected then
					own.count -= 1
				end
				disconnect(c)
			end
			return connection
		end
	end
	local function measure()
		local engine = 0
		for signal in R.instances.signals do
			for connection in signal.listeners do
				if connection.Connected then
					engine += 1
				end
			end
		end
		return {
			connections = engine,
			signals = own.count,
			instances = #R.game:GetDescendants(),
			threads = #R.scheduler._heap,
		}
	end
	local record = { id = "endurance", model = "naseem", fuel = 30, plate = "ح ز م ١٢٣", dirt = 0 }
	local readings = {}
	for round = 1, 10 do
		for _, app in { "Maps", "Bank", "Military", "Settings" } do
			phone(app)
		end
		closePhone()
		vehicles:Spawn(R.player, record, spot("GarageStand"))
		R.step(0.5)
		bot.use(vehicles:Active(R.player).model)
		R.step(0.5)
		check(`round {round}: driving`, vehicles:IsDriving(R.player))
		bot.key(Enum.KeyCode.F)
		R.step(0.8)
		local character = R.player.Character
		bot.humanoid().Health = 0
		R.step(5)
		check(`round {round}: new character`, R.player.Character ~= character and character.Parent == nil)
		check(`round {round}: alive`, bot.humanoid().Health > 0)
		local fell = (bot.root().Position - spot("FahdBedSide").Position).Magnitude
		check(`round {round}: back at the last safe spot`, fell < 8, `{fell} studs away`)
		check(`round {round}: can act`, bot.client("InputController").Context == "foot")
		bot.moveTo(spot("GarageStand").Position + Vector3.new(0, 0, 12))
		R.step(4)
		table.insert(readings, measure())
	end
	local warm, last = readings[3], readings[10]
	for _, key in { "connections", "signals", "instances", "threads" } do
		local list = {}
		for _, reading in readings do
			table.insert(list, reading[key])
		end
		print(`  {key}: {table.concat(list, " ")}`)
		-- سبع دورات بعد الإحماء: تسرب اتصال واحد في الدورة يعني +7.
		local slack = if key == "instances" then warm.instances * 0.02 else 5
		check(`{key} do not pile up`, last[key] - warm[key] <= slack, `{warm[key]} -> {last[key]}`)
	end
	report("endurance")
elseif part == "cars" then
	local vehicles = server("VehicleService")
	local page = phone("Cars")
	bot.click(pageButton(page, "معرض السيارات"))
	R.step(0.5)
	local screen = bot.client("PanelController")._screen
	check("dealer opens", screen ~= nil)
	local before, count = profile.money, #profile.vehicles
	check("buy a car", confirm(screen, "اشترِ"))
	check("car owned", #profile.vehicles == count + 1)
	check("car charged", profile.money < before, `{before} -> {profile.money}`)
	bot.moveTo(spot("HomeFront").Position)
	page = phone("Cars")
	bot.click(pageButton(page, "اختر") or pageButton(page, "أحضر"))
	R.step(0.5)
	page = phone("Cars")
	bot.click(pageButton(page, "أحضر السيارة"))
	R.step(2)
	local car = vehicles:Active(R.player)
	check("car summoned", car ~= nil)
	check("car near player", car and (car.model:GetPivot().Position - bot.root().Position).Magnitude < 260)
	closePhone()
	for _, model in { "naseem", "saqr", "wanet", "barq", "dir3" } do
		local record = { id = `test_{model}`, model = model, fuel = 30, plate = "ح ز م ١٢٣", dirt = 0 }
		vehicles:Spawn(R.player, record, spot("GarageStand"))
		R.step(0.4)
		car = vehicles:Active(R.player)
		bot.use(car.model)
		R.step(0.6)
		check(`{model}: enter`, vehicles:IsDriving(R.player))
		check(
			`{model}: vehicle context`,
			bot.client("InputController").Context == "vehicle",
			bot.client("InputController").Context
		)
		for _, item in { { "G", "Engine" }, { "L", "Lights" }, { "B", "Seatbelt" }, { "V", "Windows" } } do
			bot.key(Enum.KeyCode[item[1]])
			R.step(0.3)
			check(`{model}: {item[2]}`, car.model:GetAttribute(item[2]) == true)
		end
		bot.key(Enum.KeyCode.Q)
		R.step(0.4)
		check(`{model}: signal`, car.model:GetAttribute("Signal") == "left")
		bot.key(Enum.KeyCode.H, 0.6)
		bot.key(Enum.KeyCode.T)
		R.step(1)
		bot.key(Enum.KeyCode.F)
		R.step(0.8)
		check(`{model}: exit`, not vehicles:IsDriving(R.player))
		report(model)
	end
	-- الوقود والغسيل
	vehicles:SpawnActive(R.player, spot("StationPump"))
	R.step(0.4)
	car = vehicles:Active(R.player)
	car.model:SetAttribute("Fuel", 3)
	car.record.fuel = 3
	local pump = nearest("Refuel", spot("StationPump").Position)
	check("fuel pump exists", pump ~= nil)
	bot.use(pump)
	R.step(1)
	check(
		"refuel fills the tank",
		car.model:GetAttribute("Fuel") > 20,
		tostring(car.model:GetAttribute("Fuel"))
	)
	vehicles:SpawnActive(R.player, spot("CarWashFront"))
	R.step(0.4)
	car = vehicles:Active(R.player)
	car.record.dirt = 0.8
	local wash, away = nearest("CarWash", spot("CarWashFront").Position)
	check("car wash exists", wash ~= nil, tostring(away))
	bot.use(wash)
	R.step(12)
	check("wash cleans the car", car.record.dirt < 0.1, tostring(car.record.dirt))
	report("services")
elseif part == "missions" then
	local config =
		R.require("server", R.service("ReplicatedStorage").Shared.Config:FindFirstChild("SideMissionsConfig"))
	local story = server("StoryService")
	local missionsService = server("MissionService")
	profile.story.flags.pilot = true
	for _, mission in config do
		local was = profile.money
		if not story:StartSide(R.player, mission.id) then
			local reason = {}
			for key in profile.story.flags do
				table.insert(reason, key)
			end
			check(
				`side {mission.id} starts`,
				false,
				`conditions not met with flags {table.concat(reason, ",")}`
			)
			continue
		end
		local limit = R.scheduler.now + 260
		while story._side[R.player] and R.scheduler.now < limit do
			local dialogue = bot.client("DialogueController").Current
			local job = missionsService.Jobs[R.player] and missionsService.Jobs[R.player].side
			if dialogue then
				if #dialogue.options > 0 then
					bot.click("١. ")
				else
					bot.key(Enum.KeyCode.Space)
					bot.key(Enum.KeyCode.Space)
				end
			elseif bot.client("PanelController")._screen then
				bot.click("✕")
			elseif job and not job.finished then
				local o = job.objective
				if o.kind == "talk" then
					local agent = server("NPCService").Agents[o.npc]
					bot.moveTo(agent.position + Vector3.new(0, 1, 5), agent.position)
					R.step(3)
					if agent.model then
						bot.use(agent.model)
					end
				elseif o.kind == "reach" then
					if o.vehicle then
						local vehicles = server("VehicleService")
						if not vehicles:IsDriving(R.player) then
							vehicles:SpawnActive(R.player, spot("HomeFront"))
							R.step(0.4)
							bot.use(vehicles:Active(R.player).model)
							R.step(0.5)
						end
						local car = vehicles:Active(R.player)
						car.model:PivotTo(CFrame.new(spot(o.spot).Position))
						R.player.Character:PivotTo(car.seat.CFrame * CFrame.new(0, 2, 0))
					else
						bot.moveTo(spot(o.spot).Position)
					end
					R.step(1)
				elseif o.kind == "item" then
					server("InventoryService"):Add(R.player, o.item)
					R.step(1)
				elseif o.kind == "interact" then
					local vehicles = server("VehicleService")
					local target = nearest(o.action, spot(o.spot).Position)
					vehicles:SpawnActive(R.player, spot(o.spot))
					R.step(0.4)
					bot.use(target)
					R.step(1)
				else
					check(`side {mission.id} objective kind {o.kind}`, false)
					break
				end
			else
				R.step(0.5)
			end
		end
		check(`side {mission.id} completes`, story._side[R.player] == nil)
		check(
			`side {mission.id} rewards`,
			mission.reward.money == nil or profile.money > was - 200,
			`{was} -> {profile.money}`
		)
		report(mission.id)
	end
elseif part == "service" then
	-- مناوبات ثم ترقية ثم نوم وراتب ثم تقاعد.
	local military = server("MilitaryService")
	local emergency = server("EmergencyService")
	local logic =
		R.require("server", R.service("ReplicatedStorage").Shared.Utilities:FindFirstChild("PuzzleLogic"))
	server("PlayerService"):SetOutfit(R.player, "military")
	local function shift()
		profile.needs.energy, profile.needs.hunger = 100, 100
		bot.moveTo(spot("OpsRoom").Position)
		R.step(0.5)
		local page = phone("Military")
		bot.click(pageButton(page, "ابدأ مناوبة"))
		R.step(1)
		local shifts = profile.service.shifts
		bot.use(server("WorldStateService"):Find("defense_console"))
		local limit = R.scheduler.now + 200
		while military._shift[R.player] and R.scheduler.now < limit do
			local session = emergency._sessions[R.player]
			local view = bot.client("EmergencyController").View
			if session and session.round and view and view.index == session.round.index and not view.sent then
				R.scheduler:spawnAs("client", function()
					view:_send(logic.solve(session.round))
				end)
			end
			R.step(0.4)
		end
		return profile.service.shifts == shifts + 1
	end
	check("shift completes", shift())
	report("shift")
	profile.xp, profile.discipline, profile.reputation = 99999, 100, 100
	profile.service.shifts = 40
	server("DataService"):Touch(R.player)
	R.step(0.5)
	local page = phone("Military")
	local rank = profile.rank
	local attend = pageButton(page, "احضر حفل الترقية")
	check("promotion offered", attend ~= nil, bot.client("PhoneController").App)
	if attend then
		bot.click(attend)
		R.step(16)
		check("promoted", profile.rank == rank + 1, `{rank} -> {profile.rank}`)
	end
	report("promotion")
	profile.rank = 5
	local bed = server("WorldStateService"):Find("bed_fahd")
	local day, money = server("TimeService").Day, profile.money
	for _ = 1, 4 do
		bot.use(bed)
		R.step(6)
		server("TimeService"):AdvanceTo(22)
		R.step(1)
	end
	check(
		"days pass with sleep",
		server("TimeService").Day >= day + 3,
		`{day} -> {server("TimeService").Day}`
	)
	check("salary paid", profile.money > money, `{money} -> {profile.money}`)
	page = phone("Military")
	check("retire", confirm(page, "اطلب التقاعد"))
	R.step(1)
	check("retired", profile.service.retired == true)
	report("retirement")
elseif part == "touch" then
	-- شاشة لمس: أزرار ظاهرة، والقفل على وضع اللمس.
	check("touch device detected", bot.client("InputController").Device == "touch")
	for _, name in { "تفاعل", "ركض", "انحنِ", "جوال" } do
		check(`touch button {name}`, bot.find(name) ~= nil)
	end
	local controller = bot.client("PhoneController")
	bot.find("جوال").InputBegan
		:Fire({ UserInputType = Enum.UserInputType.Touch, KeyCode = Enum.KeyCode.Return })
	R.step(0.5)
	check("phone opens by touch", controller.IsOpen)
	report("touch")
elseif part == "doors" then
	-- كل باب ودرج ونور ومقعد في بيت العائلة يستجيب ويحفظ حالته.
	local home = R.workspace:FindFirstChild("World"):FindFirstChild("Buildings"):FindFirstChild("home")
	local used = {}
	for _, instance in R.instances.getTagged("Interactable") do
		local action = instance:GetAttribute("Action")
		if
			instance:IsDescendantOf(home)
			and (
				action == "OpenDoor"
				or action == "OpenDrawer"
				or action == "OpenGarage"
				or action == "ToggleLight"
				or action == "Sit"
				or action == "WatchTV"
				or action == "DrinkCoffee"
				or action == "EatFood"
			)
		then
			if
				instance:GetAttribute("StoryOnly")
				or instance:GetAttribute("Locked")
				or instance:GetAttribute("LinkedId")
			then
				continue
			end
			used[action] = (used[action] or 0) + 1
			local before = instance:GetAttribute("State")
			bot.use(instance)
			R.step(0.3)
			if action == "OpenDoor" or action == "OpenGarage" or action == "OpenDrawer" then
				check(`{action} {instance:GetFullName()} toggles`, instance:GetAttribute("State") ~= before)
			end
			if bot.humanoid().SeatPart then
				R.unseat(bot.humanoid())
			end
		end
	end
	local summary = {}
	for action, count in used do
		table.insert(summary, `{action}={count}`)
	end
	print(`  home interactables: {table.concat(summary, " ")}`)
	check("home has many interactables", (used.OpenDoor or 0) >= 6 and (used.ToggleLight or 0) >= 6)
	report("home")
end

-- الخروج والرجوع: كل شيء محفوظ.
if part ~= "touch" then
	local before = R.deep(profile)
	R.leave()
	R.step(4)
	attach()
	for _, key in { "money", "rank", "outfit" } do
		check(`{key} saved`, profile[key] == before[key], `{before[key]} -> {profile[key]}`)
	end
	check("vehicles saved", #profile.vehicles == #before.vehicles)
	check("homes saved", #profile.homes.owned == #before.homes.owned)
	check("retirement saved", profile.service.retired == before.service.retired)
	report("rejoin")
end

print(`{part}: {passed} passed, {#failed} failed (real {string.format("%.0f", os.clock() - began)}s)`)
for index, text in failed do
	if index <= 25 then
		print(`  FAIL {text}`)
	end
end
process.exit(if #failed == 0 then 0 else 1)
