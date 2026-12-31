--!strict
-- خريطة حي الحزم الحقيقية بمقياس 1:1.
-- المصدر: بيانات OpenStreetMap (ODbL 1.0) في assets/MapSource، والتحويل 1 stud = 0.28 متر (مقياس Roblox الرسمي).
-- X = شرق، Z = جنوب، والأصل 666805E / 2714815N بنظام EPSG:32638.

local HazmBoundary = require(script.Parent.Map.HazmBoundary)
local HazmLots = require(script.Parent.Map.HazmLots)
local HazmRoads = require(script.Parent.Map.HazmRoads)

local MapData = {}

MapData.Credit = "© OpenStreetMap contributors, ODbL 1.0"
-- المباني: أشكالها وأماكنها من Overture Maps (OpenStreetMap وMicrosoft)، والأدوار والواجهات من تصميم اللعبة.
MapData.BuildingsCredit =
	"المباني © OpenStreetMap contributors, Microsoft; Overture Maps Foundation, ODbL 1.0"
MapData.MetersPerStud = 0.28
MapData.StudsPerMeter = 1 / 0.28
MapData.LotHeight = 0.5 -- ارتفاع الرصيف والأراضي عن الأسفلت (studs)

local S = MapData.StudsPerMeter

export type RoadClass = { rank: number, limitKmh: number, laneWidth: number, lit: boolean, marked: boolean }
-- خصائص اللعب لكل تصنيف طريق. rank يحدد من يعلو من عند التقاطع ومن له الأولوية.
MapData.RoadClasses = {
	trunk = { rank = 9, limitKmh = 80, laneWidth = 3.7, lit = true, marked = true },
	primary = { rank = 8, limitKmh = 70, laneWidth = 3.6, lit = true, marked = true },
	secondary = { rank = 7, limitKmh = 60, laneWidth = 3.5, lit = true, marked = true },
	trunk_link = { rank = 6, limitKmh = 40, laneWidth = 4.5, lit = false, marked = false },
	secondary_link = { rank = 5, limitKmh = 40, laneWidth = 4.5, lit = false, marked = false },
	tertiary = { rank = 6, limitKmh = 50, laneWidth = 3.5, lit = true, marked = true },
	tertiary_link = { rank = 4, limitKmh = 30, laneWidth = 4.5, lit = false, marked = false },
	residential = { rank = 3, limitKmh = 30, laneWidth = 4, lit = true, marked = false },
	living_street = { rank = 2, limitKmh = 20, laneWidth = 4, lit = true, marked = false },
	service = { rank = 1, limitKmh = 20, laneWidth = 4, lit = false, marked = false },
} :: { [string]: RoadClass }

export type Road = {
	index: number,
	class: string,
	oneway: boolean,
	width: number,
	layer: number,
	name: string?,
	fictional: boolean,
	points: { Vector3 },
	bus: boolean,
}

MapData.Roads = {} :: { Road }
for index, source in HazmRoads :: { any } do
	local points = {}
	for k = 1, #source.xz, 2 do
		local y = if source.y then source.y[(k + 1) / 2] else 0
		table.insert(points, Vector3.new(source.xz[k] * S, y * S, source.xz[k + 1] * S))
	end
	table.insert(MapData.Roads, {
		index = index,
		class = source.class,
		oneway = source.oneway,
		width = source.width * S,
		layer = source.layer,
		name = source.name,
		fictional = source.fictional == true,
		points = points,
		bus = source.name == "BRT 12",
	})
end

MapData.Boundary = {} :: { Vector3 }
for k = 1, #HazmBoundary, 2 do
	table.insert(MapData.Boundary, Vector3.new(HazmBoundary[k] * S, 0, HazmBoundary[k + 1] * S))
end

-- الواجهة الأمامية لأي مبنى هي -Z المحلي وتواجه شارعها الحقيقي.
-- parts: شكل المبنى الحقيقي كمستطيلات داخل أرضه (مركز x,z ثم عرض w وعمق d) بالـ studs.
export type Mass = { x: number, z: number, w: number, d: number }
export type Lot = {
	id: string,
	kind: string,
	center: Vector3,
	size: Vector3,
	yaw: number,
	variant: number,
	name: string?,
	floors: number?,
	tags: string?,
	open: string?, -- الجهات المطلة على فراغ: l يسار، r يمين، b خلف
	parts: { Mass }?,
}

local function mass(x: number, z: number, w: number, d: number): Mass
	return { x = x * S, z = z * S, w = w * S, d = d * S }
end

MapData.Lots = {} :: { Lot }
for _, item in HazmLots do
	local parts: { Mass }? = nil
	if item.parts then
		local list = {}
		for _, q in item.parts do
			table.insert(list, mass(q[1], q[2], q[3], q[4]))
		end
		parts = list
	end
	table.insert(MapData.Lots, {
		id = item.id,
		kind = item.kind,
		center = Vector3.new(item.x * S, MapData.LotHeight, item.z * S),
		size = Vector3.new(item.w * S, 0, item.d * S),
		yaw = item.yaw,
		variant = item.variant,
		name = item.name,
		floors = item.floors,
		open = item.open,
		parts = parts,
	})
end

