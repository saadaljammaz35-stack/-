--!strict
-- محاكاة المرور كبيانات فقط: متابعة السيارة الأمامية، الإشارات، أولوية التقاطع، العوائق، والكثافة.
-- Intelligent-Driver car following on TrafficGraph paths. Cars exist only around players.

local TrafficGraph = require(script.Parent.TrafficGraph)

local TrafficSim = {}
TrafficSim.__index = TrafficSim

local CAR_LENGTH = 17
local MIN_GAP = 7
local ACCEL = 16
local BRAKE = 34
local PHASE_SECONDS = { 14, 3, 14, 3 } -- أخضر المحور الأول، أصفر، أخضر المحور الثاني، أصفر

export type Car = {
	id: number,
	path: number,
	s: number,
	speed: number,
	model: number,
	color: number,
	nextPath: number?,
	waiting: number,
	position: Vector3,
	direction: Vector3,
	temperament: number,
	hold: number?,
}

function TrafficSim.new(graph: any, seed: number): any
	local self = setmetatable({
		graph = graph,
		cars = {} :: { [number]: Car },
		count = 0,
		_nextId = 1,
		_rng = Random.new(seed),
		_onPath = {} :: { [number]: { Car } },
		lights = {} :: { { phase: number, timer: number } },
		_claims = {} :: { [number]: { edge: number, cars: { [number]: boolean }, count: number } },
		obstacles = {} :: { { position: Vector3, radius: number } },
		_into = {} :: { [number]: { number } }, -- مسار الوصول ← كل اللفات التي تصب فيه
		halted = false,
	}, TrafficSim)
	for id, path in graph.paths do
		if path.kind == "turn" and path.next[1] then
			local into = self._into[path.next[1]] or {}
			table.insert(into, id)
			self._into[path.next[1]] = into
		end
	end
	for index in graph.signals do
		self.lights[index] = { phase = (index % 2) * 2 + 1, timer = (index * 2.5) % 10 }
	end
	return self
end

function TrafficSim.LightFor(self: any, signal: number, phase: number): "green" | "yellow" | "red"
	local light = self.lights[signal]
	if not light then
		return "green"
	end
	return if light.phase == phase then "green" elseif light.phase == phase + 1 then "yellow" else "red"
end

