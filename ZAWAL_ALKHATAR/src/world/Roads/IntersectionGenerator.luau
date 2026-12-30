--!strict
-- إشارات المرور وخطوط المشاة عند التقاطعات الرئيسية التي يكتشفها TrafficGraph.
local Palette = require(script.Parent.Parent.Palette)

local IntersectionGenerator = {}

function IntersectionGenerator.build(b: any, graph: any): number
	local count = 0
	local done: { [string]: boolean } = {}
	for _, id in graph.lanes do
		local path = graph.paths[id]
		if path.signal and path.lane == 1 then
			local stop = path.points[#path.points]
			local direction = ((stop - path.points[#path.points - 1]) * Vector3.new(1, 0, 1)).Unit
			local frame = CFrame.lookAt(stop, stop + direction)
			local road = graph.network.edges[path.edge].road
			local key = `{path.signal}_{path.edge}_{path.toNode}`
			if not done[key] then
				done[key] = true
				count += 1
				local center = if road.oneway
					then (path.lanes - 1) / 2 * math.min(road.width / path.lanes, 12.5)
					else 0
				local width = if road.oneway then road.width else road.width / 2
				local g = b:Group("Signal", frame)
				g.Parent:AddTag("TrafficSignal")
				g.Parent:SetAttribute("Signal", path.signal)
				g.Parent:SetAttribute("Phase", path.phase)
				g:Part(
					"StopLine",
					Vector3.new(width - 1, 0.06, 1.4),
					Vector3.new(-center, 0.12, -1),
					Palette.White,
					Enum.Material.SmoothPlastic,
					{ collide = false, shadow = false }
				)
				for stripe = 1, math.floor(width / 3.4) do
					g:Part(
						"Zebra",
						Vector3.new(1.7, 0.06, 7),
						Vector3.new(-center - width / 2 + stripe * 3.4 - 1.2, 0.12, -6),
						Palette.White,
						Enum.Material.SmoothPlastic,
						{ collide = false, shadow = false }
					)
				end
				local side = -center + width / 2 + 3
				g:Cylinder(
					"Pole",
					0.7,
					20,
					Vector3.new(side, 10, -9),
					Color3.fromRGB(70, 72, 74),
					Enum.Material.Metal
				)
				g:Part(
					"Arm",
					Vector3.new(width * 0.6, 0.4, 0.4),
					Vector3.new(side - width * 0.3, 19.6, -9),
					Color3.fromRGB(70, 72, 74),
					Enum.Material.Metal,
					{ collide = false }
				)
				for _, spot in { Vector3.new(side - width * 0.55, 18, -8.6), Vector3.new(side, 11, -8.5) } do
					g:Part(
						"Housing",
						Vector3.new(1.6, 4.4, 0.8),
						spot,
						Palette.Black,
						Enum.Material.SmoothPlastic,
						{ collide = false }
					)
					for index, lamp in { { "Red", 1.35 }, { "Yellow", 0 }, { "Green", -1.35 } } :: { any } do
						g:Part(
							lamp[1],
							Vector3.new(1, 1, 0.2),
							spot + Vector3.new(0, lamp[2], 0.45),
							Color3.fromRGB(40, 40, 40),
							Enum.Material.SmoothPlastic,
							{ collide = false, shadow = false, attributes = { Slot = index } }
						)
					end
				end
			end
		end
	end
	return count
end

return IntersectionGenerator
