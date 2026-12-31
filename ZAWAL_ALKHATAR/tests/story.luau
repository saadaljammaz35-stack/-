-- يلعب القصة كاملة من القائمة الرئيسية إلى النهاية عبر الواجهة الحقيقية، على الخادم والعميل معًا.
-- الاستخدام: lune run tests/story <good|bad|seed> [chapter] [--rejoin] [--verbose]
local process = require("@lune/process")
local roblox = require("@lune/roblox")
local Runtime = require("./runtime/Runtime")
local SceneExport = require("./runtime/SceneExport")
local makeBot = require("./runtime/Bot")
local Vector3, CFrame, Enum = roblox.Vector3, roblox.CFrame, roblox.Enum

local policy = process.args[1] or "good"
local startChapter, endChapter = string.match(process.args[2] or "1-8", "^(%d)%-?(%d?)$")
startChapter, endChapter = tonumber(startChapter), tonumber(endChapter) or 8
local rejoin = table.find(process.args, "--rejoin") ~= nil
local verbose = table.find(process.args, "--verbose") ~= nil
-- --shots=<folder>: يصدّر منتصف كل لقطة سينمائية وكاميرا حوار لمعاينتها.
local shotsFolder
for _, item in process.args do
	shotsFolder = shotsFolder or string.match(item, "^%-%-shots=(.+)$")
end
local pendingShots, shotCount = {}, 0
local seed = tonumber(policy)
local random = seed and seed * 7919 or 1
local function roll(n)
	random = (random * 1103515245 + 12345) % 2147483648
	return random // 65536 % n + 1
end
local began = os.clock()
local stores = {}
local report = { objectives = 0, dialogues = 0, defenses = 0, calls = 0, cinematics = 0, rejoins = 0 }
local problems, seen = {}, {}
local R, bot, server

local function note(text)
	if verbose then
		print(string.format("%7.1f  %s", R.scheduler.now, text))
	end
end

local function attach()
	R = Runtime.new({
		place = "builds/ZawalAlKhatar.rbxl",
		rate = 6,
		stores = stores,
		device = policy == "bad" and "gamepad" or nil,
		meshes = not rejoin, -- الدخول المتكرر يفحص الحفظ، والأشكال تأكل ذاكرة الجهاز بدون فائدة هنا
	})
	R.onRemote = function(name, _, data)
		if name == "Cinematic" and shotsFolder and data.shots then
			local at = R.scheduler.now + 0.3
			table.clear(pendingShots)
			for index, shot in data.shots do
				table.insert(pendingShots, {
					at = at + (if data.hold then 0.5 else math.min(shot.duration * 0.6, 3)),
					name = `{data.id}_{index}`,
					data = shot,
				})
				at += shot.duration
			end
		end
		if name == "Cinematic" and not data.release and not data.hold then
			report.cinematics += 1
			R.cinematic =
				{ id = data.id, at = R.scheduler.now, duration = data.duration, skippable = data.skippable }
		elseif name == "StoryEvent" and data.kind == "ending" then
			report.ending = data.title
		elseif name == "Notify" or name == "PhoneEvent" and data.text then
			note(`[{name}] {data.text}`)
		end
	end
	R.onStep = function()
		local item = pendingShots[1]
		if item and R.scheduler.now >= item.at then
			table.remove(pendingShots, 1)
			shotCount += 1
			local camera = R.workspace.CurrentCamera
			local file = string.format("%s/%d_%02d_%s.json", shotsFolder, startChapter, shotCount, item.name)
			local inside = SceneExport(R, file, camera.CFrame, camera.FieldOfView, 420)
			if inside then
				table.insert(problems, `camera inside {inside} in shot {item.name}`)
			end
		end
	end
	R.startServer()
	R.step(0.5)
	assert(R.workspace:GetAttribute("ServerReady"), "server did not start")
	R.join("Player1", 77)
	bot = makeBot(R, { log = verbose })
	bot.problems = problems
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
end

