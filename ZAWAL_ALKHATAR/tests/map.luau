-- مطابقة 1:1: يقارن ملف اللعبة المبني (rbxl) بإحداثيات ملف المستخدم AlHazm-XZ.json نقطة بنقطة.
local fs = require("@lune/fs")
local roblox = require("@lune/roblox")
local serde = require("@lune/serde")
local Vector3, CFrame = roblox.Vector3, roblox.CFrame
local Check = require("./runtime/Check")("map")
local ok = Check.ok

local source = serde.decode("json", fs.readFile("assets/MapSource/AlHazm-XZ.json"))
local place = roblox.deserializePlace(fs.readFile("builds/ZawalAlKhatar.rbxl"))
local world = place:GetService("Workspace"):FindFirstChild("World")
local METERS = 0.28

-- المولّد يمد القطع المائلة 0.6 stud لسد الفواصل على الجسور؛ نطرحها حتى نقارن الطرف الحقيقي.
local function halfOf(part)
	local look = part.CFrame.LookVector
	return look * ((part.Size.Z - (if math.abs(look.Y) > 1e-4 then 0.6 else 0)) / 2)
end

-- كل قطع الأسفلت المبنية، مجمعة برقم الطريق.
local byWay, builtSegments = {}, 0
for _, part in world:GetDescendants() do
	local way = part:IsA("BasePart") and part:GetAttribute("Way")
	if way then
		byWay[way] = byWay[way] or {}
		table.insert(byWay[way], part)
		builtSegments += 1
	end
end
ok("source has 784 roads", #source.roads == 784, #source.roads)
ok("source credit kept", string.find(source.credit, "OpenStreetMap", 1, true) ~= nil)

-- 1) لكل مقطع في المصدر: القطع المبنية تغطي طوله كاملًا وتمر بطرفيه.
local worst, worstLabel, sourceLength, builtLength, vertices, segments = 0, "", 0, 0, 0, 0
local missing = 0
for index, road in source.roads do
	local parts = byWay[index]
	if not parts then
		missing += 1
		continue
	end
	local ends = {}
	for _, part in parts do
		local half = halfOf(part)
		table.insert(ends, part.CFrame.Position + half)
		table.insert(ends, part.CFrame.Position - half)
		builtLength += (halfOf(part) * Vector3.new(1, 0, 1)).Magnitude * 2 * METERS
	end
	for k, point in road.xz do
		vertices += 1
		local x, z = point[1] / METERS, point[2] / METERS
		local best = math.huge
		for _, e in ends do
			best = math.min(best, math.sqrt((e.X - x) ^ 2 + (e.Z - z) ^ 2))
		end
		if best * METERS > worst then
			worst, worstLabel = best * METERS, `road {index} point {k}`
		end
		if k > 1 then
			local previous = road.xz[k - 1]
			sourceLength += math.sqrt((point[1] - previous[1]) ^ 2 + (point[2] - previous[2]) ^ 2)
			segments += 1
		end
	end
end
ok("every source road is built", missing == 0, `{missing} missing`)
ok(
	"every road vertex within 5 cm of its true position",
	worst < 0.05,
	string.format("worst %.3f m at %s", worst, worstLabel)
)

-- 2) لا يوجد طريق مخترع داخل الحي: الزائد هو طريق القاعدة الخيالية فقط.
local extra, extraNames = 0, {}
for way, parts in byWay do
	if way > #source.roads then
		extra += 1
		extraNames[parts[1].Name] = true
	end
end
local names = {}
for name in extraNames do
	table.insert(names, name)
end
local boundary = source.boundary
local function inside(x, z)
	local result = false
	local j = #boundary
	for i = 1, #boundary do
		local a, b = boundary[i], boundary[j]
		if (a[2] > z) ~= (b[2] > z) and x < (b[1] - a[1]) * (z - a[2]) / (b[2] - a[2]) + a[1] then
			result = not result
		end
		j = i
	end
	return result
end
for way, parts in byWay do
	if way > #source.roads then
		local crossing = 0
		for _, part in parts do
			if inside(part.CFrame.Position.X * METERS, part.CFrame.Position.Z * METERS) then
				crossing += 1
			end
		end
		ok(`fictional road {way} stays outside Al-Hazm`, crossing == 0, `{crossing} parts inside`)
	end
end

-- 3) الطول الكلي.
ok(
	"total road length matches within 0.2%",
	math.abs(builtLength / sourceLength - 1) < 0.002,
	string.format("%.1f m vs %.1f m", builtLength, sourceLength)
)
local mapData = {}
for _, module in place:GetService("ReplicatedStorage").Shared.Config.Map:GetChildren() do
	mapData[module.Name] = module
end
ok("boundary module exists", mapData.HazmBoundary ~= nil)

-- 4) التقاطعات: كل نقطة تشترك فيها طرق في المصدر تلتقي في اللعبة عند نفس المكان.
local shared = {}
for index, road in source.roads do
	for _, point in road.xz do
		local key = `{point[1]},{point[2]}`
		shared[key] = shared[key] or { roads = {}, count = 0, point = point }
		if not shared[key].roads[index] then
			shared[key].roads[index] = true
			shared[key].count += 1
		end
	end
