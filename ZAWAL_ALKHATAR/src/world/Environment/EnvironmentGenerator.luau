--!strict
-- أرض الحي مع فتحات منحدرات الأنفاق، وحدود المنطقة، ونهايات الشوارع المقصوصة عند حد الحي.
local Palette = require(script.Parent.Parent.Palette)

local EnvironmentGenerator = {}
EnvironmentGenerator.GroundTop = -0.2

function EnvironmentGenerator.ground(b: any, data: any, studs: number): number
	local g = b:Group("Ground")
	local top = EnvironmentGenerator.GroundTop
	for _, p in data.plates do
		local x0, z0, x1, z1 = p[1] * studs, p[2] * studs, p[3] * studs, p[4] * studs
		g:Part(
			"Ground",
			Vector3.new(x1 - x0, 2, z1 - z0),
			Vector3.new((x0 + x1) / 2, top - 1, (z0 + z1) / 2),
			Palette.Sand,
			Enum.Material.Sand,
			{ shadow = false }
		)
	end
	for _, t in data.triangles do
		g:Triangle(
			Vector3.new(t[1] * studs, top, t[2] * studs),
			Vector3.new(t[3] * studs, top, t[4] * studs),
			Vector3.new(t[5] * studs, top, t[6] * studs),
			2,
			Palette.Sand,
			Enum.Material.Sand
		)
	end
	return #data.plates
end

-- حيث ينقطع الشارع عند حد البيانات نضع حواجز ولوحة، حتى لا يبدو الشارع مبتورًا.
function EnvironmentGenerator.edges(b: any, mapData: any, network: any): number
	local g = b:Group("MapEdge")
	local boundary = mapData.Boundary
	local count = 0
	for _, node in network.nodes do
		if #node.edges == 1 then
			local near = math.huge
			for index = 1, #boundary do
				local a, c = boundary[index], boundary[index % #boundary + 1]
				local span = c - a
				local flatPosition = node.position * Vector3.new(1, 0, 1)
				local t = math.clamp((flatPosition - a):Dot(span) / math.max(span:Dot(span), 1e-6), 0, 1)
				near = math.min(near, (a + span * t - flatPosition).Magnitude)
			end
			local edge = network.edges[node.edges[1]]
			if near < 6 and not edge.road.fictional then
				local other = if edge.a == node.id then edge.points[2] else edge.points[#edge.points - 1]
				local inward = ((other - node.position) * Vector3.new(1, 0, 1)).Unit
				local frame = CFrame.lookAt(node.position + inward * 8, node.position + inward * 40)
				local width = edge.road.width
				for index = 1, math.max(2, math.floor(width / 7)) do
					g:Part(
						"Barrier",
						Vector3.new(6.4, 3.4, 1.8),
						frame * CFrame.new(-width / 2 + (index - 0.5) * 7, 1.7, 0),
						if index % 2 == 0 then Palette.White else Palette.Red,
						Enum.Material.Concrete
					)
				end
				count += 1
			end
		end
	end
	return count
end

return EnvironmentGenerator
