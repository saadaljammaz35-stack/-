-- يبني المجسمات ويحفظها في assets/Models/*.rbxm ليضمها Rojo إلى ملف اللعبة.
-- الاستخدام: lune run tools/bake
local fs = require("@lune/fs")
local process = require("@lune/process")
local roblox = require("@lune/roblox")
local serde = require("@lune/serde")
local Loader = require("./lib_loader")

local root = process.cwd:gsub("/$", "")
local L = Loader.new(root)
local out = root .. "/assets/Models"

if not fs.isDir("assets/Models") then
	fs.writeDir("assets/Models")
end

local function save(name, instances)
	local data = roblox.serializeModel(instances)
	fs.writeFile(`{out}/{name}.rbxm`, data)
	print(string.format("%-22s %8.1f KB", name, #data / 1024))
end
local function count(instance)
	return #instance:GetDescendants()
end

local clock = os.clock()
local world = roblox.Instance.new("Model")
world.Name = "World"
local stats = L.require(L.world.AlHazm.WorldBuilder).build(world, L.data)
save("World", { world })
local spots = roblox.Instance.new("Folder")
spots.Name = "Spots"
local spotTable = {}
for id, frame in stats.spots do
	local value = roblox.Instance.new("CFrameValue")
	value.Name = id
	value.Value = frame
	value.Parent = spots
	spotTable[id] = { frame.X, frame.Y, frame.Z }
end
save("Spots", { spots })

local vehicles = L.require(L.shared.Config.VehicleConfig)
local VehicleGenerator = L.require(L.world.Vehicles.VehicleGenerator)
local templates, traffic = roblox.Instance.new("Folder"), roblox.Instance.new("Folder")
templates.Name, traffic.Name = "VehicleTemplates", "TrafficModels"
for id, spec in vehicles do
	VehicleGenerator.build(spec).Parent = templates
	if spec.forSale then
		VehicleGenerator.build(spec, { simple = true, color = roblox.Color3.fromRGB(230, 230, 228) }).Parent =
			traffic
	end
end
save("VehicleTemplates", { templates })
save("TrafficModels", { traffic })

local CharacterGenerator = L.require(L.world.Characters.CharacterGenerator)
local NPCs = L.require(L.shared.Config.NPCConfig)
local people = roblox.Instance.new("Folder")
people.Name = "CharacterTemplates"
for id, npc in NPCs.People do
	CharacterGenerator.build(id, npc.look).Parent = people
end
save("CharacterTemplates", { people })
local player =
	CharacterGenerator.build("StarterCharacter", { beard = "short", outfit = "sleep", face = "man_a" })
save("StarterCharacter", { player })

stats.spots = spotTable
stats.descendants =
	{ world = count(world), vehicles = count(templates), traffic = count(traffic), people = count(people) }
fs.writeFile(root .. "/assets/Models/bake-stats.json", serde.encode("json", stats, true))
print(
	`parts {stats.parts}, road segments {stats.roads.segments}, joints {stats.roads.joints}, sidewalks {stats.sidewalks}, signals {stats.signals}, map edges {stats.edges}, lots {stats.lots}`
)
print(string.format("baked in %.1fs", os.clock() - clock))
