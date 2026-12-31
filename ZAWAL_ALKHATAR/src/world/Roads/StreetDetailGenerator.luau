--!strict
-- تفاصيل الشارع الواقعية: خطوط وأسهم، مطبات، أغطية مناهل، ترقيعات وقصّات حفر، شقوق، لوحات أسماء الشوارع الحقيقية،
-- إشارات قف وسرعة، حاويات، وسيارات واقفة. كل عنصر موقعه محسوب من خط الشارع الحقيقي، ويُبنى حول اللاعب فقط.
local Palette = require(script.Parent.Parent.Palette)
local RoadGenerator = require(script.Parent.RoadGenerator)

local StreetDetailGenerator = {}
local M = Enum.Material
local rgb = Color3.fromRGB
local FLAT = { collide = false, shadow = false, query = false }
local STEEL = rgb(136, 138, 140)

export type Item = {
	kind: string,
	frame: CFrame,
	length: number,
	width: number,
	seed: number,
	text: string?,
	color: string?,
}

-- إلى أي مسافة (studs) يظهر كل نوع على الإعداد المتوسط.
StreetDetailGenerator.Distance = {
	line = 420,
	dash = 330,
	arrow = 260,
	stop = 260,
	zebra = 300,
	bump = 260,
	patch = 240,
	trench = 240,
	crack = 130,
	manhole = 170,
	wear = 210,
	name = 200,
	sign = 230,
	bin = 230,
	cabinet = 200,
	car = 330,
	gravel = 170,
	shrub = 210,
	rubble = 190,
	tracks = 190,
} :: { [string]: number }

local function hash(a: number, b: number): number
	return (math.abs(math.sin(a * 12.9898 + b * 78.233)) * 43758.5453) % 1
end

