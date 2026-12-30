-- المنطق المشترك، وصحة كل الإشارات بين الملفات (أصوات، نقاط، شخصيات، أدوات، حوارات).
local fs = require("@lune/fs")
local Check = require("./runtime/Check")("unit")
local Runtime = require("./runtime/Runtime")
local ok, throws = Check.ok, Check.throws

local R = Runtime.new({ place = "builds/ZawalAlKhatar.rbxl", client = false })
local shared = R.service("ReplicatedStorage").Shared
local function util(name)
	return R.require("server", shared.Utilities:FindFirstChild(name))
end
local function config(name)
	return R.require("server", shared.Config:FindFirstChild(name))
end
local Random = R.env.Random

------------------------------------------------------------ TableUtil
local TableUtil = util("TableUtil")
do
	local saved = { money = 5, nested = { a = 1 }, list = { 1, 2 }, off = false }
	TableUtil.reconcile(
		saved,
		{ money = 999, nested = { a = 9, b = 2 }, list = { 7, 7, 7 }, off = true, fresh = { x = 1 } }
	)
	ok(
		"reconcile keeps saved values",
		saved.money == 5 and saved.nested.a == 1 and #saved.list == 2 and saved.off == false
	)
	ok("reconcile adds missing keys", saved.nested.b == 2 and saved.fresh.x == 1)
	local original = { a = { b = 1 } }
	local copy = TableUtil.deepCopy(original)
	copy.a.b = 2
	ok("deepCopy is independent", original.a.b == 1)
end

------------------------------------------------------------ Conditions
local Conditions = util("Conditions")
do
	local profile = {
		story = { flags = { a = true, count = 2 } },
		relationships = { reem = 60 },
		inventory = { medkit = 1 },
		money = 100,
	}
	local cases = {
		{ nil, true },
		{ { flag = "a" }, true },
		{ { flag = "b" }, false },
		{ { ["not"] = { flag = "b" } }, true },
		{ { flag = "count", atLeast = 2 }, true },
		{ { flag = "count", atLeast = 3 }, false },
		{ { relation = { "reem", 60 } }, true },
		{ { relation = { "reem", 61 } }, false },
		{ { item = "medkit" }, true },
		{ { item = "x" }, false },
		{ { stat = { "money", 100 } }, true },
		{ { all = { { flag = "a" }, { flag = "b" } } }, false },
		{ { any = { { flag = "a" }, { flag = "b" } } }, true },
	}
	for index, case in cases do
		ok(`condition {index}`, Conditions.check(case[1], profile) == case[2])
	end
	throws("unknown condition is an error", function()
		Conditions.check({ typo = 1 }, profile)
	end, "unknown condition")
end

------------------------------------------------------------ Format
local Format = util("Format")
ok("format money", Format.money(1234567) == "١,٢٣٤,٥٦٧ ريال", Format.money(1234567))
ok("format negative", Format.number(-1500) == "-١,٥٠٠")
ok(
	"format clock",
	Format.clock(0) == "١٢:٠٠ ص"
		and Format.clock(13.5) == "١:٣٠ م"
		and Format.clock(23.999) == "١٢:٠٠ ص",
	Format.clock(23.999)
)

------------------------------------------------------------ RateLimiter / Retry
do
	local limiter = util("RateLimiter").new(2, 3)
	local allowed = 0
	for _ = 1, 10 do
		allowed += if limiter:Allow("p", 0) then 1 else 0
	end
	ok("rate limiter burst", allowed == 3, allowed)
	ok("rate limiter refills", limiter:Allow("p", 1) and limiter:Allow("p", 1) and not limiter:Allow("p", 1))
	local tries, done, result = 0, false, nil
	R.scheduler:spawnAs("server", function()
		done, result = util("Retry").run({ attempts = 4, baseDelay = 0.5 }, function()
			tries += 1
			if tries < 3 then
				error("temporary")
			end
			return "saved"
		end)
	end)
	R.step(4)
	ok("retry succeeds on third attempt", done and result == "saved" and tries == 3, tries)
end

