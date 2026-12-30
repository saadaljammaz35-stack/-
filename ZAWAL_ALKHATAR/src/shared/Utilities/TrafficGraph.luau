--!strict
-- مسارات السيارات على شبكة الحزم الحقيقية: يحترم الاتجاه الواحد وعرض الطريق والأنفاق والجسور.
-- القيادة يمين. Pure geometry; no Instances.

local RoadNetwork = require(script.Parent.RoadNetwork)

export type Path = {
	id: number,
	kind: "lane" | "turn",
	points: { Vector3 },
	length: number,
	speed: number, -- studs/s
	toNode: number,
	fromNode: number,
	next: { number },
	signal: number?, -- رقم مجموعة الإشارة عند نهاية المسار
	phase: number, -- 1 أو 3: طور الأخضر لهذا الاتجاه
	lane: number, -- 1 = أقصى اليمين
	lanes: number,
	edge: number,
	rank: number,
	turn: string?,
	mid: Vector3,
}
export type Signal = { id: number, position: Vector3, nodes: { number }, axis: Vector3 }

local TrafficGraph = {}

local KMH = 1 / 3.6 / 0.28 -- km/h -> studs/s
TrafficGraph.KMH = KMH

local function flat(v: Vector3): Vector3
	local f = v * Vector3.new(1, 0, 1)
	return if f.Magnitude > 1e-5 then f.Unit else Vector3.zAxis
end

function TrafficGraph.sample(path: { points: { Vector3 }, length: number }, s: number): (Vector3, Vector3)
	local remaining = math.clamp(s, 0, path.length)
	local points = path.points
	for index = 2, #points do
		local segment = points[index] - points[index - 1]
		local length = segment.Magnitude
		if remaining <= length or index == #points then
			local direction = if length > 1e-4 then segment / length else Vector3.new(0, 0, -1)
			return points[index - 1] + direction * math.min(remaining, length), direction
		end
		remaining -= length
	end
	return points[1], Vector3.new(0, 0, -1)
end

local function bezier(a: Vector3, control: Vector3, b: Vector3, count: number): { Vector3 }
	local points = {}
	for index = 0, count do
		local t = index / count
		local u = 1 - t
		table.insert(points, a * (u * u) + control * (2 * u * t) + b * (t * t))
	end
	return points
end

