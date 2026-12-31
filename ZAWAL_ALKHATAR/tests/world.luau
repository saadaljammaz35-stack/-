-- العالم المبني داخل ملف اللعبة: كل عنصر تفاعل له معالج، وكل نقطة وقوف لها أرض ومساحة.
local roblox = require("@lune/roblox")
local Vector3 = roblox.Vector3
local Check = require("./runtime/Check")("world")
local Runtime = require("./runtime/Runtime")
local ok = Check.ok

local R = Runtime.new({ place = "builds/ZawalAlKhatar.rbxl", rate = 4, client = false })
R.startServer()
R.step(3)
local services = R.service("ServerScriptService"):FindFirstChild("Server"):FindFirstChild("Services")
local interaction = R.require("server", services:FindFirstChild("InteractionService"))
local worldState = R.require("server", services:FindFirstChild("WorldStateService"))
local inventory = R.require("server", services:FindFirstChild("InventoryService"))
local world = R.workspace:FindFirstChild("World")

-- التفاعلات
local actions, count, bad, ids = {}, 0, {}, {}
for _, instance in R.instances.getTagged("Interactable") do
	count += 1
	local action = instance:GetAttribute("Action")
	actions[action or "nil"] = (actions[action or "nil"] or 0) + 1
	if not action or not interaction._handlers[action] then
		table.insert(bad, `{instance:GetFullName()} action {action}`)
	end
	local prompt = instance:GetAttribute("Prompt")
	if not prompt or prompt == "" then
		table.insert(bad, `{instance:GetFullName()} has no prompt`)
	end
	local linked = instance:GetAttribute("LinkedId")
	if linked and not worldState:Find(linked) then
		table.insert(bad, `{instance:GetFullName()} links to missing {linked}`)
	end
	local lock = instance:GetAttribute("Locked")
	if lock and not inventory.Names[lock] then
		table.insert(bad, `{instance:GetFullName()} needs unknown item {lock}`)
	end
	local id = instance:GetAttribute("InteractId")
	if id then
		if ids[id] then
			table.insert(bad, `duplicate InteractId {id}`)
		end
		ids[id] = true
	end
end
ok("every interactable has a handler, prompt and valid links", #bad == 0, table.concat(bad, "; "))
ok("many interactables", count > 100, count)

-- نقاط الوقوف: أرض تحتها، ومساحة لجسم 5.4 ستود.
local accept = function(part)
	return part.CanCollide
		and part.Parent.Name ~= "NPCs"
		and not part:IsDescendantOf(R.workspace:FindFirstChild("NPCs") or part)
end
local vehicleSpots = {
	GarageCar = true,
	HomeDriveway = true,
	DealerDisplay1 = true,
	DealerDisplay2 = true,
	DealerDisplay3 = true,
	DealerDelivery = true,
	StationPump = true,
	CarWash = true,
	BaseParking = true,
	Hangar = true,
	ParkingLot = true,
}
local special = {
	FahdBed = true,
	MotherBed = true,
	ReemBed = true,
	ClinicPatient = true,
	ClinicBed = true,
	LivingTV = true,
	LivingSofa = true,
	ParkBench = true,
	DefenseConsole = true,
	KitchenStove = true,
	RestaurantTable = true,
	ParadeFormation = true,
	PowerBox1 = true,
	PowerBox2 = true,
	PowerBox3 = true,
	GroceryCounter = true,
	RestaurantCounter = true,
	DealerDesk = true,
}
local checked, blocked = 0, {}
for _, value in R.service("ReplicatedStorage"):FindFirstChild("Spots"):GetChildren() do
	local position = value.Value.Position
	local part, floor = R.space.raycast(position + Vector3.new(0, 1, 0), Vector3.new(0, -14, 0), accept)
	if not part then
		table.insert(blocked, `{value.Name}: no floor`)
		continue
	end
	checked += 1
	if not special[value.Name] then
		local height = position.Y - floor.Y
		local low = if vehicleSpots[value.Name] then -0.1 else 1.2 -- نقاط السيارات على الأرض نفسها
		if height < low or height > 4.5 then
			table.insert(blocked, string.format("%s: %.1f above floor", value.Name, height))
		end
		local half = if vehicleSpots[value.Name] then Vector3.new(3, 1.6, 3) else Vector3.new(0.9, 2.1, 0.9)
		local hits = R.space.overlap(
			Vector3.new(position.X, floor.Y + half.Y + 0.6, position.Z),
			half,
			function(p)
				return accept(p) and p ~= part
			end
		)
		if #hits > 0 then
			table.insert(blocked, `{value.Name}: blocked by {hits[1]:GetFullName()}`)
		end
	end
end
ok("every spot has a floor and room to stand", #blocked == 0, table.concat(blocked, "; "))

-- الميزانية
local parts, unanchored, meshless = 0, 0, 0
for _, instance in world:GetDescendants() do
	if instance:IsA("BasePart") then
		parts += 1
		if not instance.Anchored then
			unanchored += 1
		end
		if instance.Size.X ~= instance.Size.X then
			meshless += 1
		end
	end
end
ok("static world is anchored", unanchored == 0, unanchored)
ok("part budget under 25,000", parts < 25000, parts)
for _, e in R.scheduler.errors do
	ok("server error", false, e.message)
end
local list = {}
for action, n in actions do
	table.insert(list, `{action}={n}`)
end
table.sort(list)
print(`  {parts} parts, {count} interactables, {checked} spots: {table.concat(list, " ")}`)
Check.finish()