function TrafficSim._pick(self: any, path: any): number?
	-- من داخل التقاطع لا يوجد إلا مسار واحد بعده؛ وقد يكون نهاية الخريطة.
	if #path.next <= 1 then
		return path.next[1]
	end
	-- يفضل الشوارع الأهم والاستقامة حتى لا تضيع السيارات في الحواري.
	local total, weights = 0, {}
	for index, id in path.next do
		local connector = self.graph.paths[id]
		local target = self.graph.paths[connector.next[1]]
		local weight = (if connector.turn == "straight" then 3 else 1) * target.rank
		weights[index] = weight
		total += weight
	end
	local roll = self._rng:NextNumber() * total
	for index, id in path.next do
		roll -= weights[index]
		if roll <= 0 then
			return id
		end
	end
	return path.next[#path.next]
end

function TrafficSim._enter(self: any, car: Car, pathId: number)
	local list = self._onPath[pathId]
	if not list then
		list = {}
		self._onPath[pathId] = list
	end
	table.insert(list, car)
end

function TrafficSim._leave(self: any, car: Car)
	local list = self._onPath[car.path]
	local index = list and table.find(list, car)
	if index then
		table.remove(list, index)
		if #list == 0 then
			self._onPath[car.path] = nil
		end
	end
end

-- يولد سيارة على حلقة حول المركز: ليست قريبة جدًا فيراها اللاعب تظهر، ولا أبعد من مدى الرؤية.
function TrafficSim.Spawn(self: any, center: Vector3, minRadius: number, maxRadius: number): Car?
	local near = TrafficGraph.lanesNear(self.graph, center, maxRadius)
	if #near == 0 then
		return nil
	end
	for _ = 1, 14 do
		local pathId = near[self._rng:NextInteger(1, #near)]
		local path = self.graph.paths[pathId]
		if path.length > 30 and self._rng:NextNumber() < path.rank / 7 then
			local s = self._rng:NextNumber(4, path.length - 16)
			local position, direction = TrafficGraph.sample(path, s)
			local distance = (position - center).Magnitude
			local blocked = distance < minRadius or distance > maxRadius
			for _, other in self._onPath[pathId] or {} do
				if math.abs(other.s - s) < CAR_LENGTH + MIN_GAP * 2 then
					blocked = true
				end
			end
			if not blocked then
				local car: Car = {
					id = self._nextId,
					path = pathId,
					s = s,
					speed = path.speed * 0.6,
					model = self._rng:NextInteger(1, 1000),
					color = self._rng:NextInteger(1, 1000),
					nextPath = self:_pick(path),
					waiting = 0,
					position = position,
					direction = direction,
					temperament = self._rng:NextNumber(0.85, 1.12),
					hold = nil,
				}
				self._nextId = self._nextId % 60000 + 1
				self.cars[car.id] = car
				self.count += 1
				self:_enter(car, pathId)
				return car
			end
		end
	end
	return nil
end

function TrafficSim._release(self: any, car: Car)
	local node = car.hold
	if node then
		local claim = self._claims[node]
		if claim and claim.cars[car.id] then
			claim.cars[car.id] = nil
			claim.count -= 1
			if claim.count <= 0 then
				self._claims[node] = nil
			end
		end
		car.hold = nil
	end
end

-- التقاطعات بلا إشارة: من يصل أولًا يحجز، ومن معه على نفس المدخل يمر معه.
function TrafficSim._claim(self: any, car: Car, node: number, edge: number): boolean
	if car.hold == node then
		return true
	end
	local claim = self._claims[node]
	if claim and claim.edge ~= edge then
		return false
	end
	if not claim then
		claim = { edge = edge, cars = {}, count = 0 }
		self._claims[node] = claim
	end
	self:_release(car)
	claim.cars[car.id] = true
	claim.count += 1
	self._claims[node] = claim
	car.hold = node
	return true
end

function TrafficSim.Remove(self: any, id: number)
	local car = self.cars[id]
	if car then
		self:_release(car)
		self:_leave(car)
		self.cars[id] = nil
		self.count -= 1
	end
end

function TrafficSim._gapAhead(self: any, car: Car): (number, number)
	local gap, leaderSpeed = math.huge, 0
	local path = self.graph.paths[car.path]
	for _, other in self._onPath[car.path] or {} do
		if other ~= car and (other.s > car.s or (other.s == car.s and other.id > car.id)) then
			local distance = other.s - car.s - CAR_LENGTH
			if distance < gap then
				gap, leaderSpeed = distance, other.speed
			end
		end
	end
	local toEnd = path.length - car.s
	if gap == math.huge and car.nextPath and toEnd < 160 then
		local travelled = toEnd
		local pathId: number? = car.nextPath
		for _ = 1, 3 do
			if not pathId or travelled > 180 then
				break
			end
			for _, other in self._onPath[pathId] or {} do
				local distance = travelled + other.s - CAR_LENGTH
				if other ~= car and distance < gap then
					gap, leaderSpeed = distance, other.speed
				end
			end
			travelled += self.graph.paths[pathId].length
			local following = self.graph.paths[pathId].next
			pathId = if #following == 1 then following[1] else nil
		end
	end
	-- اندماج حارتين في حارة واحدة: الأقرب للدخول يمشي، والثاني يعتبره أمامه.
	local turnId = if path.kind == "turn" then car.path elseif toEnd < 60 then car.nextPath else nil
	local turn = turnId and self.graph.paths[turnId]
	if turn and turn.next[1] then
		local remaining = if path.kind == "turn" then toEnd else toEnd + turn.length
		for _, sibling in self._into[turn.next[1]] do
			if sibling ~= turnId then
				for _, other in self._onPath[sibling] or {} do
					local left = self.graph.paths[sibling].length - other.s
					if left < remaining or (left == remaining and other.id < car.id) then
						local distance = remaining - left - CAR_LENGTH
						if distance < gap then
							gap, leaderSpeed = distance, other.speed
						end
					end
				end
			end
		end
	end
	if path.kind == "lane" then
		local stop = false
		if path.signal then
			local light = self:LightFor(path.signal, path.phase)
			local stopDistance = car.speed * car.speed / (2 * BRAKE)
			stop = light == "red" or (light == "yellow" and toEnd > stopDistance)
		elseif toEnd < 46 and #self.graph.network.nodes[path.toNode].edges >= 3 then
			stop = not self:_claim(car, path.toNode, path.edge)
		end
		if stop and toEnd - 2 < gap then
			gap, leaderSpeed = toEnd - 2, 0
		end
	end
	for _, obstacle in self.obstacles do
		local offset = obstacle.position - car.position
		local ahead = offset:Dot(car.direction)
		if ahead > 0 and ahead < 80 and math.abs(offset.Y) < 12 then
			local side = (offset - car.direction * ahead).Magnitude
			if side < obstacle.radius + 4.5 then
				local distance = ahead - obstacle.radius - CAR_LENGTH * 0.5
				if distance < gap then
					gap, leaderSpeed = distance, 0
				end
			end
		end
	end
	return gap, leaderSpeed
end

function TrafficSim.Step(self: any, dt: number)
	for _, light in self.lights do
		light.timer += dt
		if light.timer >= PHASE_SECONDS[light.phase] then
			light.timer = 0
			light.phase = light.phase % 4 + 1
		end
	end
	local removed = {}
	for id, car in self.cars do
		local path = self.graph.paths[car.path]
		local desired = if self.halted then 0 else path.speed * car.temperament
		if path.kind == "lane" and path.length - car.s < 60 and car.nextPath then
			desired = math.min(desired, self.graph.paths[car.nextPath].speed * 1.3)
		end
		local gap, leaderSpeed = self:_gapAhead(car)
		local acceleration = ACCEL * (1 - (car.speed / math.max(desired, 0.1)) ^ 2)
		if gap < math.huge then
			local approach = car.speed - leaderSpeed
			local wanted = MIN_GAP
				+ math.max(0, car.speed * 0.9 + car.speed * approach / (2 * math.sqrt(ACCEL * BRAKE)))
			acceleration = math.min(acceleration, ACCEL * (1 - (wanted / math.max(gap, 0.5)) ^ 2))
		end
		car.speed = math.max(0, car.speed + math.clamp(acceleration, -BRAKE * 1.6, ACCEL) * dt)
		if gap < 1.5 then
			car.speed = 0
		end
		car.waiting = if car.speed < 0.5 then car.waiting + dt else 0
		car.s += car.speed * dt
		if car.hold and path.kind == "lane" and path.fromNode == car.hold and car.s > CAR_LENGTH * 0.6 then
			self:_release(car)
		end
		if car.s >= path.length then
			local overflow = car.s - path.length
			local nextId = car.nextPath
			if nextId then
				self:_leave(car)
				car.path = nextId
				car.s = math.min(overflow, self.graph.paths[nextId].length)
				car.nextPath = self:_pick(self.graph.paths[nextId])
				self:_enter(car, nextId)
			else
				table.insert(removed, id)
			end
		end
		car.position, car.direction = TrafficGraph.sample(self.graph.paths[car.path], car.s)
		if car.waiting > 75 then
			table.insert(removed, id) -- حل الاختناق النادر بدل تجمد الشارع
		end
	end
	for _, id in removed do
		self:Remove(id)
	end
end

-- كثافة المرور حسب الساعة: ذروة الصباح والعصر وبعد العشاء.
function TrafficSim.Density(hour: number): number
	local curve = {
		{ 0, 0.3 },
		{ 3, 0.1 },
		{ 5.5, 0.35 },
		{ 7, 1 },
		{ 9, 0.6 },
		{ 12, 0.7 },
		{ 14, 0.85 },
		{ 16.5, 1 },
		{ 18.5, 0.75 },
		{ 21, 0.95 },
		{ 23, 0.55 },
		{ 24, 0.3 },
	}
	for index = 2, #curve do
		if hour <= curve[index][1] then
			local a, b = curve[index - 1], curve[index]
			return a[2] + (b[2] - a[2]) * (hour - a[1]) / (b[1] - a[1])
		end
	end
	return 0.3
end

return TrafficSim
