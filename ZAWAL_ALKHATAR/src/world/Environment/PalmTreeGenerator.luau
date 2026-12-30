--!strict
-- نخيل وأشجار وشجيرات. detail 1 بعيد، 2 قريب.
local Palette = require(script.Parent.Parent.Palette)

local PalmTreeGenerator = {}

function PalmTreeGenerator.palm(b: any, frame: CFrame, height: number, detail: number, seed: number?)
	local g = b:At(frame * CFrame.Angles(0, (seed or 0) * 1.7, 0))
	local trunkParts = if detail >= 2 then 3 else 1
	for index = 1, trunkParts do
		local h = height / trunkParts
		g:Cylinder(
			"Trunk",
			1.7 - index * 0.16,
			h + 0.2,
			CFrame.new((index - 1) * 0.12, h * (index - 0.5), 0)
				* CFrame.Angles(0, 0, math.rad((index - 1) * -1.5)),
			Palette.Trunk,
			Enum.Material.Wood
		)
	end
	local fronds = if detail >= 2 then 9 else 4
	for index = 1, fronds do
		local turn = CFrame.new(0.24, height, 0) * CFrame.Angles(0, index / fronds * math.pi * 2, 0)
		local green = Palette.Leaf:Lerp(Palette.Grass, (index % 3) * 0.3)
		g:Part(
			"Frond",
			Vector3.new(1.5, 0.12, 5.4),
			turn * CFrame.Angles(math.rad(22), 0, 0) * CFrame.new(0, 0, -2.6),
			green,
			Enum.Material.Grass,
			{ collide = false }
		)
		if detail >= 2 then
			g:Part(
				"Frond",
				Vector3.new(1.1, 0.12, 4.8),
				turn
					* CFrame.Angles(math.rad(22), 0, 0)
					* CFrame.new(0, 0, -5.1)
					* CFrame.Angles(math.rad(-46), 0, 0)
					* CFrame.new(0, 0, -2.3),
				green,
				Enum.Material.Grass,
				{ collide = false }
			)
		end
	end
	if detail >= 2 then
		for index = 1, 3 do
			local angle = index / 3 * math.pi * 2 + 0.5
			g:Ball(
				"Dates",
				1,
				Vector3.new(math.cos(angle) * 1.1, height - 1, math.sin(angle) * 1.1),
				Color3.fromRGB(170, 96, 36),
				Enum.Material.SmoothPlastic,
				{ collide = false }
			)
		end
	end
end

function PalmTreeGenerator.tree(b: any, frame: CFrame, height: number)
	local g = b:At(frame)
	g:Cylinder("Trunk", 1, height * 0.55, Vector3.new(0, height * 0.27, 0), Palette.Trunk, Enum.Material.Wood)
	g:Ball(
		"Crown",
		height * 0.55,
		Vector3.new(0, height * 0.72, 0),
		Palette.Leaf,
		Enum.Material.Grass,
		{ collide = false }
	)
	g:Ball(
		"Crown",
		height * 0.4,
		Vector3.new(height * 0.2, height * 0.62, height * 0.12),
		Palette.Grass,
		Enum.Material.Grass,
		{ collide = false }
	)
	g:Ball(
		"Crown",
		height * 0.38,
		Vector3.new(-height * 0.18, height * 0.6, -height * 0.14),
		Palette.Leaf:Lerp(Palette.Grass, 0.5),
		Enum.Material.Grass,
		{ collide = false }
	)
end

function PalmTreeGenerator.bush(b: any, position: Vector3, size: number)
	b:Ball(
		"Bush",
		size,
		position + Vector3.new(0, size * 0.3, 0),
		Palette.Leaf,
		Enum.Material.Grass,
		{ collide = false, tags = { "SmallProp" } }
	)
end

return PalmTreeGenerator