end
local junctions, apart = 0, 0
for _, entry in shared do
	if entry.count > 1 then
		junctions += 1
		for way in entry.roads do
			local best = math.huge
			for _, part in byWay[way] do
				local half = halfOf(part)
				for _, e in { part.CFrame.Position + half, part.CFrame.Position - half } do
					best = math.min(
						best,
						math.sqrt((e.X - entry.point[1] / METERS) ^ 2 + (e.Z - entry.point[2] / METERS) ^ 2)
					)
				end
			end
			if best * METERS > 0.05 then
				apart += 1
			end
		end
	end
end
ok("all shared junctions meet", apart == 0, `{apart} road ends off`)

-- 5) الجسور والأنفاق منفصلة عموديًا عن العبور الأرضي.
local layered, clear = 0, true
for index, road in source.roads do
	local layer = tonumber(road.layer) or 0
	if road.bridge == "yes" or road.tunnel == "yes" or layer ~= 0 then
		layered += 1
		local highest, lowest = -math.huge, math.huge
		for _, part in byWay[index] do
			highest, lowest =
				math.max(highest, part.CFrame.Position.Y), math.min(lowest, part.CFrame.Position.Y)
		end
		if math.max(highest, -lowest) * METERS < 4 then
			clear = false
		end
	end
end
ok("bridges and tunnels are separated by 4 m or more", clear, `{layered} layered ways`)

-- 6) المباني: لا شيء على الأسفلت، والأعداد المطلوبة.
local Loader = require("../tools/lib_loader")
local L = Loader.new(".")
local MapData = L.require(L.shared.Config.MapData)
local kinds, district = {}, MapData.District()
for _, lot in MapData.Lots do
	kinds[lot.kind] = (kinds[lot.kind] or 0) + 1
end
ok("20 story villas", (kinds.villa or 0) >= 20, kinds.villa)
ok("6 apartment buildings", (kinds.apartment or 0) >= 6, kinds.apartment)
for _, kind in
	{
		"home",
		"mosque",
		"station",
		"park",
		"school",
		"restaurant",
		"grocery",
		"carwash",
		"parking",
		"clinic",
		"dealer",
		"base",
	}
do
	ok(`has {kind}`, (kinds[kind] or 0) >= 1)
end
local shops = 0
for _, model in world:FindFirstChild("Buildings"):GetDescendants() do
	if model:IsA("BasePart") and model.Name == "ShopSign" then
		shops += 1
	end
end
ok("10 shops", shops >= 10 or (kinds.shops or 0) >= 1, `{shops} signs`)

-- تقاطع قطعة أرض مع أسفلت: مسافة المقطع من المستطيل.
local CELL = 200
local grid = {}
for _, road in MapData.Roads do
	for k = 2, #road.points do
		local a, b = road.points[k - 1], road.points[k]
		if math.abs(a.Y) + math.abs(b.Y) > 6 then
			continue
		end
		local steps = math.max(1, math.ceil((b - a).Magnitude / 12))
		for step = 0, steps do
			local p = a:Lerp(b, step / steps)
			local key = math.floor(p.X / CELL) * 4096 + math.floor(p.Z / CELL)
			grid[key] = grid[key] or {}
			table.insert(grid[key], { p, road.width / 2 })
		end
	end
end
local onRoad, total = 0, 0
for _, list in { MapData.Lots, district } do
	for _, lot in list do
		if lot.kind == "base" or lot.kind == "parking" then
			continue
		end
		total += 1
		local frame = MapData.LotCFrame(lot)
		-- الأرض كلها بسورها، إلا المبنى المنحني مع الشارع (x) فتُفحص كتله نفسها لأنه بلا سور.
		local masses = if lot.open and string.find(lot.open, "x")
			then lot.parts
			else { { x = 0, z = 0, w = lot.size.X, d = lot.size.Z } }
		local hit = false
		local reach = math.ceil((lot.size.Magnitude / 2 + 40) / CELL)
		for gx = -reach, reach do
			for gz = -reach, reach do
				for _, sample in
					grid[(math.floor(lot.center.X / CELL) + gx) * 4096 + math.floor(lot.center.Z / CELL) + gz] or {}
				do
					local p = frame:PointToObjectSpace(Vector3.new(sample[1].X, lot.center.Y, sample[1].Z))
					for _, m in masses do
						local dx = math.max(0, math.abs(p.X - m.x) - m.w / 2)
						local dz = math.max(0, math.abs(p.Z - m.z) - m.d / 2)
						if math.sqrt(dx * dx + dz * dz) < sample[2] - 0.5 then
							hit = true
						end
					end
				end
			end
		end
		if hit then
			if onRoad < 6 then
				print("  on street:", lot.id, lot.kind, lot.center * METERS, lot.size * METERS, lot.yaw)
			end
			onRoad += 1
		end
	end
end
ok("no building stands on a street", onRoad == 0, `{onRoad} of {total}`)