-- إشارات مرور عند تقاطع شارعين رئيسيين. لا توجد مواقع إشارات في المصدر، فهذه من تصميم اللعبة.
local function findSignals(network: RoadNetwork.Network): ({ Signal }, { [number]: number })
	local candidates: { number } = {}
	for id, node in network.nodes do
		if #node.edges >= 3 and node.rank >= 6 then
			local headings: { Vector3 } = {}
			for _, edgeId in node.edges do
				local edge = network.edges[edgeId]
				if edge.road.class == "tertiary" or edge.road.class == "secondary" then
					local other = if edge.a == id then edge.points[2] else edge.points[#edge.points - 1]
					table.insert(headings, flat(other - node.position))
				end
			end
			local crossing = false
			for i = 1, #headings do
				for j = i + 1, #headings do
					if math.abs(headings[i]:Dot(headings[j])) < 0.5 then
						crossing = true
					end
				end
			end
			if crossing and node.position.Y > -1 and node.position.Y < 1 then
				table.insert(candidates, id)
			end
		end
	end
	local signals: { Signal } = {}
	local byNode: { [number]: number } = {}
	for _, id in candidates do
		local position = network.nodes[id].position
		local target: Signal? = nil
		for _, signal in signals do
			if (signal.position - position).Magnitude < 170 then
				target = signal
				break
			end
		end
		if target then
			table.insert(target.nodes, id)
			byNode[id] = target.id
			local sum = Vector3.zero
			for _, nodeId in target.nodes do
				sum += network.nodes[nodeId].position
			end
			target.position = sum / #target.nodes
		else
			local axis, best = Vector3.zAxis, -1
			for _, edgeId in network.nodes[id].edges do
				local edge = network.edges[edgeId]
				if edge.length > best then
					best = edge.length
					axis = flat(edge.points[#edge.points] - edge.points[1])
				end
			end
			table.insert(signals, { id = #signals + 1, position = position, nodes = { id }, axis = axis })
			byNode[id] = #signals
		end
	end
	return signals, byNode
end

function TrafficGraph.build(roads: { any }, classes: any): any
	local network = RoadNetwork.build(roads, classes, function(road)
		return not road.bus and classes[road.class].rank >= 2
	end)
	local signals, signalOf = findSignals(network)
	local paths: { Path } = {}
	local lanes: { number } = {}
	local outgoing: { [number]: { number } } = {}
	local incoming: { [number]: { number } } = {}

	local function addLanes(edge: RoadNetwork.Edge, forward: boolean)
		local road = edge.road
		local class = classes[road.class]
		local laneStuds = class.laneWidth / 0.28
		local count = if road.oneway then math.max(1, math.floor(road.width / laneStuds + 0.15)) else 1
		local points = if forward then edge.points else RoadNetwork.reversed(edge.points)
		local from, to = if forward then edge.a else edge.b, if forward then edge.b else edge.a
		local fromNode, toNode = network.nodes[from], network.nodes[to]
		local startTrim = if #fromNode.edges > 2 then fromNode.radius + 5 else 0
		local endTrim = if #toNode.edges > 2 then toNode.radius + 7 else 0
		local limit = edge.length * 0.36
		startTrim, endTrim = math.min(startTrim, limit), math.min(endTrim, limit)
		for lane = 1, count do
			local offset = if road.oneway
				then ((count + 1) / 2 - lane) * math.min(laneStuds, road.width / count)
				else road.width / 4
			local line = RoadNetwork.trim(RoadNetwork.offset(points, offset), startTrim, endTrim)
			local length = RoadNetwork.length(line)
			local signal = signalOf[to]
			if signal and (signalOf[from] == signal or edge.length < 60) then
				signal = nil -- مقطع قصير داخل التقاطع نفسه
			end
			local phase = 1
			if signal then
				local heading = flat(line[#line] - line[#line - 1])
				phase = if math.abs(heading:Dot(signals[signal].axis)) > 0.7 then 1 else 3
			end
			local path: Path = {
				id = #paths + 1,
				kind = "lane",
				points = line,
				length = length,
				speed = class.limitKmh * KMH * 0.8,
				toNode = to,
				fromNode = from,
				next = {},
				signal = signal,
				phase = phase,
				lane = lane,
				lanes = count,
				edge = edge.id,
				rank = class.rank,
				turn = nil,
				mid = (TrafficGraph.sample({ points = line, length = length }, length / 2)),
			}
			table.insert(paths, path)
			table.insert(lanes, path.id)
			outgoing[from] = outgoing[from] or {}
			incoming[to] = incoming[to] or {}
			table.insert(outgoing[from], path.id)
			table.insert(incoming[to], path.id)
		end
	end
	for _, edge in network.edges do
		addLanes(edge, true)
		if not edge.road.oneway then
			addLanes(edge, false)
		end
	end

	local function connect(arriving: Path, leaving: Path, turn: string)
		local a, b = arriving.points[#arriving.points], leaving.points[1]
		local inDirection = flat(a - arriving.points[#arriving.points - 1])
		local outDirection = flat(leaving.points[2] - b)
		local reach = (b - a).Magnitude
		local points: { Vector3 }
		if reach < 1 then
			points = { a, a:Lerp(b, 0.5) + inDirection * 0.2, b }
		elseif turn == "straight" then
			points = { a, b }
		elseif turn == "uturn" then
			local middle = (a + b) / 2 + inDirection * math.max(8, reach * 0.8)
			points = bezier(a, a + inDirection * math.max(8, reach * 0.8), middle, 4)
			for index, point in bezier(middle, b + inDirection * math.max(8, reach * 0.8), b, 4) do
				if index > 1 then
					table.insert(points, point)
				end
			end
		else
			points = bezier(a, a + inDirection * reach * 0.55, b - outDirection * reach * 0.1, 6)
			points[#points] = b
		end
		local connector: Path = {
			id = #paths + 1,
			kind = "turn",
			points = points,
			length = RoadNetwork.length(points),
			speed = if turn == "straight" then math.min(arriving.speed, leaving.speed) else 18,
			toNode = arriving.toNode,
			fromNode = arriving.toNode,
			next = { leaving.id },
			signal = nil,
			phase = 1,
			lane = arriving.lane,
			lanes = 1,
			edge = 0,
			rank = arriving.rank,
			turn = turn,
			mid = (a + b) / 2,
		}
		table.insert(paths, connector)
		table.insert(arriving.next, connector.id)
	end

	for nodeId, arrivals in incoming do
		for _, inId in arrivals do
			local arriving = paths[inId]
			local inDirection =
				flat(arriving.points[#arriving.points] - arriving.points[#arriving.points - 1])
			local options: { { path: Path, turn: string } } = {}
			for _, outId in outgoing[nodeId] or {} do
				local leaving = paths[outId]
				if leaving.edge ~= arriving.edge then
					local outDirection = flat(leaving.points[2] - leaving.points[1])
					local dot = inDirection:Dot(outDirection)
					local cross = inDirection.X * outDirection.Z - inDirection.Z * outDirection.X
					local turn = if dot > 0.8
						then "straight"
						elseif dot < -0.86 then "uturn"
						elseif cross > 0 then "right"
						else "left"
					local allowed = if turn == "straight"
						then leaving.lane == math.min(arriving.lane, leaving.lanes) or (arriving.lanes == 1)
						elseif turn == "right" then arriving.lane == 1 and leaving.lane == 1
						elseif turn == "left" then arriving.lane == arriving.lanes
							and leaving.lane == leaving.lanes
						else arriving.lane == arriving.lanes and leaving.lane == leaving.lanes
					if allowed then
						table.insert(options, { path = leaving, turn = turn })
					end
				end
			end
			local proper = 0
			for _, option in options do
				if option.turn ~= "uturn" then
					proper += 1
				end
			end
			for _, option in options do
				if option.turn ~= "uturn" or proper == 0 then
					connect(arriving, option.path, option.turn)
				end
			end
			if #arriving.next == 0 then
				-- نهاية مسدودة: رجوع على نفس الشارع إن كان باتجاهين، وإلا أي مخرج متاح.
				for _, outId in outgoing[nodeId] or {} do
					if paths[outId].edge == arriving.edge or #outgoing[nodeId] <= 2 then
						connect(arriving, paths[outId], "uturn")
						break
					end
				end
			end
		end
	end

	-- فهرس مكاني للمسارات حتى تظهر السيارات حول اللاعب فقط.
	local cells: { [number]: { number } } = {}
	local CELL = 300
	for _, id in lanes do
		local path = paths[id]
		for s = 0, path.length, CELL / 2 do
			local point = TrafficGraph.sample(path, s)
			local key = (math.floor(point.X / CELL) + 512) * 1024 + math.floor(point.Z / CELL) + 512
			cells[key] = cells[key] or {}
			if cells[key][#cells[key]] ~= id then
				table.insert(cells[key], id)
			end
		end
	end
	return {
		paths = paths,
		lanes = lanes,
		signals = signals,
		network = network,
		cells = cells,
		cellSize = CELL,
		incoming = incoming,
	}
end

function TrafficGraph.lanesNear(graph: any, position: Vector3, radius: number): { number }
	local found, seen = {}, {}
	local cell = graph.cellSize
	for cx = math.floor((position.X - radius) / cell), math.floor((position.X + radius) / cell) do
		for cz = math.floor((position.Z - radius) / cell), math.floor((position.Z + radius) / cell) do
			for _, id in graph.cells[(cx + 512) * 1024 + cz + 512] or {} do
				if not seen[id] then
					seen[id] = true
					table.insert(found, id)
				end
			end
		end
	end
	return found
end

return TrafficGraph