local function collectWarnings()
	for _, w in R.warnings() do
		-- الأشكال مقفلة عمدًا في الدخول المتكرر
		if not (rejoin and string.find(w.text, "الأشكال الناعمة", 1, true)) then
			table.insert(problems, `WARN {w.side}: {w.text}`)
		end
	end
end

local function profile()
	return server("DataService"):Get(R.player)
end

local function begin()
	local button = bot.find("ابدأ") or bot.find("كمّل")
	assert(button, "no begin button")
	bot.click(button)
	R.step(1.5)
end

local handled = {}
local spotFrame = function(name)
	return R.require("server", R.service("ReplicatedStorage").Shared.Utilities:FindFirstChild("Spots"))
		.Upright(name)
end

local function car()
	return server("VehicleService"):Active(R.player)
end

local function drive(target)
	local vehicle = car()
	if not vehicle then
		bot.problem("no car available for a driving objective")
		return
	end
	if not server("VehicleService"):IsDriving(R.player) then
		bot.use(vehicle.model)
		R.step(0.5)
		if not server("VehicleService"):IsDriving(R.player) then
			bot.problem("could not enter the car")
			return
		end
	end
	if not vehicle.model:GetAttribute("Engine") then
		bot.key(Enum.KeyCode.G)
		R.step(0.4)
		if not vehicle.model:GetAttribute("Engine") then
			bot.problem("engine did not start with G")
		end
	end
	-- يمشي بسرعة 100 كم/س تقريبًا فوق خط مستقيم: يكفي لتشغيل المرور والبث والمكالمات أثناء الطريق.
	for _ = 1, 400 do
		if not server("VehicleService"):IsDriving(R.player) then
			return
		end
		local at = vehicle.model:GetPivot().Position
		local offset = (target - at) * Vector3.new(1, 0, 1)
		if offset.Magnitude < 25 then
			break
		end
		local nextAt = at + offset.Unit * math.min(offset.Magnitude, 100)
		vehicle.model:PivotTo(CFrame.lookAt(nextAt, nextAt + offset))
		R.player.Character:PivotTo(vehicle.seat.CFrame * CFrame.new(0, 2, 0))
		R.step(1)
		if bot.busy() then
			bot.respond()
		end
	end
end

local function interactable(o)
	local world = server("WorldStateService")
	for _, id in o.interact or {} do
		local instance = world:Find(id)
		if instance then
			return instance
		end
		bot.problem(`interact id {id} not found in the world`)
	end
	local best, bestDistance = nil, math.huge
	local here = bot.root().Position
	for _, instance in R.instances.getTagged("Interactable") do
		if instance:GetAttribute("Action") == o.action then
			local d = (bot.positionOf(instance) - here).Magnitude
			if d < bestDistance then
				best, bestDistance = instance, d
			end
		end
	end
	return best
end