-- أماكن تظهر في تطبيق الخرائط. spot اسم نقطة يسجلها مولّد المبنى.
MapData.Places = {
	{ id = "home", name = "البيت", spot = "HomeFront", icon = "⌂" },
	{ id = "mosque", name = "جامع الحي", spot = "MosqueFront", icon = "☾" },
	{ id = "park", name = "حديقة الحزم", spot = "ParkCenter", icon = "♣" },
	{ id = "grocery", name = "البقالة", spot = "GroceryFront", icon = "▣" },
	{ id = "restaurant", name = "مطعم الديرة", spot = "RestaurantFront", icon = "♨" },
	{ id = "shops", name = "سوق الحزم", spot = "ShopsFront", icon = "▤" },
	{ id = "clinic", name = "المستوصف", spot = "ClinicFront", icon = "✚" },
	{ id = "station", name = "محطة الواحة", spot = "StationPump", icon = "⛽" },
	{ id = "carwash", name = "المغسلة", spot = "CarWash", icon = "≋" },
	{ id = "dealer", name = "معرض السيارات", spot = "DealerFront", icon = "⛟" },
	{ id = "school", name = "المدرسة", spot = "SchoolFront", icon = "✎" },
	{ id = "substation", name = "محطة الكهرباء", spot = "SubstationFront", icon = "⚡" },
	{
		id = "base",
		name = "قاعدة درع الصحراء (خيالية)",
		spot = "BaseGate",
		icon = "⛨",
	},
}

function MapData.LotById(id: string): Lot
	for _, item in MapData.Lots do
		if item.id == id then
			return item
		end
	end
	error(`unknown lot {id}`)
end

function MapData.LotCFrame(item: Lot): CFrame
	return CFrame.new(item.center) * CFrame.Angles(0, math.rad(item.yaw), 0)
end

-- بقية الحي: تُفك من النص مرة واحدة ثم تُستخدم حسب القرب من اللاعب.
function MapData.District(): { Lot }
	local lots: { Lot } = {}
	for _, module in script.Parent.Map.District:GetChildren() do
		local kind = string.match(module.Name, "^(%a+)") :: string
		for _, chunk in (require :: any)(module) do
			for row in string.gmatch(chunk, "[^;]+") do
				local fields = string.split(row, "|")
				local v = string.split(fields[1], ",")
				local function n(text: string): number
					return tonumber(text) :: number
				end
				local parts = {}
				for index = 2, #fields do
					local q = string.split(fields[index], ",")
					table.insert(parts, mass(n(q[1]), n(q[2]), n(q[3]), n(q[4])))
				end
				table.insert(lots, {
					id = `{kind}_{#lots + 1}`,
					kind = kind,
					center = Vector3.new(n(v[1]) * S, MapData.LotHeight, n(v[2]) * S),
					size = Vector3.new(n(v[4]) * S, 0, n(v[5]) * S),
					yaw = n(v[3]),
					variant = n(v[6]),
					floors = n(v[7]),
					tags = if v[8] ~= "" then v[8] else nil,
					open = v[9],
					parts = parts,
				})
			end
		end
	end
	return lots
end

local function rows(prefix: string, each: (string) -> ())
	for _, module in script.Parent.Map.Streets:GetChildren() do
		if string.find(module.Name, prefix, 1, true) == 1 then
			for _, chunk in (require :: any)(module) do
				for row in string.gmatch(chunk, "[^;]+") do
					each(row)
				end
			end
		end
	end
end

-- أشرطة الأرصفة من طرف إلى طرف. kerb جهة الشارع: r يمين الاتجاه، l يساره، b الجهتان.
export type Walk = { from: Vector3, to: Vector3, width: number, kerb: string }
function MapData.Walks(): { Walk }
	local list: { Walk } = {}
	rows("walks", function(row)
		local v = string.split(row, ",")
		local function n(index: number): number
			return (tonumber(v[index]) :: number) * S
		end
		table.insert(list, {
			from = Vector3.new(n(1), 0, n(2)),
			to = Vector3.new(n(3), 0, n(4)),
			width = n(5),
			kerb = v[6],
		})
	end)
	return list
end

-- تفاصيل الأراضي الفاضية بين البيوت.
export type Vacant = { kind: string, frame: CFrame, seed: number }
function MapData.Vacant(): { Vacant }
	local names = { g = "gravel", s = "shrub", r = "rubble", t = "tracks" } :: { [string]: string }
	local list: { Vacant } = {}
	rows("vacant", function(row)
		local v = string.split(row, ",")
		local spin = tonumber(v[4]) :: number
		table.insert(list, {
			kind = names[v[3]],
			frame = CFrame.new((tonumber(v[1]) :: number) * S, 0, (tonumber(v[2]) :: number) * S)
				* CFrame.Angles(0, math.rad(spin), 0),
			seed = spin * 31 + #list,
		})
	end)
	return list
end

-- زوايا التقاطعات: أسفلت الزاوية، ومنحنى حجر الرصيف (الرصيف على يسار اتجاه النقاط).
export type Corner = { walk: number, rank: number, frame: CFrame, size: Vector3, points: { Vector3 } }
function MapData.Corners(): { Corner }
	local list: { Corner } = {}
	rows("corners", function(row)
		local fields = string.split(row, "|")
		local head, slab, line =
			string.split(fields[1], ","), string.split(fields[2], ","), string.split(fields[3], ",")
		local points = {}
		for index = 1, #line, 2 do
			table.insert(
				points,
				Vector3.new(
					(tonumber(line[index]) :: number) * S,
					0,
					(tonumber(line[index + 1]) :: number) * S
				)
			)
		end
		table.insert(list, {
			walk = (tonumber(head[1]) :: number) * S,
			rank = tonumber(head[2]) :: number,
			frame = CFrame.new((tonumber(slab[1]) :: number) * S, 0, (tonumber(slab[2]) :: number) * S)
				* CFrame.Angles(0, math.rad(tonumber(slab[3]) :: number), 0),
			size = Vector3.new((tonumber(slab[4]) :: number) * S, 1, (tonumber(slab[5]) :: number) * S),
			points = points,
		})
	end)
	return list
end

return MapData