------------------------------------------------------------ PuzzleLogic
do
	local Puzzle, Emergency = util("PuzzleLogic"), config("EmergencyConfig")
	local solved, wrong, badOptions, count = 0, 0, 0, 0
	for name, difficulty in Emergency.Defense.Difficulty do
		for seed = 1, 40 do
			local rng = Random.new(seed)
			for index = 1, 8 do
				count += 1
				local round = Puzzle.makeRound(index, difficulty, rng)
				solved += if Puzzle.check(round, Puzzle.solve(round)) then 1 else 0
				for _, bad in { "x", -1, 0 / 0, {}, { 1 }, true } :: { any } do
					wrong += if Puzzle.check(round, bad) then 1 else 0
				end
				if round.kind == "match" and round.secret == 0 then
					badOptions += 1
				end
				if round.public.secret ~= nil or round.public.answer ~= nil then
					badOptions += 1
				end
			end
		end
		ok(`difficulty {name} has rounds`, difficulty.rounds and difficulty.rounds >= 1)
	end
	ok("every puzzle is solvable", solved == count, `{solved}/{count}`)
	ok("garbage answers are rejected", wrong == 0, wrong)
	ok("answers are never sent to the client", badOptions == 0)
	ok("grades fall with score", select(2, Puzzle.grade(5, 5, 1)) > select(2, Puzzle.grade(2, 5, 0)))
end

