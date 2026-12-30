--!strict
-- مسارات المشاة على أرصفة الشوارع الحقيقية (A* على شبكة الطرق ثم إزاحة إلى الرصيف).
-- تُحسب مرة عند تغيير الوجهة فقط، بدل PathfindingService المستمر لكل السكان.

local RoadNetwork = require(script.Parent.RoadNetwork)

local WalkGraph = {}

function WalkGraph.build(roads: { any }, classes: any): any
	local network = RoadNetwork.build(roads, classes, function(road)
		local rank = classes[road.class].rank
		return rank >= 2
			and road.layer == 0
			and road.class ~= "trunk"
			and road.class ~= "primary"
			and not road.bus
	end)
	local cells: { [number]: { number } } = {}
	local CELL = 220
	for id, edge in network.edges do
		for index = 2, #edge.points do
			local a, b = edge.points[index - 1], edge.points[index]
			local steps = math.max(1, math.ceil((b - a).Magnitude / (CELL / 2)))
			for step = 0, steps do
				local point = a:Lerp(b, step / steps)
				local key = (math.floor(point.X / CELL) + 512) * 1024 + math.floor(point.Z / CELL) + 512
				cells[key] = cells[key] or {}
				if cells[key][#cells[key]] ~= id then
					table.insert(cells[key], id)
				end
			end
		end
	end
	return { network = network, cells = cells, cell = CELL }
end

-- أقرب نقطة على أي شارع: الحافة، المسافة على امتدادها، والنقطة نفسها.
function WalkGraph.project(graph: any, position: Vector3): (any, number, Vector3)
	local best: any, bestAlong, bestPoint, bestDistance = nil, 0, position, math.huge
	for ring = 1, 6 do
		local seen = {}
		local cx, cz = math.floor(position.X / graph.cell), math.floor(position.Z / graph.cell)
		for x = cx - ring, cx + ring do
			for z = cz - ring, cz + ring do
				for _, id in graph.cells[(x + 512) * 1024 + z + 512] or {} do
					if not seen[id] then
						seen[id] = true
						local edge = graph.network.edges[id]
						local travelled = 0
						for index = 2, #edge.points do
							local a, b = edge.points[index - 1], edge.points[index]
							local span = b - a
							local length = span.Magnitude
							local t =
								math.clamp((position - a):Dot(span) / math.max(length * length, 1e-6), 0, 1)
							local point = a + span * t
							local distance = ((point - position) * Vector3.new(1, 0, 1)).Magnitude
							if distance < bestDistance then
								best, bestAlong, bestPoint, bestDistance =
									edge, travelled + length * t, point, distance
							end
							travelled += length
						end
					end
				end
			end
		end
		if best and bestDistance < ring * graph.cell then
			break
		end
	end
	return best, bestAlong, bestPoint
end

local function slice(points: { Vector3 }, from: number, to: number): { Vector3 }
	local total = RoadNetwork.length(points)
	if to >= from then
		return RoadNetwork.trim(points, from, total - to)
	end
	return RoadNetwork.reversed(RoadNetwork.trim(points, to, total - from))
end

-- يعيد نقاط الرصيف من from إلى to. side: -1 أو 1 أي جهة من الشارع.
function WalkGraph.route(graph: any, from: Vector3, to: Vector3, side: number?): { Vector3 }
	local startEdge, startAlong = WalkGraph.project(graph, from)
	local endEdge, endAlong = WalkGraph.project(graph, to)
	if not startEdge or not endEdge then
		return { from, to }
	end
	local pieces: { { points: { Vector3 }, width: number } } = {}
	if startEdge == endEdge then
		table.insert(
			pieces,
			{ points = slice(startEdge.points, startAlong, endAlong), width = startEdge.road.width }
		)
	else
		local nodes, edges = graph.network.nodes, graph.network.edges
		local cost: { [number]: number }, via: { [number]: { edge: any, from: number? } } = {}, {}
		local open: { [number]: boolean }, closed: { [number]: boolean } = {}, {}
		cost[startEdge.a], via[startEdge.a] = startAlong, { edge = startEdge, from = nil }
		cost[startEdge.b], via[startEdge.b] = startEdge.length - startAlong, { edge = startEdge, from = nil }
		open[startEdge.a], open[startEdge.b] = true, true
		local goal: number? = nil
		local goalCost = math.huge
		while next(open) do
			local current, score = 0, math.huge
			for id in open do
				local value = cost[id] + (nodes[id].position - to).Magnitude
				if value < score then
					current, score = id, value
				end
			end
			if score >= goalCost then
				break
			end
			open[current] = nil
			closed[current] = true
			if current == endEdge.a or current == endEdge.b then
				local tail = if current == endEdge.a then endAlong else endEdge.length - endAlong
				if cost[current] + tail < goalCost then
					goal, goalCost = current, cost[current] + tail
				end
			end
			for _, edgeId in nodes[current].edges do
				local edge = edges[edgeId]
				local other = if edge.a == current then edge.b else edge.a
				if not closed[other] then
					local value = cost[current] + edge.length
					if value < (cost[other] or math.huge) then
						cost[other] = value
						via[other] = { edge = edge, from = current }
						open[other] = true
					end
				end
			end
		end
		if not goal then
			return { from, to } -- جزيرتان غير متصلتين في الشبكة
		end
		table.insert(pieces, {
			points = if goal == endEdge.a
				then slice(endEdge.points, 0, endAlong)
				else slice(endEdge.points, endEdge.length, endAlong),
			width = endEdge.road.width,
		})
		local cursor: number? = goal
		while cursor do
			local step = via[cursor]
			if step.from then
				local forward = step.edge.b == cursor
				table.insert(pieces, 1, {
					points = if forward then step.edge.points else RoadNetwork.reversed(step.edge.points),
					width = step.edge.road.width,
				})
			else
				table.insert(pieces, 1, {
					points = slice(
						step.edge.points,
						startAlong,
						if step.edge.a == cursor then 0 else step.edge.length
					),
					width = step.edge.road.width,
				})
			end
			cursor = step.from
		end
	end
	local result = {}
	for _, piece in pieces do
		if RoadNetwork.length(piece.points) > 2 then
			for _, point in RoadNetwork.offset(piece.points, (side or 1) * (piece.width / 2 + 4.4)) do
				local lifted = Vector3.new(point.X, point.Y + 0.5, point.Z)
				if #result == 0 or (result[#result] - lifted).Magnitude > 3 then
					table.insert(result, lifted)
				end
			end
		end
	end
	table.insert(result, to)
	return result
end

return WalkGraph
