--!strict
-- تقسيم مكاني: يجيب "ما القريب من هذه النقطة؟" دون المرور على كل عناصر العالم.

local SpatialGrid = {}
SpatialGrid.__index = SpatialGrid

function SpatialGrid.new(cellSize: number): any
	return setmetatable({ _cell = cellSize, _cells = {}, _where = {} }, SpatialGrid)
end

local function keyOf(cx: number, cz: number): number
	return (cx + 4096) * 8192 + (cz + 4096)
end

function SpatialGrid.Insert(self: any, item: any, position: Vector3)
	local cx, cz = math.floor(position.X / self._cell), math.floor(position.Z / self._cell)
	local key = keyOf(cx, cz)
	local existing = self._where[item]
	if existing then
		existing.position = position
		if existing.key == key then
			return
		end
		self._cells[existing.key][item] = nil
		existing.key = key
	else
		self._where[item] = { key = key, position = position }
	end
	local cell = self._cells[key]
	if not cell then
		cell = {}
		self._cells[key] = cell
	end
	cell[item] = true
end

function SpatialGrid.Remove(self: any, item: any)
	local existing = self._where[item]
	if existing then
		self._cells[existing.key][item] = nil
		self._where[item] = nil
	end
end

function SpatialGrid.Query(self: any, position: Vector3, radius: number): { any }
	local found = {}
	local cell = self._cell
	local minX, maxX = math.floor((position.X - radius) / cell), math.floor((position.X + radius) / cell)
	local minZ, maxZ = math.floor((position.Z - radius) / cell), math.floor((position.Z + radius) / cell)
	for cx = minX, maxX do
		for cz = minZ, maxZ do
			local bucket = self._cells[keyOf(cx, cz)]
			if bucket then
				for item in bucket do
					local offset = self._where[item].position - position
					if offset.X * offset.X + offset.Z * offset.Z <= radius * radius then
						table.insert(found, item)
					end
				end
			end
		end
	end
	return found
end

function SpatialGrid.Nearest(
	self: any,
	position: Vector3,
	radius: number,
	filter: ((any) -> boolean)?
): (any, number)
	local best, bestDistance = nil, radius
	for _, item in self:Query(position, radius) do
		if not filter or filter(item) then
			local distance = (self._where[item].position - position).Magnitude
			if distance <= bestDistance then
				best, bestDistance = item, distance
			end
		end
	end
	return best, bestDistance
end

return SpatialGrid
