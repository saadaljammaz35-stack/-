--!strict
-- بقية حي الحزم (أكثر من ستة آلاف مبنى على أشكالها وأماكنها الحقيقية) تُبنى حول اللاعب فقط وبثلاث درجات تفصيل،
-- ومعها أعمدة الإنارة والنخيل وخطوط المسارات. العمل مقسم على الإطارات حتى لا يتعلق الجهاز.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local WorldGen = ReplicatedStorage:WaitForChild("WorldGen")
local CarModels = require(script.Parent.Parent.Visuals.CarModels)
local ApartmentGenerator = require(WorldGen.Buildings.ApartmentGenerator)
local Builder = require(WorldGen.Builder)
local MosqueGenerator = require(WorldGen.Buildings.MosqueGenerator)
local MapData = require(ReplicatedStorage.Shared.Config.MapData)
local PalmTreeGenerator = require(WorldGen.Environment.PalmTreeGenerator)
local SpatialGrid = require(ReplicatedStorage.Shared.Utilities.SpatialGrid)
local RoadNetwork = require(ReplicatedStorage.Shared.Utilities.RoadNetwork)
local SidewalkGenerator = require(WorldGen.Roads.SidewalkGenerator)
local StreetDetailGenerator = require(WorldGen.Roads.StreetDetailGenerator)
local StreetLightGenerator = require(WorldGen.Roads.StreetLightGenerator)
local VillaGenerator = require(WorldGen.Buildings.VillaGenerator)

local DistrictController =
	{ Name = "DistrictController", Dependencies = { "GraphicsController", "LightingController" } }

local BUILD: { [string]: (b: any, lot: any, detail: number) -> () } = {
	villa = VillaGenerator.build,
	house = VillaGenerator.house,
	shed = VillaGenerator.shed,
	block = ApartmentGenerator.build,
	commercial = function(b: any, lot: any, detail: number)
		ApartmentGenerator.build(b, lot, detail, { shops = true })
	end,
	hall = ApartmentGenerator.hall,
	school = ApartmentGenerator.school,
	mosque = MosqueGenerator.small,
}
local BUDGET = 0.0035 -- ثانية لكل إطار
local ITEM_DISTANCE = table.clone(StreetDetailGenerator.Distance)
ITEM_DISTANCE.lamp, ITEM_DISTANCE.palm, ITEM_DISTANCE.kerb, ITEM_DISTANCE.corner = 460, 420, 340, 460
-- على الإعداد المنخفض نترك ما يحدد شكل الشارع ونحذف الزينة الصغيرة.
local LOW_SKIP =
	{ wear = true, crack = true, patch = true, trench = true, cabinet = true, gravel = true, tracks = true }
local REACH = 460 -- أبعد عنصر شارع يظهر على الإعداد المتوسط

function DistrictController.Init(self: any, context: any)
	self.Graphics = context.Services.GraphicsController
	self._lots = SpatialGrid.new(200)
	self._items = SpatialGrid.new(160)
	self._edges = SpatialGrid.new(240)
	self._streets = {} :: { [number]: { any } }
	self._built = {} :: { [any]: any }
	self._builtItems = {} :: { [any]: Instance }
	self._queue = {} :: { any }
	self.Ready = false
	self._folder = Instance.new("Folder")
	self._folder.Name = "District"
	self._folder.Parent = workspace
end

function DistrictController.Start(self: any)
	task.spawn(function()
		for index, lot in MapData.District() do
			self._lots:Insert(lot, lot.center)
			if index % 900 == 0 then
				task.wait()
			end
		end
		for index, road in MapData.Roads do
			for _, item in StreetLightGenerator.itemsFor(road, MapData.RoadClasses[road.class]) do
				self._items:Insert(item, item.frame.Position)
			end
			if index % 60 == 0 then
				task.wait()
			end
		end
		self:_street()
		self.Ready = true
		while true do
			self:_plan(workspace.CurrentCamera.CFrame.Position)
			task.wait(0.6)
		end
	end)
	RunService.Heartbeat:Connect(function()
		self:_work()
	end)
end

-- الأرصفة والزوايا والخطوط وكل ما على الشارع، بالدفعات حتى لا يتجمد الإطار.
function DistrictController._street(self: any)
	local function insert(list: { any })
		for index, item in list do
			self._items:Insert(item, item.frame.Position)
			if index % 700 == 0 then
				task.wait()
			end
		end
		task.wait()
	end
	insert(SidewalkGenerator.kerbs(MapData.Walks()))
	local corners = MapData.Corners() :: { any }
	for _, corner in corners do
		corner.kind = "corner"
	end
	insert(corners)
	local avoid, crossings = {}, {}
	for _, spot in ReplicatedStorage:WaitForChild("Spots"):GetChildren() do
		table.insert(avoid, (spot :: any).Value.Position)
	end
	for _, list in { MapData.Lots, MapData.District() } do
		for _, lot in list do
			if lot.kind == "school" or lot.kind == "mosque" or lot.kind == "park" then
				table.insert(crossings, lot.center)
			end
		end
	end
	task.wait()
	local network = RoadNetwork.build(MapData.Roads, MapData.RoadClasses, function(road)
		return not road.bus
	end)
	task.wait()
	insert(MapData.Vacant())
	self._avoid, self._network = avoid, network
	self._crossings = StreetDetailGenerator.crossings(network, MapData.RoadClasses, crossings)
	-- كل شارع يُسجل بعلامات على طوله، وتفاصيله تُحسب عند اقتراب اللاعب وتُنسى إذا ابتعد.
	for index, edge in network.edges do
		local step = 0
		for k = 2, #edge.points do
			local a, c = edge.points[k - 1], edge.points[k]
			local pieces = math.max(1, math.ceil((c - a).Magnitude / 160))
			for piece = 1, pieces do
				step += 1
				self._edges:Insert({ edge = index }, a:Lerp(c, (piece - 0.5) / pieces))
			end
		end
		if index % 100 == 0 then
			task.wait()
		end
	end
