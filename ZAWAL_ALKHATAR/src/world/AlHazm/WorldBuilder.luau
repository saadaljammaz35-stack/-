--!strict
-- يجمع كل المولدات ويبني العالم الثابت: كل شوارع الحزم + مباني القصة + القاعدة.
-- يعمل من tools/bake.luau، أو من شريط أوامر Studio:
--   require(game.ReplicatedStorage.WorldGen.AlHazm.WorldBuilder).rebuild(workspace, game.ServerStorage.WorldData)
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local MapData = require(ReplicatedStorage.Shared.Config.MapData)
local TrafficGraph = require(ReplicatedStorage.Shared.Utilities.TrafficGraph)

local ApartmentGenerator = require(script.Parent.Parent.Buildings.ApartmentGenerator)
local BaseGenerator = require(script.Parent.Parent.FictionalBase.BaseGenerator)
local Builder = require(script.Parent.Parent.Builder)
local Civic = require(script.Parent.Parent.Buildings.CivicGenerator)
local EnvironmentGenerator = require(script.Parent.Parent.Environment.EnvironmentGenerator)
local InteriorGenerator = require(script.Parent.Parent.Interiors.InteriorGenerator)
local IntersectionGenerator = require(script.Parent.Parent.Roads.IntersectionGenerator)
local MosqueGenerator = require(script.Parent.Parent.Buildings.MosqueGenerator)
local ParkingGenerator = require(script.Parent.Parent.Buildings.ParkingGenerator)
local RoadGenerator = require(script.Parent.Parent.Roads.RoadGenerator)
local ShopGenerator = require(script.Parent.Parent.Buildings.ShopGenerator)
local SidewalkGenerator = require(script.Parent.Parent.Roads.SidewalkGenerator)
local VillaGenerator = require(script.Parent.Parent.Buildings.VillaGenerator)

local WorldBuilder = {}

local LOTS: { [string]: (b: any, lot: any) -> () } = {
	villa = function(b, lot)
		VillaGenerator.build(b, lot, 3)
		if lot.id == "villa1" then
			b:Spot("NeighborDoor", CFrame.new(0, 3, -lot.size.Z / 2 - 5))
		elseif lot.id == "villa12" then
			b:Spot("VillaForSaleFront", CFrame.new(0, 3, -lot.size.Z / 2 - 5))
		end
	end,
	apartment = function(b, lot)
		ApartmentGenerator.build(b, lot, 3)
		if lot.id == "apartment3" then
			b:Spot("ApartmentFront", CFrame.new(0, 3, -lot.size.Z / 2 - 5))
		end
	end,
	home = InteriorGenerator.home,
	shops = ShopGenerator.row,
	grocery = ShopGenerator.grocery,
	restaurant = ShopGenerator.restaurant,
	mosque = MosqueGenerator.build,
	parking = ParkingGenerator.build,
	school = Civic.school,
	clinic = Civic.clinic,
	station = Civic.station,
	carwash = Civic.carwash,
	dealer = Civic.dealer,
	park = Civic.park,
	pitch = Civic.pitch,
	substation = Civic.substation,
	base = BaseGenerator.build,
}

local DAMAGEABLE =
	{ villa = true, apartment = true, clinic = true, school = true, restaurant = true, grocery = true }

function WorldBuilder.build(parent: Instance, worldData: any): any
	local context = Builder.context()
	local root = Builder.new(parent, CFrame.identity, context)
	local stats: { [string]: any } = {}

	stats.plates = EnvironmentGenerator.ground(root, require(worldData.Ground) :: any, MapData.StudsPerMeter)
	local roads = root:Group("Roads")
	stats.roads = RoadGenerator.build(roads, MapData)
	RoadGenerator.structures(roads, MapData)
	stats.sidewalks = 0
	local walks = root:Group("Sidewalks")
	for index = 1, 9 do
		local module = worldData:FindFirstChild(`Sidewalks{index}`)
		if module then
			stats.sidewalks += SidewalkGenerator.build(
				walks,
				(require :: any)(module),
				MapData.StudsPerMeter,
				MapData.LotHeight
			)
		end
	end
	local graph = TrafficGraph.build(MapData.Roads, MapData.RoadClasses)
	stats.signals = IntersectionGenerator.build(root:Group("Intersections"), graph)
	stats.edges = EnvironmentGenerator.edges(root, MapData, graph.network)

	local buildings = root:Group("Buildings")
	stats.lots = 0
	for _, lot in MapData.Lots do
		local before = context.count
		local b = buildings:Group(lot.id, MapData.LotCFrame(lot))
		LOTS[lot.kind](b, lot)
		b.Parent:SetAttribute("Kind", lot.kind)
		if lot.name then
			b.Parent:SetAttribute("DisplayName", lot.name)
		end
		if DAMAGEABLE[lot.kind] then
			b.Parent:AddTag("Damageable")
			b.Parent:SetAttribute("BuildingId", lot.id)
		end
		stats.lots += 1
		stats[lot.kind] = (stats[lot.kind] or 0) + (context.count - before)
	end
	stats.parts = context.count
	stats.spots = context.spots
	return stats
end

-- إعادة بناء داخل Studio: تنقل النسخة القديمة إلى ServerStorage بدل حذفها.
function WorldBuilder.rebuild(workspaceRoot: Instance, worldData: any): any
	local old = workspaceRoot:FindFirstChild("World")
	if old then
		old.Name = "World_Backup"
		old.Parent = game:GetService("ServerStorage")
	end
	local model = Instance.new("Model")
	model.Name = "World"
	model.Parent = workspaceRoot
	local stats = WorldBuilder.build(model, worldData)
	local spots = ReplicatedStorage:FindFirstChild("Spots")
	if spots then
		spots:ClearAllChildren()
		for id, frame in stats.spots do
			local value = Instance.new("CFrameValue")
			value.Name = id
			value.Value = frame
			value.Parent = spots
		end
	end
	return stats
end

return WorldBuilder