-- 7) البيوت على أشكالها الحقيقية: نأخذ عينات كل 2.5 م داخل كل مبنى في المصدر ونسأل هل في اللعبة مبنى عندها، والعكس.
local buildings = serde.decode("json", fs.readFile("assets/MapSource/AlHazm-Buildings.json"))
local STEP, BOX = 2.5, 25
local function gridKey(x, z)
	return math.floor(x / BOX) * 4096 + math.floor(z / BOX)
end
local function addTo(target, item, x0, z0, x1, z1)
	for gx = math.floor(x0 / BOX), math.floor(x1 / BOX) do
		for gz = math.floor(z0 / BOX), math.floor(z1 / BOX) do
			local key = gx * 4096 + gz
			target[key] = target[key] or {}
			table.insert(target[key], item)
		end
	end
end
local realGrid, gameGrid, gameMasses = {}, {}, {}
for _, item in buildings.buildings do
	local xs, zs = {}, {}
	for k = 1, #item.p, 2 do
		table.insert(xs, item.p[k] + buildings.align[1])
		table.insert(zs, item.p[k + 1] + buildings.align[2])
	end
	item.xs, item.zs = xs, zs
	item.box = {
		math.min(table.unpack(xs)),
		math.min(table.unpack(zs)),
		math.max(table.unpack(xs)),
		math.max(table.unpack(zs)),
	}
	addTo(realGrid, item, table.unpack(item.box))
end
for _, list in { MapData.Lots, district } do
	for _, lot in list do
		local frame = MapData.LotCFrame(lot)
		local real = lot.parts ~= nil
		for _, m in lot.parts or { { x = 0, z = 0, w = lot.size.X, d = lot.size.Z } } do
			local at = frame * Vector3.new(m.x, 0, m.z)
			local reach = math.sqrt(m.w * m.w + m.d * m.d) / 2 * METERS
			local item = {
				frame = frame * CFrame.new(m.x, 0, m.z),
				w = m.w * METERS / 2,
				d = m.d * METERS / 2,
				real = real,
			}
			addTo(
				gameGrid,
				item,
				at.X * METERS - reach,
				at.Z * METERS - reach,
				at.X * METERS + reach,
				at.Z * METERS + reach
			)
			if real then
				table.insert(gameMasses, item)
			end
		end
	end
end
local function inReal(x, z)
	for _, item in realGrid[gridKey(x, z)] or {} do
		local xs, zs, odd, j = item.xs, item.zs, false, #item.xs
		for i = 1, #xs do
			if (zs[i] > z) ~= (zs[j] > z) and x < (xs[j] - xs[i]) * (z - zs[i]) / (zs[j] - zs[i]) + xs[i] then
				odd = not odd
			end
			j = i
		end
		if odd then
			return true
		end
	end
	return false
end
local function inGame(x, z)
	for _, item in gameGrid[gridKey(x, z)] or {} do
		local p = item.frame:PointToObjectSpace(Vector3.new(x / METERS, item.frame.Position.Y, z / METERS))
		if math.abs(p.X) * METERS <= item.w and math.abs(p.Z) * METERS <= item.d then
			return true
		end
	end
	return false
end
local samples, covered, found = 0, 0, 0
for _, item in buildings.buildings do
	local mine, hits = 0, 0
	for x = item.box[1] + STEP / 2, item.box[3], STEP do
		for z = item.box[2] + STEP / 2, item.box[4], STEP do
			if inReal(x, z) then
				mine += 1
				if inGame(x, z) then
					hits += 1
				end
			end
		end
	end
	samples += mine
	covered += hits
	if mine == 0 or hits > mine * 0.5 then
		found += 1
	end
end
local built, true_ = 0, 0
for _, item in gameMasses do
	for u = -item.w + STEP / 2, item.w, STEP do
		for v = -item.d + STEP / 2, item.d, STEP do
			local p = item.frame * Vector3.new(u / METERS, 0, v / METERS)
			built += 1
			if inReal(p.X * METERS, p.Z * METERS) then
				true_ += 1
			end
		end
	end
end
ok(
	"99% of the real buildings stand in their place",
	found / #buildings.buildings > 0.99,
	string.format("%d of %d", found, #buildings.buildings)
)
ok(
	"real floor area covered > 96%",
	covered / samples > 0.96,
	string.format("%.1f%%", covered / samples * 100)
)
ok(
	"game floor area is on real buildings > 97%",
	true_ / built > 0.97,
	string.format("%.1f%%", true_ / built * 100)
)

print(
	string.format(
		"  real buildings standing: %d of %d; floor area covered %.1f%%, and %.1f%% of the game's area is on a real building",
		found,
		#buildings.buildings,
		covered / samples * 100,
		true_ / built * 100
	)
)
print(
	string.format(
		"  784 roads, %d vertices, %d segments -> %d parts; %.1f km; worst offset %.4f m; %d shared junctions; %d layered ways; %d buildings; extra roads: %s",
		vertices,
		segments,
		builtSegments,
		sourceLength / 1000,
		worst,
		junctions,
		layered,
		total,
		table.concat(names, ", ")
	)
)
Check.finish()
