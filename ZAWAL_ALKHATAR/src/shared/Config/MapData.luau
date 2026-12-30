--!strict
-- خريطة حي الحزم الحقيقية بمقياس 1:1.
-- المصدر: بيانات OpenStreetMap (ODbL 1.0) في assets/MapSource، والتحويل 1 stud = 0.28 متر (مقياس Roblox الرسمي).
-- X = شرق، Z = جنوب، والأصل 666805E / 2714815N بنظام EPSG:32638.

local HazmBoundary = require(script.Parent.Map.HazmBoundary)
local HazmLots = require(script.Parent.Map.HazmLots)
local HazmRoads = require(script.Parent.Map.HazmRoads)

local MapData = {}

MapData.Credit = "© OpenStreetMap contributors, ODbL 1.0"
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
export type Lot = {
	id: string,
	kind: string,
	center: Vector3,
	size: Vector3,
	yaw: number,
	variant: number,
	name: string?,
}
MapData.Lots = {} :: { Lot }
for _, item in HazmLots do
	table.insert(MapData.Lots, {
		id = item.id,
		kind = item.kind,
		center = Vector3.new(item.x * S, MapData.LotHeight, item.z * S),
		size = Vector3.new(item.w * S, 0, item.d * S),
		yaw = item.yaw,
		variant = item.variant,
		name = item.name,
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
				local v = string.split(row, ",")
				local x, z, yaw, w, d, variant =
					tonumber(v[1]) :: number,
					tonumber(v[2]) :: number,
					tonumber(v[3]) :: number,
					tonumber(v[4]) :: number,
					tonumber(v[5]) :: number,
					tonumber(v[6]) :: number
				table.insert(lots, {
					id = `{kind}_{#lots + 1}`,
					kind = kind,
					center = Vector3.new(x * S, MapData.LotHeight, z * S),
					size = Vector3.new(w * S, 0, d * S),
					yaw = yaw,
					variant = variant,
					name = nil,
				})
			end
		end
	end
	return lots
end

return MapData
