--!strict
local Palette = require(script.Parent.Parent.Palette)
local StreetLightGenerator = require(script.Parent.Parent.Roads.StreetLightGenerator)

local ParkingGenerator = {}

function ParkingGenerator.build(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	b:Part(
		"Lot",
		Vector3.new(W, 1, D),
		Vector3.new(0, -0.45, 0),
		Palette.Asphalt,
		Enum.Material.Asphalt,
		{ shadow = false }
	)
	local bays = math.floor(W / 10)
	for index = 0, bays do
		for _, side in { -1, 1 } do
			b:Part(
				"BayLine",
				Vector3.new(0.4, 0.05, 18),
				Vector3.new(-W / 2 + index * W / bays, 0.08, side * (D / 2 - 11)),
				Palette.White,
				Enum.Material.SmoothPlastic,
				{ collide = false, shadow = false }
			)
			if index < bays then
				b:Part(
					"WheelStop",
					Vector3.new(6, 0.6, 0.8),
					Vector3.new(-W / 2 + (index + 0.5) * W / bays, 0.35, side * (D / 2 - 2.4)),
					Color3.fromRGB(214, 180, 60),
					Enum.Material.Concrete,
					{ tags = { "SmallProp" } }
				)
			end
		end
	end
	for _, x in { -W * 0.3, W * 0.3 } do
		StreetLightGenerator.lamp(b, CFrame.new(x, 0, 0), false)
	end
	b:Spot("ParkingLot", CFrame.new(0, 3, 0))
end

return ParkingGenerator
