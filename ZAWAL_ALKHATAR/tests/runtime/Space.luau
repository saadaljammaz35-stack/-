-- فحص هندسي: Raycast وتداخل صناديق على كل قطع العالم المبني، بدون محرك فيزياء.
local roblox = require("@lune/roblox")
local Vector3 = roblox.Vector3

return function(instances)
	local Space = {}
	local CELL = 32
	local grid, data = {}, {}

	local function key(x, z)
		return x * 65536 + z
	end
	local function cells(entry, fn)
		for x = math.floor(entry.x0 / CELL), math.floor(entry.x1 / CELL) do
			for z = math.floor(entry.z0 / CELL), math.floor(entry.z1 / CELL) do
				fn(key(x, z))
			end
		end
	end
	local function measure(part)
		local cf, size = part.CFrame, part.Size
		local x, y, z, r00, r01, r02, r10, r11, r12, r20, r21, r22 = cf:GetComponents()
		local hx, hy, hz = size.X / 2, size.Y / 2, size.Z / 2
		local ex = math.abs(r00) * hx + math.abs(r01) * hy + math.abs(r02) * hz
		local ey = math.abs(r10) * hx + math.abs(r11) * hy + math.abs(r12) * hz
		local ez = math.abs(r20) * hx + math.abs(r21) * hy + math.abs(r22) * hz
		return {
			part = part,
			x = x,
			y = y,
			z = z,
			hx = hx,
			hy = hy,
			hz = hz,
			r00 = r00,
			r01 = r01,
			r02 = r02,
			r10 = r10,
			r11 = r11,
			r12 = r12,
			r20 = r20,
			r21 = r21,
			r22 = r22,
			x0 = x - ex,
			x1 = x + ex,
			y0 = y - ey,
			y1 = y + ey,
			z0 = z - ez,
			z1 = z + ez,
		}
	end
	function Space.add(part)
		local entry = measure(part)
		data[part] = entry
		entry.big = (entry.x1 - entry.x0) * (entry.z1 - entry.z0) > 200 * CELL * CELL
		if entry.big then
			grid.big = grid.big or {}
			grid.big[entry] = true
			return
		end
		cells(entry, function(k)
			grid[k] = grid[k] or {}
			grid[k][entry] = true
		end)
	end
	function Space.remove(part)
		local entry = data[part]
		if not entry then
			return
		end
		data[part] = nil
		if entry.big then
			grid.big[entry] = nil
		else
			cells(entry, function(k)
				grid[k][entry] = nil
			end)
		end
	end
	function Space.moved(part)
		if data[part] then
			Space.remove(part)
			Space.add(part)
		end
	end
	function Space.tracks(part)
		return data[part] ~= nil
	end

	-- تقاطع شعاع مع صندوق مائل. يعيد t و محور السطح.
	local function hit(e, ox, oy, oz, dx, dy, dz)
		local px, py, pz = ox - e.x, oy - e.y, oz - e.z
		local t0, t1, axis, sign = 0, 1, nil, 0
		for i = 1, 3 do
			local ax, ay, az, h
			if i == 1 then
				ax, ay, az, h = e.r00, e.r10, e.r20, e.hx
			elseif i == 2 then
				ax, ay, az, h = e.r01, e.r11, e.r21, e.hy
			else
				ax, ay, az, h = e.r02, e.r12, e.r22, e.hz
			end
			local p = px * ax + py * ay + pz * az
			local d = dx * ax + dy * ay + dz * az
			if math.abs(d) < 1e-9 then
				if math.abs(p) > h then
					return nil
				end
			else
				local a, b = (-h - p) / d, (h - p) / d
				local s = -1
				if a > b then
					a, b, s = b, a, 1
				end
				if a > t0 then
					t0, axis, sign = a, Vector3.new(ax, ay, az), s
				end
				t1 = math.min(t1, b)
				if t0 > t1 then
					return nil
				end
			end
		end
		if not axis then
			return nil -- البداية داخل القطعة: المحرك يتجاهلها
		end
		return t0, axis * sign
	end

	function Space.raycast(origin, direction, accept)
		local ox, oy, oz, dx, dy, dz = origin.X, origin.Y, origin.Z, direction.X, direction.Y, direction.Z
		local best, bestEntry, bestNormal = math.huge, nil, nil
		local seen = {}
		local function test(entry)
			if seen[entry] then
				return
			end
			seen[entry] = true
			local t, normal = hit(entry, ox, oy, oz, dx, dy, dz)
			if t and t < best and accept(entry.part) then
				best, bestEntry, bestNormal = t, entry, normal
			end
		end
		for entry in grid.big or {} do
			test(entry)
		end
		local x0, x1 = math.min(ox, ox + dx), math.max(ox, ox + dx)
		local z0, z1 = math.min(oz, oz + dz), math.max(oz, oz + dz)
		for x = math.floor(x0 / CELL), math.floor(x1 / CELL) do
			for z = math.floor(z0 / CELL), math.floor(z1 / CELL) do
				for entry in grid[key(x, z)] or {} do
					test(entry)
				end
			end
		end
		if bestEntry then
			return bestEntry.part, origin + direction * best, bestNormal, best
		end
		return nil
	end

	-- القطع التي تلامس صندوقًا محاذيًا للمحاور.
	function Space.overlap(center, half, accept)
		local found, seen = {}, {}
		local function test(e)
			if seen[e] then
				return
			end
			seen[e] = true
			if
				e.x0 < center.X + half.X
				and e.x1 > center.X - half.X
				and e.y0 < center.Y + half.Y
				and e.y1 > center.Y - half.Y
				and e.z0 < center.Z + half.Z
				and e.z1 > center.Z - half.Z
			then
				-- اختبار دقيق للمائل: أقرب نقطة في الصندوق لمركز الفحص.
				local px, py, pz = center.X - e.x, center.Y - e.y, center.Z - e.z
				local lx = math.clamp(px * e.r00 + py * e.r10 + pz * e.r20, -e.hx, e.hx)
				local ly = math.clamp(px * e.r01 + py * e.r11 + pz * e.r21, -e.hy, e.hy)
				local lz = math.clamp(px * e.r02 + py * e.r12 + pz * e.r22, -e.hz, e.hz)
				local wx = e.x + lx * e.r00 + ly * e.r01 + lz * e.r02
				local wy = e.y + lx * e.r10 + ly * e.r11 + lz * e.r12
				local wz = e.z + lx * e.r20 + ly * e.r21 + lz * e.r22
				if
					math.abs(wx - center.X) < half.X
					and math.abs(wy - center.Y) < half.Y
					and math.abs(wz - center.Z) < half.Z
					and accept(e.part)
				then
					table.insert(found, e.part)
				end
			end
		end
		for x = math.floor((center.X - half.X) / CELL), math.floor((center.X + half.X) / CELL) do
			for z = math.floor((center.Z - half.Z) / CELL), math.floor((center.Z + half.Z) / CELL) do
				for entry in grid[key(x, z)] or {} do
					test(entry)
				end
			end
		end
		return found
	end
	return Space
end