end

function DistrictController._loadStreets(self: any, center: Vector3, radius: number)
	local near = {}
	for _, mark in self._edges:Query(center, radius + 90) do
		near[mark.edge] = true
	end
	for index in near do
		if not self._streets[index] then
			local items = StreetDetailGenerator.items(
				self._network,
				MapData.RoadClasses,
				index,
				self._avoid,
				self._crossings[index]
			)
			for _, item in items do
				self._items:Insert(item, item.frame.Position)
			end
			self._streets[index] = items
		end
	end
	local keep = {}
	for _, mark in self._edges:Query(center, radius + 420) do
		keep[mark.edge] = true
	end
	for index, items in self._streets do
		if not keep[index] then
			for _, item in items do
				self._items:Remove(item)
			end
			self._streets[index] = nil
		end
	end
end

-- الدرجة المطلوبة حسب البعد عن حافة المبنى.
function DistrictController._detailFor(self: any, lot: any, center: Vector3, current: number): number
	local level = self.Graphics.Level
	local distance = ((lot.center - center) * Vector3.new(1, 0, 1)).Magnitude - lot.size.X / 2
	local slack = if current > 0 then 1.15 else 1
	if distance < level.detailDistance * 0.42 * (if current >= 3 then slack else 1) then
		return 3
	elseif distance < level.detailDistance * (if current >= 2 then slack else 1) then
		return 2
	elseif distance < level.buildingDistance * slack then
		return 1
	end
	return 0
end

function DistrictController._plan(self: any, center: Vector3)
	local queue = {}
	local wanted = {}
	for _, lot in self._lots:Query(center, self.Graphics.Level.buildingDistance * 1.15 + 60) do
		local existing = self._built[lot]
		local detail = self:_detailFor(lot, center, if existing then existing.detail else 0)
		if detail > 0 then
			wanted[lot] = true
			if not existing or existing.detail ~= detail then
				table.insert(
					queue,
					{ lot = lot, detail = detail, distance = (lot.center - center).Magnitude }
				)
			end
		end
	end
	for lot, built in self._built do
		if not wanted[lot] then
			built.model:Destroy()
			self._built[lot] = nil
		end
	end
	local scale = math.clamp(self.Graphics.Level.buildingDistance / 850, 0.6, 1.4)
	local low = self.Graphics.LevelName == "LOW"
	self:_loadStreets(center, REACH * scale)
	for _, item in self._items:Query(center, REACH * scale) do
		local reach = if low and LOW_SKIP[item.kind] then 0 else ITEM_DISTANCE[item.kind] * scale
		local distance = (item.frame.Position - center).Magnitude
		if distance < reach then
			wanted[item] = true
			if not self._builtItems[item] then
				table.insert(queue, { item = item, distance = distance })
			end
		end
	end
	for item, model in self._builtItems do
		if
			not wanted[item]
			and (item.frame.Position - center).Magnitude > ITEM_DISTANCE[item.kind] * scale + 40
		then
			model:Destroy()
			self._builtItems[item] = nil
		end
	end
	-- الأبعد أولًا في المصفوفة لأن الأخذ من آخرها أسرع.
	table.sort(queue, function(a: any, b: any)
		return a.distance > b.distance
	end)
	self._queue = queue
end

function DistrictController._work(self: any)
	local deadline = os.clock() + BUDGET
	while #self._queue > 0 and os.clock() < deadline do
		local job = table.remove(self._queue) :: any
		if job.lot then
			self:_buildLot(job.lot, job.detail)
		else
			self:_buildItem(job.item)
		end
	end
end

function DistrictController._buildLot(self: any, lot: any, detail: number)
	local model = Instance.new("Model")
	model.Name = lot.id
	local b = Builder.new(model, MapData.LotCFrame(lot), Builder.context())
	BUILD[lot.kind](b, lot, detail)
	model.Parent = self._folder
	local old = self._built[lot]
	self._built[lot] = { model = model, detail = detail }
	if old then
		old.model:Destroy() -- بعد ظهور الجديد حتى لا يرمش المبنى
	end
end

function DistrictController._buildItem(self: any, item: any)
	if self._builtItems[item] then
		return
	end
	if item.kind == "car" then
		local car = CarModels.Parked(item.frame, item.seed)
		car.Parent = self._folder
		self._builtItems[item] = car
		return
	end
	local model = Instance.new("Model")
	model.Name = item.kind
	local b = Builder.new(model, CFrame.identity, Builder.context())
	if item.kind == "lamp" then
		StreetLightGenerator.lamp(b, item.frame, item.twin)
	elseif item.kind == "palm" then
		local p = item.frame.Position
		PalmTreeGenerator.palm(
			b,
			item.frame,
			17 + math.abs(p.X * 7 + p.Z * 3) % 7,
			if self.Graphics.LevelName == "LOW" then 1 else 2,
			math.floor(math.abs(p.X)) % 9
		)
	elseif item.kind == "kerb" then
		SidewalkGenerator.kerb(b, item)
	elseif item.kind == "corner" then
		SidewalkGenerator.corner(b, item, MapData.LotHeight)
	else
		StreetDetailGenerator.build(b, item)
	end
	model.Parent = self._folder
	self._builtItems[item] = model
end

function DistrictController.Count(self: any): (number, number)
	local lots, items = 0, 0
	for _ in self._built do
		lots += 1
	end
	for _ in self._builtItems do
		items += 1
	end
	return lots, items
end

return DistrictController