-- يمشي على خط الشارع: موضع واتجاه عند أي مسافة.
local function walker(points: { Vector3 }): ((number) -> CFrame?, number)
	local marks = { 0 }
	for index = 2, #points do
		marks[index] = marks[index - 1] + (points[index] - points[index - 1]).Magnitude
	end
	return function(s: number): CFrame?
		for index = 2, #points do
			if s <= marks[index] and marks[index] > marks[index - 1] then
				local a, c = points[index - 1], points[index]
				if math.abs(a.Y) > 0.05 or math.abs(c.Y) > 0.05 then
					return nil
				end
				local p = a:Lerp(c, (s - marks[index - 1]) / (marks[index] - marks[index - 1]))
				return CFrame.lookAt(p, p + (c - a))
			end
		end
		return nil
	end,
		marks[#marks]
end

-- أقرب شارع لكل مدرسة وجامع وحديقة يحصل على ممر مشاة: رقم الشارع -> مواضع على طوله.
function StreetDetailGenerator.crossings(
	network: any,
	classes: any,
	targets: { Vector3 }
): { [number]: { number } }
	local result: { [number]: { number } } = {}
	for _, target in targets do
		local best, bestEdge, bestS = 190, nil, 0
		for index, edge in network.edges do
			local first, final = edge.points[1], edge.points[#edge.points]
			local near = math.min((first - target).Magnitude, (final - target).Magnitude)
			if
				edge.length > 90
				and near < 190 + edge.length
				and edge.road.layer == 0
				and classes[edge.road.class].rank >= 2
			then
				local sample, length = walker(edge.points)
				for s = 30, length - 30, 24 do
					local frame = sample(s)
					local distance = if frame then (frame.Position - target).Magnitude else math.huge
					if distance < best then
						best, bestEdge, bestS = distance, index, s
					end
				end
			end
		end
		if bestEdge then
			result[bestEdge] = result[bestEdge] or {}
			table.insert(result[bestEdge], bestS)
		end
	end
	return result
end

-- كل عناصر شارع واحد (بين تقاطعين). avoid: نقاط لا توضع عندها سيارة واقفة.
function StreetDetailGenerator.items(
	network: any,
	classes: any,
	index: number,
	avoid: { Vector3 },
	crossings: { number }?
): { Item }
	local items: { Item } = {}
	do
		local edge = network.edges[index]
		local road = edge.road
		local class = classes[road.class]
		if road.layer ~= 0 or road.bus or class.rank < 1 then
			return items
		end
		local rank, half = class.rank, road.width / 2
		local sample, length = walker(edge.points)
		local nodeA, nodeB = network.nodes[edge.a], network.nodes[edge.b]
		local first = if #nodeA.edges > 2 then nodeA.radius + 9 else 2
		local last = length - (if #nodeB.edges > 2 then nodeB.radius + 9 else 2)
		local y = RoadGenerator.surfaceOffset(rank)
		local function put(
			kind: string,
			s: number,
			x: number,
			lift: number,
			long: number,
			wide: number,
			more: { text: string?, color: string?, turn: number? }?
		)
			local frame = sample(s)
			if frame then
				table.insert(items, {
					kind = kind,
					frame = frame
						* CFrame.new(x, y + lift, 0)
						* CFrame.Angles(0, if more then more.turn or 0 else 0, 0),
					length = long,
					width = wide,
					seed = math.floor(hash(index, s + x) * 1e6),
					text = if more then more.text else nil,
					color = if more then more.color else nil,
				})
			end
		end
		-- خط متصل يتبع انحناء الشارع نقطة بنقطة
		local function solid(
			kind: string,
			x: number,
			wide: number,
			lift: number,
			color: string?,
			limit: number
		)
			local travelled = 0
			for k = 2, #edge.points do
				local a, c = edge.points[k - 1], edge.points[k]
				local span = (c - a).Magnitude
				local from, to = math.max(first, travelled), math.min(last, travelled + span)
				if to - from > 1.5 and math.abs(a.Y) < 0.05 and math.abs(c.Y) < 0.05 then
					local pieces = math.ceil((to - from) / limit)
					for piece = 1, pieces do
						local s = from + (to - from) * (piece - 0.5) / pieces
						put(kind, s, x, lift, (to - from) / pieces + 0.1, wide, { color = color })
					end
				end
				travelled += span
			end
		end
		if last - first < 14 then
			return items
		end

		if class.marked then
			local lanes = if road.oneway
				then math.max(1, math.floor(road.width / (class.laneWidth / 0.28) + 0.15))
				else 2
			local lane = road.width / lanes
			for s = first + 8, last - 8, 43 do
				for k = 1, lanes - 1 do
					if road.oneway then
						put("dash", s, -half + k * lane, 0.03, 11, 0.5)
					end
				end
			end
			if not road.oneway then
				solid("line", -0.45, 0.4, 0.03, "yellow", 110)
				solid("line", 0.45, 0.4, 0.03, "yellow", 110)
			end
			solid("line", half - 1.1, 0.42, 0.03, "white", 110)
			solid("line", -half + 1.1, 0.42, 0.03, if road.oneway then "yellow" else "white", 110)
			if #nodeB.edges > 2 and last - first > 90 then
				for k = 1, lanes do
					if road.oneway or k == 2 then
						put("arrow", last - 14, -half + (k - 0.5) * lane, 0.03, 12, 1)
					end
				end
			end
			if not road.oneway and #nodeA.edges > 2 and last - first > 90 then
				put("arrow", first + 14, -half / 2, 0.03, 12, 1, { turn = math.pi })
			end
			if last - first > 260 then
				put(
					"sign",
					first + 40,
					half + 1.6,
					0.5,
					0,
					0,
					{ text = tostring(class.limitKmh), color = "limit", turn = math.pi }
				)
			end
			for s = first + 60 * hash(index, 3), last, 190 do
				put("manhole", s, (hash(index, s) - 0.5) * road.width * 0.7, 0.01, 0, 2.6)
			end
		end

		local residential = rank == 2 or rank == 3
		if rank >= 2 then
			-- أثر الإطارات والترقيعات والشقوق
			if not class.marked then
				solid("wear", half * 0.5, 2.2, 0.004, nil, 130)
				solid("wear", -half * 0.5, 2.2, 0.004, nil, 130)
			end
			for s = first + 20 + 70 * hash(index, 1), last - 12, 118 do
				local roll = hash(index, s * 0.37)
				local x = (hash(index, s * 0.71) - 0.5) * road.width * 0.55
				if roll < 0.34 then
					put("patch", s, x, 0.012, 7 + 14 * hash(index, s + 2), 5 + road.width * 0.18, nil)
				elseif roll < 0.5 then
					put("trench", s, x, 0.012, math.min(70, last - s, s - first), 2.3, nil)
				elseif roll < 0.62 then
					put("trench", s, 0, 0.012, 2.4, road.width - 0.4, nil)
				end
				put("crack", s + 26 + 20 * roll, -x, 0.02, 18, 1, nil)
			end
		end
		if residential then
			for s = first + 14 + 40 * hash(index, 5), last - 6, 128 do
				put("manhole", s, (hash(index, s) - 0.5) * road.width * 0.35, 0.01, 0, 2.6)
			end
			local bumps = math.floor((last - first) / 330)
			for k = 1, bumps do
				local s = first + (last - first) * k / (bumps + 1)
				put("bump", s, 0, 0, 9, road.width - 0.6)
				if k == 1 then
					put(
						"sign",
						s - 40,
						half + 1.4,
						0.5,
						0,
						0,
						{ text = "مطب", color = "warn", turn = math.pi }
					)
				end
			end
			for s = first + 30 + 60 * hash(index, 7), last - 12, 260 do
				local side = if hash(index, s) < 0.5 then 1 else -1
				put(
					"bin",
					s,
					side * (half - 2.4),
					0,
					0,
					0,
					{ turn = if side > 0 then math.rad(90) else math.rad(-90) }
				)
			end
			for s = first + 60 + 80 * hash(index, 9), last - 20, 420 do
				local side = if hash(index, s + 4) < 0.5 then 1 else -1
				put(
					"cabinet",
					s,
					side * (half + 4.6),
					0.5,
					0,
					0,
					{ turn = if side > 0 then math.rad(90) else math.rad(-90) }
				)
			end
			for s = first + 18 + 30 * hash(index, 11), last - 16, 58 do
				if hash(index, s * 1.3) < 0.46 then
					local side = if hash(index, s * 2.1) < 0.55 then 1 else -1
					local frame = sample(s)
					local clear = frame ~= nil
					if frame then
						local p = frame.Position
						for _, spot in avoid do
							if (spot - p).Magnitude < 58 then
								clear = false
								break
							end
						end
					end
					for k = 1, bumps do
						if math.abs(s - (first + (last - first) * k / (bumps + 1))) < 18 then
							clear = false
						end
					end
					for _, crossing in crossings or {} do
						if math.abs(s - crossing) < 26 then
							clear = false
						end
					end
					if clear then
						put(
							"car",
							s,
							side * (half + 0.4),
							0.02,
							0,
							0,
							{ turn = if side > 0 then 0 else math.pi }
						)
					end
				end
			end
		end
		for _, crossing in crossings or {} do
			put("zebra", crossing, 0, 0.03, 10, road.width - 1)
			put(
				"sign",
				crossing - 14,
				half + 1.6,
				0.5,
				0,
				0,
				{ text = "ممر", color = "walk", turn = math.pi }
			)
			if not road.oneway then
				put("sign", crossing + 14, -half - 1.6, 0.5, 0, 0, { text = "ممر", color = "walk" })
			end
		end
		-- نهايات الشارع: خط وقوف وقف عند الشارع الأهم، ولوحة الاسم
		for _, finish in { true, false } do
			local node = if finish then nodeB else nodeA
			if #node.edges > 2 then
				local s = if finish then last + 1 else first - 1
				local side = if finish then 1 else -1
				local turn = if finish then 0 else math.pi
				if node.rank > rank and rank <= 6 and (finish or not road.oneway) then
					put(
						"stop",
						s,
						if road.oneway then 0 else side * half / 2,
						0.03,
						1.3,
						(if road.oneway then road.width else half) - 1.6
					)
					put(
						"sign",
						s,
						side * (half + 1.5),
						0.5,
						0,
						0,
						{ text = "قف", color = "stop", turn = turn + math.pi }
					)
				end
				if road.name and rank >= 2 and last - first > 60 then
					put(
						"name",
						s - side * 5,
						-side * (half + 1.6),
						0.5,
						0,
						0,
						{ text = road.name, turn = turn }
					)
				end
			end
		end
	end
	return items
end

local function flat(b: any, name: string, item: Item, color: Color3, material: Enum.Material, options: any?)
	b:Part(
		name,
		Vector3.new(item.width, 0.05, item.length),
		item.frame * CFrame.new(0, -0.025, 0),
		color,
		material,
		options or FLAT
	)
end

local BUILD: { [string]: (b: any, item: Item) -> () } = {}

function BUILD.dash(b, item)
	flat(b, "LaneDash", item, Palette.RoadWhite, M.SmoothPlastic)
end
function BUILD.line(b, item)
	flat(
		b,
		"RoadLine",
		item,
		if item.color == "yellow" then Palette.RoadYellow else Palette.RoadWhite,
		M.SmoothPlastic
	)
end
function BUILD.stop(b, item)
	flat(b, "StopLine", item, Palette.RoadWhite, M.SmoothPlastic)
end
function BUILD.wear(b, item)
	flat(
		b,
		"TyreWear",
		item,
		rgb(66, 65, 64),
		M.Asphalt,
		{ collide = false, shadow = false, query = false, transparency = 0.78 }
	)
end
function BUILD.patch(b, item)
	local tone = 62 + item.seed % 26
	flat(b, "AsphaltPatch", item, rgb(tone, tone, tone + 1), M.Asphalt)
end
function BUILD.trench(b, item)
	flat(b, "TrenchCut", item, if item.seed % 3 == 0 then rgb(126, 122, 114) else rgb(68, 68, 70), M.Asphalt)
end

function BUILD.crack(b, item)
	-- شق معبأ بالزفت: قطع قصيرة متعرجة
	local x, z, heading = 0, -item.length / 2, 0
	for step = 1, 5 do
		local turn = (hash(item.seed, step) - 0.5) * 1.5
		heading = heading * 0.4 + turn
		local long = 2.4 + 2.6 * hash(item.seed, step + 9)
		local frame = item.frame * CFrame.new(x, -0.02, z) * CFrame.Angles(0, heading, 0)
		b:Part(
			"CrackSeal",
			Vector3.new(0.22, 0.05, long + 0.1),
			frame * CFrame.new(0, 0, long / 2),
			rgb(34, 33, 33),
			M.SmoothPlastic,
			FLAT
		)
		x += math.sin(heading) * long
		z += math.cos(heading) * long
	end
end

function BUILD.manhole(b, item)
	b:Cylinder(
		"ManholeRing",
		item.width + 1.2,
		0.05,
		item.frame * CFrame.new(0, -0.015, 0),
		rgb(142, 138, 130),
		M.Concrete,
		FLAT
	)
	b:Cylinder("Manhole", item.width, 0.05, item.frame, rgb(64, 60, 56), M.DiamondPlate, FLAT)
end

function BUILD.arrow(b, item)
	local f = item.frame
	b:Part(
		"ArrowShaft",
		Vector3.new(0.6, 0.05, 7.4),
		f * CFrame.new(0, -0.025, 1.4),
		Palette.RoadWhite,
		M.SmoothPlastic,
		FLAT
	)
	for _, side in { -1, 1 } do
		-- وتد مسطح لكل نصف من رأس السهم
		b:Wedge(
			"ArrowHead",
			Vector3.new(0.05, 1.3, 3.6),
			f
				* CFrame.new(side * 0.65, -0.025, -4.1)
				* CFrame.Angles(0, 0, math.rad(side * 90))
				* CFrame.Angles(0, 0, math.rad(180)),
			Palette.RoadWhite,
			M.SmoothPlastic,
			FLAT
		)
	end
end

function BUILD.zebra(b, item)
	local count = math.floor(item.width / 3.4)
	for stripe = 1, count do
		b:Part(
			"Zebra",
			Vector3.new(1.75, 0.05, item.length),
			item.frame * CFrame.new(-item.width / 2 + (stripe - 0.5) * item.width / count, -0.025, 0),
			Palette.RoadWhite,
			M.SmoothPlastic,
			FLAT
		)
	end
end

function BUILD.bump(b, item)
	local h, flatPart, ramp = 0.3, 1.8, 3.6
	b:Part(
		"BumpTop",
		Vector3.new(item.width, h, flatPart),
		item.frame * CFrame.new(0, h / 2, 0),
		rgb(70, 69, 68),
		M.Asphalt,
		{ shadow = false }
	)
	for _, side in { -1, 1 } do
		b:Wedge(
			"BumpRamp",
			Vector3.new(item.width, h, ramp),
			item.frame
				* CFrame.Angles(0, if side > 0 then math.pi else 0, 0)
				* CFrame.new(0, h / 2, -flatPart / 2 - ramp / 2),
			rgb(70, 69, 68),
			M.Asphalt,
			{ shadow = false }
		)
	end
	local slope = math.atan2(h, ramp)
	for k = 1, math.max(2, math.floor(item.width / 4.2)) do
		local x = -item.width / 2 + (k - 0.5) * item.width / math.max(2, math.floor(item.width / 4.2))
		for _, side in { -1, 1 } do
			b:Part(
				"BumpPaint",
				Vector3.new(1.9, 0.05, ramp + 0.6),
				item.frame
					* CFrame.Angles(0, if side > 0 then math.pi else 0, 0)
					* CFrame.new(x * side, h / 2 + 0.03, -flatPart / 2 - ramp / 2 + 0.2)
					* CFrame.Angles(slope, 0, 0),
				if k % 2 == 0 then Palette.RoadWhite else Palette.RoadYellow,
				M.SmoothPlastic,
				FLAT
			)
		end
	end
end

function BUILD.name(b, item)
	local f = item.frame
	b:Cylinder("SignPole", 0.35, 9.4, f * CFrame.new(0, 4.7, 0), STEEL, M.Metal)
	local plate = b:Part(
		"StreetName",
		Vector3.new(6.4, 1.7, 0.16),
		f * CFrame.new(0, 8.6, -0.24),
		rgb(16, 92, 62),
		M.SmoothPlastic,
		{
			collide = false,
			shadow = false,
		}
	)
	b:Part(
		"StreetNameEdge",
		Vector3.new(6.7, 2, 0.1),
		f * CFrame.new(0, 8.6, -0.18),
		Palette.White,
		M.SmoothPlastic,
		FLAT
	)
	b:Sign(plate, item.text, Enum.NormalId.Front, Palette.White, false)
	local back = b:Part(
		"StreetNameBack",
		Vector3.new(6.4, 1.7, 0.08),
		f * CFrame.new(0, 8.6, -0.09),
		rgb(16, 92, 62),
		M.SmoothPlastic,
		FLAT
	)
	b:Sign(back, item.text, Enum.NormalId.Back, Palette.White, false)
end

function BUILD.sign(b, item)
	local f = item.frame
	b:Cylinder("SignPole", 0.32, 9, f * CFrame.new(0, 4.5, 0), STEEL, M.Metal)
	local text = b:Part(
		"SignFace",
		Vector3.new(1.9, 1.5, 0.06),
		f * CFrame.new(0, 8, -0.36),
		Palette.White,
		M.SmoothPlastic,
		{
			collide = false,
			shadow = false,
			transparency = 1,
		}
	)
	local ink = Palette.White
	if item.color == "stop" then
		for k = 0, 3 do
			local turn = CFrame.new(0, 8, -0.24) * CFrame.Angles(0, 0, math.rad(45 * k))
			b:Part(
				"StopRim",
				Vector3.new(1.13, 2.72, 0.08),
				f * turn * CFrame.new(0, 0, 0.03),
				Palette.White,
				M.SmoothPlastic,
				FLAT
			)
			b:Part(
				"StopPlate",
				Vector3.new(1.03, 2.48, 0.1),
				f * turn,
				rgb(178, 24, 24),
				M.SmoothPlastic,
				FLAT
			)
		end
	elseif item.color == "limit" then
		ink = Palette.Black
		for index, ring in { { 2.7, rgb(190, 26, 26) }, { 2.1, Palette.White } } :: { any } do
			b:Cylinder(
				"LimitPlate",
				ring[1],
				0.1,
				f * CFrame.new(0, 8, -0.2 - index * 0.03) * CFrame.Angles(math.rad(90), 0, 0),
				ring[2],
				M.SmoothPlastic,
				FLAT
			)
		end
	elseif item.color == "walk" then
		b:Part(
			"WalkPlate",
			Vector3.new(2.5, 2.5, 0.1),
			f * CFrame.new(0, 8, -0.24),
			rgb(20, 72, 158),
			M.SmoothPlastic,
			FLAT
		)
	else
		ink = Palette.Black
		b:Part(
			"WarnRim",
			Vector3.new(2.3, 2.3, 0.08),
			f * CFrame.new(0, 8, -0.2) * CFrame.Angles(0, 0, math.rad(45)),
			Palette.Black,
			M.SmoothPlastic,
			FLAT
		)
		b:Part(
			"WarnPlate",
			Vector3.new(2.1, 2.1, 0.1),
			f * CFrame.new(0, 8, -0.24) * CFrame.Angles(0, 0, math.rad(45)),
			Palette.RoadYellow,
			M.SmoothPlastic,
			FLAT
		)
	end
	b:Sign(text, item.text, Enum.NormalId.Front, ink, false)
end

-- حاوية نفايات معدنية كالتي في شوارع الحي
function BUILD.bin(b, item)
	local f = item.frame
	local body = if item.seed % 2 == 0 then rgb(196, 152, 32) else rgb(38, 96, 66)
	b:Part("Dumpster", Vector3.new(6.6, 3.6, 3.6), f * CFrame.new(0, 2.5, 0), body, M.Metal)
	b:Part(
		"DumpsterLip",
		Vector3.new(6.9, 0.3, 3.9),
		f * CFrame.new(0, 4.4, 0),
		body:Lerp(Color3.new(), 0.3),
		M.Metal,
		FLAT
	)
	b:Part(
		"DumpsterFill",
		Vector3.new(6.2, 0.5, 3.2),
		f * CFrame.new(0, 4.4, 0),
		rgb(40, 40, 42),
		M.Fabric,
		FLAT
	)
	for k = -1, 1 do
		b:Part(
			"DumpsterRib",
			Vector3.new(0.3, 3.4, 3.8),
			f * CFrame.new(k * 2.6, 2.5, 0),
			body:Lerp(Color3.new(), 0.18),
			M.Metal,
			FLAT
		)
	end
	for _, x in { -2.7, 2.7 } do
		for _, z in { -1.4, 1.4 } do
			b:Cylinder(
				"Caster",
				0.8,
				0.3,
				f * CFrame.new(x, 0.4, z) * CFrame.Angles(0, 0, math.rad(90)),
				Palette.Black,
				M.SmoothPlastic,
				FLAT
			)
		end
	end
	if item.seed % 3 == 0 then
		b:Ball(
			"Bag",
			1.8,
			(f * CFrame.new(4.4, 0.7, 0.5)).Position,
			rgb(28, 28, 30),
			M.SmoothPlastic,
			{ shadow = false }
		)
	end
end

function BUILD.cabinet(b, item)
	local f = item.frame
	b:Part("Cabinet", Vector3.new(4, 4.4, 1.5), f * CFrame.new(0, 2.5, 0), rgb(192, 190, 180), M.Metal)
	b:Part(
		"CabinetBase",
		Vector3.new(4.4, 0.6, 1.9),
		f * CFrame.new(0, 0.3, 0),
		Palette.Concrete,
		M.Concrete,
		FLAT
	)
	b:Part(
		"CabinetSeam",
		Vector3.new(0.08, 4, 1.56),
		f * CFrame.new(0, 2.5, 0),
		rgb(112, 110, 104),
		M.Metal,
		FLAT
	)
end

-- أراضي الحي الفاضية: حصى وشجيرات برية ومخلفات بناء وأثر سيارات على الرمل
local SOIL = { rgb(188, 160, 118), rgb(176, 150, 112), rgb(196, 170, 130) }
local GROUND = -0.2
function BUILD.gravel(b, item)
	for k = 1, 3 do
		local x, z = (hash(item.seed, k) - 0.5) * 7, (hash(item.seed, k + 5) - 0.5) * 7
		b:Cylinder(
			"Gravel",
			4 + 5 * hash(item.seed, k + 9),
			0.05,
			item.frame * CFrame.new(x, GROUND + 0.005 * k, z),
			SOIL[k],
			M.Pebble,
			FLAT
		)
	end
end
function BUILD.shrub(b, item)
	for k = 1, 4 do
		local x, z = (hash(item.seed, k) - 0.5) * 2.4, (hash(item.seed, k + 5) - 0.5) * 2.4
		local size = 0.9 + 1.1 * hash(item.seed, k + 9)
		b:Ball(
			"Shrub",
			size,
			(item.frame * CFrame.new(x, GROUND + size * 0.3, z)).Position,
			rgb(112 + k * 6, 112, 70),
			M.Grass,
			FLAT
		)
	end
end
function BUILD.rubble(b, item)
	for k = 1, 6 do
		local x, z = (hash(item.seed, k) - 0.5) * 6, (hash(item.seed, k + 5) - 0.5) * 6
		local size = 0.6 + 1.3 * hash(item.seed, k + 9)
		b:Part(
			"Rubble",
			Vector3.new(size, size * 0.6, size * 1.3),
			item.frame * CFrame.new(x, GROUND + size * 0.2, z) * CFrame.Angles(k, k * 1.7, k * 0.6),
			if k % 3 == 0 then rgb(196, 190, 178) else rgb(164, 150, 130),
			M.Concrete,
			FLAT
		)
	end
end
function BUILD.tracks(b, item)
	for _, x in { -2.6, 2.6 } do
		b:Part(
			"SandTracks",
			Vector3.new(0.9, 0.05, 17),
			item.frame * CFrame.new(x, GROUND, 0),
			rgb(182, 154, 112),
			M.Sand,
			FLAT
		)
	end
end

function StreetDetailGenerator.build(b: any, item: Item)
	BUILD[item.kind](b, item)
end

return StreetDetailGenerator