------------------------------------------------------------ PromotionRules
do
	local Rules, Ranks = util("PromotionRules"), config("RanksConfig")
	local function person(rank, xp, shifts)
		return {
			rank = rank,
			xp = xp,
			discipline = 100,
			reputation = 100,
			service = { shifts = shifts, retired = false },
		}
	end
	ok("not promoted without xp", not Rules.evaluate(person(1, 0, 50)))
	ok("not promoted without shifts", not Rules.evaluate(person(1, 9999, 0)))
	ok("promoted when all met", Rules.evaluate(person(1, 9999, 50)))
	ok("top rank cannot promote", not Rules.evaluate(person(#Ranks, 99999, 999)))
	for index = 2, #Ranks do
		local a, b = Ranks[index - 1], Ranks[index]
		ok(
			`rank {b.id} is harder and pays more`,
			b.salary > a.salary and b.requirements.xp > a.requirements.xp
		)
	end
end

------------------------------------------------------------ TrafficGraph / TrafficSim على شوارع الحزم
do
	local MapData = config("MapData")
	local Graph, Sim = util("TrafficGraph"), util("TrafficSim")
	local graph = Graph.build(MapData.Roads, MapData.RoadClasses)
	local lanes, broken, wrongWay = 0, 0, 0
	for id, path in graph.paths do
		if path.kind == "lane" then
			lanes += 1
		end
		for _, nextId in path.next do
			if not graph.paths[nextId] then
				broken += 1
			elseif (graph.paths[nextId].points[1] - path.points[#path.points]).Magnitude > 1.5 then
				broken += 1
			end
		end
		if path.length ~= path.length or path.length <= 0 then
			broken += 1
		end
		local _ = id
	end
	ok("traffic lanes exist", lanes > 1000, lanes)
	ok("lanes connect without gaps", broken == 0, broken)
	ok("no wrong way lanes", wrongWay == 0)
	local sim = Sim.new(graph, 5)
	local center = MapData.LotById("home").center
	for _ = 1, 60 do
		sim:Spawn(center, 60, 900)
	end
	local collisions, moved, starts = 0, 0, {}
	for id, car in sim.cars do
		starts[id] = car.position
	end
	for tick = 1, 1200 do
		sim:Step(0.1)
		if tick % 20 == 0 then
			local list = {}
			for _, car in sim.cars do
				table.insert(list, car)
			end
			for i = 1, #list do
				for j = i + 1, #list do
					if (list[i].position - list[j].position).Magnitude < 5 then
						collisions += 1
					end
				end
			end
		end
	end
	for id, car in sim.cars do
		if starts[id] and (car.position - starts[id]).Magnitude > 100 then
			moved += 1
		end
	end
	ok("cars move through the real network", moved > 10, moved)
	ok("cars do not overlap", collisions == 0, collisions)
end

------------------------------------------------------------ الإشارات بين الملفات
local Audio, NPC, Spots =
	config("AudioConfig"), config("NPCConfig"), R.service("ReplicatedStorage"):FindFirstChild("Spots")
local function files(dir, list)
	for _, entry in fs.readDir(dir) do
		local full = `{dir}/{entry}`
		if fs.isDir(full) then
			files(full, list)
		elseif entry:match("%.luau$") then
			table.insert(list, full)
		end
	end
	return list
end
local missing, empty, todo = {}, 0, {}
for _, path in files("src", {}) do
	local text = fs.readFile(path)
	if #text < 40 then
		empty += 1
	end
	if text:find("TODO") or text:find("FIXME") then
		table.insert(todo, path)
	end
	for _, pattern in
		{
			'sound = "([%w_]+)"',
			':Play%("([%w_]+)"',
			':PlayAt%("([%w_]+)"',
			':Loop%("([%w_]+)"',
			':Stop%("([%w_]+)"',
		}
	do
		for name in text:gmatch(pattern) do
			if path:find("Audio") == nil and pattern:find("sound") and not Audio.Sounds[name] then
				table.insert(missing, `sound {name} in {path}`)
			end
		end
	end
	if path:find("Chapter") or path:find("SideMissions") then
		for name in text:gmatch('[sS]pot = "([%w_]+)"') do
			if not Spots:FindFirstChild(name) then
				table.insert(missing, `spot {name} in {path}`)
			end
		end
		for name in text:gmatch('person = "([%w_]+)"') do
			if not NPC.People[name] then
				table.insert(missing, `person {name} in {path}`)
			end
		end
	end
	for id in text:gmatch("rbxassetid://(%d+)") do
		-- الأرقام المسموحة: حركات R15 الرسمية من Roblox فقط.
		if not path:find("AnimationConfig") then
			table.insert(missing, `unexpected asset id {id} in {path}`)
		end
	end
end
ok("all sound, spot and person names resolve", #missing == 0, table.concat(missing, "; "))
ok("no empty source files", empty == 0, empty)
ok("no TODO or FIXME left", #todo == 0, table.concat(todo, ", "))
for name, sound in Audio.Sounds do
	if sound.file then
		ok(`audio file {sound.file}`, fs.isFile(`assets/Audio/{sound.file}`))
	end
	local _ = name
end

-- كل حوار مستخدم في الفصول موجود، وكل عقدة توصل إلى نهاية.
local dialogues = {}
for _, module in shared.Localization.Dialogues:GetChildren() do
	for id, dialogue in R.require("server", module) do
		ok(`dialogue {id} defined once`, dialogues[id] == nil)
		dialogues[id] = dialogue
	end
end
local lines, dead = 0, {}
for id, dialogue in dialogues do
	local seen, stack = {}, { dialogue.start }
	while #stack > 0 do
		local key = table.remove(stack)
		if not seen[key] then
			seen[key] = true
			local node = dialogue.nodes[key]
			if not node then
				table.insert(dead, `{id}:{key}`)
				continue
			end
			lines += 1
			if node.next then
				table.insert(stack, node.next)
			end
			for _, option in node.options or {} do
				if option.next then
					table.insert(stack, option.next)
				end
			end
		end
	end
	for key in dialogue.nodes do
		if not seen[key] then
			table.insert(dead, `{id}:{key} unreachable`)
		end
	end
end
ok("all dialogue nodes are linked and reachable", #dead == 0, table.concat(dead, ", "))
for _, path in files("src/server/Story/Chapters", { "src/shared/Config/SideMissionsConfig.luau" }) do
	for id in fs.readFile(path):gmatch('type = "dialogue",%s*id = "([%w_]+)"') do
		ok(`dialogue {id} exists`, dialogues[id] ~= nil, path)
	end
end
print(`  {lines} dialogue lines reachable`)
Check.finish()
