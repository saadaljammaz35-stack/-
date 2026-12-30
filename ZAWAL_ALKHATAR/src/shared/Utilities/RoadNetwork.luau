--!strict
-- يحول مقاطع الطرق إلى رسم بياني: عقد عند التقاطعات والنهايات، وحواف بينها بانحناءاتها الأصلية.
-- الوصل بتطابق النقطة فقط، لذلك لا يتصل الجسر أو النفق بما يمر فوقه أو تحته.

local RoadNetwork = {}

export type Edge = { id: number, a: number, b: number, points: { Vector3 }, length: number, road: any }
export type Node = { id: number, position: Vector3, edges: { number }, radius: number, rank: number }
export type Network = { nodes: { Node }, edges: { Edge } }

local function keyOf(point: Vector3): string
	return string.format("%.2f,%.2f", point.X, point.Z)
end
RoadNetwork.keyOf = keyOf

function RoadNetwork.length(points: { Vector3 }): number
	local total = 0
	for index = 2, #points do
		total += (points[index] - points[index - 1]).Magnitude
	end
	return total
end

function RoadNetwork.build(roads: { any }, classes: any, filter: ((any) -> boolean)?): Network
	local touches: { [string]: number } = {}
	for _, road in roads do
		if not filter or filter(road) then
			for index, point in road.points do
				local key = keyOf(point)
				-- A way end always becomes a node; a shared interior vertex counts from both ways.
				touches[key] = (touches[key] or 0) + (if index == 1 or index == #road.points then 2 else 1)
			end
		end
	end
	local nodes: { Node } = {}
	local byKey: { [string]: number } = {}
	local function nodeAt(point: Vector3): number
		local key = keyOf(point)
		local id = byKey[key]
		if not id then
			id = #nodes + 1
			byKey[key] = id
			table.insert(
				nodes,
				({ id = id, position = point, edges = {}, radius = 0, rank = 0 } :: any) :: Node
			)
		end
		return id
	end
	local edges: { Edge } = {}
	for _, road in roads do
		if not filter or filter(road) then
			local current = { road.points[1] }
			for index = 2, #road.points do
				local point = road.points[index]
				table.insert(current, point)
				if touches[keyOf(point)] >= 2 then
					local a, b = nodeAt(current[1]), nodeAt(point)
					if a ~= b or #current > 2 then
						local edge: Edge = {
							id = #edges + 1,
							a = a,
							b = b,
							points = current,
							length = RoadNetwork.length(current),
							road = road,
						}
						table.insert(edges, edge)
						for _, id in { a, b } do
							table.insert(nodes[id].edges, edge.id)
							nodes[id].radius = math.max(nodes[id].radius, road.width / 2)
							nodes[id].rank = math.max(nodes[id].rank, classes[road.class].rank)
						end
					end
					current = { point }
				end
			end
		end
	end
	return { nodes = nodes, edges = edges }
end

-- إزاحة جانبية (يمين الاتجاه موجب) مع معالجة الزوايا حتى تبقى المسافة ثابتة في المنحنيات.
function RoadNetwork.offset(points: { Vector3 }, distance: number): { Vector3 }
	local result = {}
	for index, point in points do
		local before = points[math.max(1, index - 1)]
		local after = points[math.min(#points, index + 1)]
		local d1 = (if index > 1 then point - before else after - point) * Vector3.new(1, 0, 1)
		local d2 = (if index < #points then after - point else point - before) * Vector3.new(1, 0, 1)
		d1 = if d1.Magnitude > 1e-4 then d1.Unit else Vector3.zAxis
		d2 = if d2.Magnitude > 1e-4 then d2.Unit else d1
		local r1, r2 = Vector3.new(-d1.Z, 0, d1.X), Vector3.new(-d2.Z, 0, d2.X)
		local miter = r1 + r2
		if miter.Magnitude < 0.2 then
			table.insert(result, point + r1 * distance)
		else
			miter = miter.Unit
			table.insert(result, point + miter * (distance / math.max(miter:Dot(r1), 0.45)))
		end
	end
	return result
end

-- يقص مسافة من بداية المسار ونهايته.
function RoadNetwork.trim(points: { Vector3 }, fromStart: number, fromEnd: number): { Vector3 }
	local total = RoadNetwork.length(points)
	local first, last = fromStart, total - fromEnd
	local result, travelled = {}, 0
	for index = 2, #points do
		local a, b = points[index - 1], points[index]
		local length = (b - a).Magnitude
		if length > 1e-4 then
			if #result == 0 and travelled + length >= first then
				table.insert(result, a:Lerp(b, math.clamp((first - travelled) / length, 0, 1)))
			end
			if #result > 0 and travelled + length >= last then
				table.insert(result, a:Lerp(b, math.clamp((last - travelled) / length, 0, 1)))
				return result
			elseif #result > 0 and index < #points then
				table.insert(result, b)
			end
		end
		travelled += length
	end
	if #result < 2 then
		return { points[1], points[#points] }
	end
	return result
end

function RoadNetwork.reversed(points: { Vector3 }): { Vector3 }
	local result: { Vector3 } = {}
	for index = #points, 1, -1 do
		table.insert(result, points[index])
	end
	return result
end

return RoadNetwork