function bot_busy_install()
	bot.busy = function()
		local dialogue = bot.client("DialogueController").Current
		local phone = bot.client("PhoneController")
		local view = bot.client("EmergencyController").View
		return dialogue
			or bot.client("PanelController")._screen
			or phone._callCard and bot.find("رد")
			or view
			or R.cinematic
	end
	bot.respond = function()
		if bot.client("PanelController")._screen and not bot.client("DialogueController").Current then
			R.step(1)
			bot.click("✕")
			return
		end
		local dialogue = bot.client("DialogueController").Current
		if dialogue then
			report.dialogues += 1
			if #dialogue.options > 0 then
				local index = if policy == "good"
					then 1
					elseif policy == "bad" then #dialogue.options
					else roll(#dialogue.options)
				local prefix = ({ "١", "٢", "٣", "٤" })[index] .. ". "
				R.step(0.3)
				note(`choice {index}/{#dialogue.options}: {dialogue.options[index]}`)
				bot.click(prefix)
			else
				bot.key(Enum.KeyCode.Space)
				bot.key(Enum.KeyCode.Space)
			end
			R.step(0.3)
			return
		end
		if bot.client("PhoneController")._callCard and bot.find("رد") then
			report.calls += 1
			R.step(1)
			bot.click(if policy == "bad" or seed and roll(2) == 1 then "رفض" else "رد")
			R.step(0.5)
			return
		end
		local view = bot.client("EmergencyController").View
		if view then
			local session = server("EmergencyService")._sessions[R.player]
			local round = session and session.round
			if round and view.index == round.index and not view.sent then
				if policy ~= "bad" and not (seed and roll(3) == 1) then
					local logic = R.require(
						"server",
						R.service("ReplicatedStorage").Shared.Utilities:FindFirstChild("PuzzleLogic")
					)
					local answer = logic.solve(round)
					local buttons = {}
					for _, button in bot.buttons() do
						if button:IsDescendantOf(view.area) then
							table.insert(buttons, button)
						end
					end
					if round.kind == "match" then
						for _, button in buttons do
							if button.LayoutOrder == answer then
								bot.click(button)
							end
						end
					elseif round.kind == "sequence" or round.kind == "team" then
						if round.kind == "sequence" then
							R.step(0.8 + 0.52 * #answer)
						end
						for _, index in answer do
							for _, button in buttons do
								if button.LayoutOrder == -index then
									bot.click(button)
								end
							end
						end
					else
						-- التوقيت: ينتظر العلامة تدخل المنطقة ثم يضغط، مثل اللاعب.
						for _ = 1, 400 do
							R.step(0.02)
							local marker
							for _, child in view.area:GetDescendants() do
								if
									child:IsA("Frame")
									and child.AnchorPoint.X == 0.5
									and child.Size.Y.Offset == 18
								then
									marker = child
								end
							end
							if
								marker
								and math.abs(marker.Position.X.Scale - round.secret.center)
									< round.secret.width / 2
							then
								bot.click(buttons[1])
								break
							end
						end
					end
					if not view.sent then
						bot.problem(`defense {round.kind}: the UI did not send an answer`)
					end
				end
			end
			R.step(0.5)
			return
		end
		if R.cinematic then
			local c = R.cinematic
			if (policy == "bad" or seed) and c.skippable then
				R.step(1.5)
				bot.key(if policy == "bad" then Enum.KeyCode.ButtonY else Enum.KeyCode.Space)
				R.step(1)
			else
				R.step(math.max(0.2, c.at + c.duration + 0.8 - R.scheduler.now))
			end
			if R.cinematic == c then
				R.cinematic = nil
			end
			return
		end
	end
end

local function outfit(o)
	bot.use(interactable(o))
	R.step(0.4)
	local names = { military = "البدلة العسكرية" }
	local clicked = false
	for _, button in bot.buttons() do
		if button.Text == "البس" and button.Parent then
			for _, label in button.Parent:GetDescendants() do
				if label:IsA("TextLabel") and label.Text == names[o.item] then
					clicked = bot.click(button)
					break
				end
			end
		end
	end
	if not clicked then
		bot.problem("wardrobe panel did not offer the uniform")
	end
	R.step(0.5)
end

local Do = {}
function Do.interact(o)
	local instance = interactable(o)
	if instance then
		if server("VehicleService"):IsDriving(R.player) then
			bot.key(Enum.KeyCode.F)
			R.step(0.6)
		end
		bot.use(instance)
	end
end
function Do.outfit(o)
	outfit(o)
end
function Do.item(o)
	if o.interact then
		Do.interact(o)
		return
	end
	local counter
	for _, instance in R.instances.getTagged("Interactable") do
		if
			instance:GetAttribute("Action") == "OpenShop"
			and (bot.positionOf(instance) - spotFrame(o.spot).Position).Magnitude < 40
		then
			counter = instance
		end
	end
	if not counter then
		bot.problem(`no shop counter near {o.spot}`)
		return
	end
	bot.use(counter)
	R.step(0.5)
	local economy =
		R.require("server", R.service("ReplicatedStorage").Shared.Config:FindFirstChild("EconomyConfig"))
	for _, item in economy.Shop do
		if item.id == o.item then
			for _, button in bot.buttons() do
				if button.Text == "اشترِ" then
					for _, label in button.Parent:GetDescendants() do
						if label:IsA("TextLabel") and label.Text == item.name then
							bot.click(button)
						end
					end
				end
			end
		end
	end
	R.step(0.4)
	bot.click("✕")
end
function Do.talk(o)
	local npcs = server("NPCService")
	local agent = npcs.Agents[o.npc]
	if not agent then
		bot.problem(`no agent {o.npc}`)
		return
	end
	if server("VehicleService"):IsDriving(R.player) then
		bot.key(Enum.KeyCode.F)
		R.step(0.5)
	end
	if not agent.model or (agent.position - bot.root().Position).Magnitude > 60 then
		bot.moveTo(agent.position + Vector3.new(0, 1, 5), agent.position)
		R.waitFor(function()
			return agent.model
		end, 25, `{o.npc} to appear (state {agent.machine.State}, spot {agent.spot})`)
		R.step(0.5)
	end
	bot.use(agent.model)
end
function Do.enter()
	local vehicle = car()
	if vehicle then
		bot.use(vehicle.model)
	end
end
function Do.reach(o)
	local target = spotFrame(o.spot).Position
	if o.vehicle then
		drive(target)
	else
		if server("VehicleService"):IsDriving(R.player) then
			drive(target)
			if (bot.root().Position - target).Magnitude > (o.radius or 12) then
				bot.key(Enum.KeyCode.F)
				R.step(0.5)
				bot.moveTo(target)
			end
		else
			bot.moveTo(target)
		end
	end
	R.step(0.8)
end
Do["repair"] = function()
	for _, box in R.instances.getTagged("PowerBox") do
		if box:GetAttribute("Broken") then
			bot.use(box)
			R.step(1)
			return
		end
	end
	R.step(1)
end
function Do.rescue(_, job)
	for id, rescued in job.people do
		if not rescued then
			local agent = server("NPCService").Agents[id]
			bot.moveTo(agent.position + Vector3.new(0, 1, 5), agent.position)
			R.waitFor(function()
				return agent.model
			end, 20, `{id} to appear`)
			bot.use(agent.model)
			return
		end
	end
end
function Do.time()
	R.step(5)
end

attach()
bot_busy_install()
if startChapter > 1 then
	local p = profile()
	p.story.chapter, p.story.step = startChapter, 1
	p.story.flags.graduated = true
	p.inventory.car_keys = 1
end
begin()

local lastProgress, lastKey, lastJob = R.scheduler.now, "", nil
local chapterStart = {}
while true do
	local p = profile()
	if not p then
		bot.problem("profile vanished")
		break
	end
	if p.story.finished or p.story.chapter > endChapter then
		break
	end
	if not chapterStart[p.story.chapter] then
		chapterStart[p.story.chapter] = R.scheduler.now
		print(
			string.format(
				"  chapter %d at %.0fs (real %.0fs)",
				p.story.chapter,
				R.scheduler.now,
				os.clock() - began
			)
		)
	end
	local jobs = server("MissionService").Jobs[R.player]
	local job = jobs and jobs.story
	local key = `{p.story.chapter}.{p.story.step}.{server("StoryService")._runners[R.player] and server(
		"StoryService"
	)._runners[R.player].executed}.{job and job.progress}`
	if key ~= lastKey then
		lastKey, lastProgress = key, R.scheduler.now
	elseif R.scheduler.now - lastProgress > 150 then
		local step = p.story.step
		local runner = server("StoryService")._runners[R.player]
		bot.problem(
			`STUCK chapter {p.story.chapter} step {step} objective {job and job.objective.id} executed {runner and runner.executed}`
		)
		break
	end
	if bot.busy() then
		bot.respond()
	elseif job and not job.finished and R.scheduler.now - (handled[job] or -100) > 6 then
		if job ~= lastJob then
			lastJob = job
			report.objectives += 1
			note(`objective {job.objective.id}: {job.objective.text}`)
			R.step(1)
		end
		handled[job] = R.scheduler.now
		local action = assert(Do[job.objective.kind], `no driver for objective kind {job.objective.kind}`)
		local ok, message = pcall(action, job.objective, job)
		if not ok then
			bot.problem(`{job.objective.id}: {message}`)
		end
		if rejoin and job.finished and not seen[job.objective.id] then
			seen[job.objective.id] = true
			-- يطلع من السيرفر بعد كل هدف ويرجع في سيرفر جديد بنفس الحفظ.
			R.step(0.6)
			local before = { chapter = p.story.chapter, step = p.story.step, money = p.money }
			R.leave()
			R.step(3)
			for _, e in R.scheduler.errors do
				table.insert(problems, `ERROR {e.side}: {e.message}`)
			end
			collectWarnings()
			attach()
			bot_busy_install()
			local after = profile()
			if
				after.story.chapter < before.chapter
				or (after.story.chapter == before.chapter and after.story.step < before.step)
				or after.money < before.money
			then
				bot.problem(
					`progress lost after rejoin at {job.objective.id}: {before.chapter}.{before.step} -> {after.story.chapter}.{after.story.step}`
				)
			end
			report.rejoins += 1
			begin()
			lastKey, lastProgress = "", R.scheduler.now
		end
	else
		R.step(0.5)
	end
	if os.clock() - began > 100 then
		print("stopped: real-time limit")
		break
	end
end

R.step(15)
local p = profile()
for _, e in R.scheduler.errors do
	table.insert(problems, `ERROR {e.side}: {e.message}`)
end
collectWarnings()
print(
	string.format(
		"policy=%s finished=%s ending=%s (%s) virtual=%.0fs real=%.0fs",
		policy,
		tostring(p.story.finished),
		tostring(p.story.flags.ending),
		tostring(report.ending),
		R.scheduler.now,
		os.clock() - began
	)
)
print(
	string.format(
		"objectives=%d dialogue-lines=%d calls=%d cinematics=%d rejoins=%d money=%d rank=%d xp=%d wins=%d losses=%d",
		report.objectives,
		report.dialogues,
		report.calls,
		report.cinematics,
		report.rejoins,
		p.money,
		p.rank,
		p.xp,
		p.service.wins,
		p.service.losses
	)
)
print(
	string.format(
		"cpu server=%.1fs client=%.1fs remote bytes=%d",
		R.scheduler.cpu.server,
		R.scheduler.cpu.client,
		R.stats.bytes
	)
)
if verbose then
	local rows = {}
	for source, seconds in R.profile do
		table.insert(rows, {
			string.match(source, '([%w]+)"%](:%d+)$') and string.gsub(source, '^.*%.(%w+)"%]', "%1")
				or source,
			seconds,
		})
	end
	table.sort(rows, function(a, b)
		return a[2] > b[2]
	end)
	for index = 1, math.min(10, #rows) do
		print(string.format("  %-28s %.2fs", rows[index][1], rows[index][2]))
	end
end
local unique, order = {}, {}
for _, text in problems do
	local short = string.gsub(text, "^%[%d+%] ", "")
	if not unique[short] then
		table.insert(order, short)
	end
	unique[short] = (unique[short] or 0) + 1
end
print(`problems: {#order}`)
for _, text in order do
	print(`  ({unique[text]}x) {string.sub(text, 1, 900)}`)
end
process.exit(if #order == 0 and (p.story.finished or p.story.chapter > endChapter) then 0 else 1)
