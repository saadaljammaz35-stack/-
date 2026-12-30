--!strict
-- سوق من عشرة محلات بواجهات زجاجية وداخل بسيط مرئي، والبقالة والمطعم بداخل قابل للدخول.
local Palette = require(script.Parent.Parent.Palette)

local ShopGenerator = {}
local M = Enum.Material

ShopGenerator.Names = {
	{ "بوفية الصباح", Color3.fromRGB(196, 92, 36) },
	{ "خياط الأناقة", Color3.fromRGB(44, 58, 92) },
	{ "جوالات المدار", Color3.fromRGB(26, 110, 150) },
	{ "مخبز التنور", Color3.fromRGB(160, 100, 44) },
	{ "حلاق النخبة", Color3.fromRGB(120, 30, 34) },
	{ "قرطاسية الطالب", Color3.fromRGB(52, 120, 70) },
	{ "عطور العود", Color3.fromRGB(88, 56, 32) },
	{ "أدوات منزلية", Color3.fromRGB(70, 74, 80) },
	{ "مستلزمات عسكرية", Color3.fromRGB(86, 90, 52) },
	{ "محمصة نجد", Color3.fromRGB(72, 44, 30) },
}

local function shelf(b: any, frame: CFrame, length: number, rng: Random)
	local g = b:At(frame)
	g:Part(
		"Shelf",
		Vector3.new(length, 6.6, 0.4),
		Vector3.new(0, 3.3, 0),
		Color3.fromRGB(200, 200, 196),
		M.Metal
	)
	for level = 1, 4 do
		g:Part(
			"Board",
			Vector3.new(length, 0.18, 3),
			Vector3.new(0, level * 1.6 - 1, 0),
			Color3.fromRGB(226, 226, 222),
			M.Metal
		)
		for index = 0, math.floor(length / 2.4) - 1 do
			for _, side in { -1, 1 } do
				g:Part(
					"Goods",
					Vector3.new(1.9, rng:NextNumber(0.7, 1.2), 1),
					Vector3.new(-length / 2 + 1.3 + index * 2.4, level * 1.6 - 0.45, side * 0.85),
					Color3.fromHSV(rng:NextNumber(), rng:NextNumber(0.35, 0.8), rng:NextNumber(0.55, 0.95)),
					M.SmoothPlastic,
					{ collide = false, shadow = false, tags = { "SmallProp" } }
				)
			end
		end
	end
end

function ShopGenerator.row(b: any, lot: any)
	local W, D = lot.size.X, lot.size.Z
	b:Part(
		"Pavement",
		Vector3.new(W, 1, D),
		Vector3.new(0, -0.5, 0),
		Color3.fromRGB(150, 146, 140),
		M.Pavement,
		{ shadow = false }
	)
	local depth, unitWidth = 36, W / 10
	local z0 = D / 2 - depth
	for index, shop in ShopGenerator.Names do
		local rng = Random.new(index * 97)
		local g = b:Group(`Shop_{index}`, CFrame.new(-W / 2 + (index - 0.5) * unitWidth, 0, z0))
		g.Parent:AddTag("Damageable")
		local wall = Palette.Walls[index % #Palette.Walls + 1]
		g:Part(
			"Floor",
			Vector3.new(unitWidth, 0.3, depth),
			Vector3.new(0, 0.15, depth / 2),
			Color3.fromRGB(214, 208, 198),
			M.Marble,
			{ shadow = false }
		)
		g:Part("Back", Vector3.new(unitWidth, 15, 0.8), Vector3.new(0, 7.5, depth - 0.4), wall, M.Concrete)
		g:Part(
			"Side",
			Vector3.new(0.7, 15, depth),
			Vector3.new(unitWidth / 2 - 0.35, 7.5, depth / 2),
			wall,
			M.Concrete
		)
		if index == 1 then
			g:Part(
				"Side",
				Vector3.new(0.7, 15, depth),
				Vector3.new(-unitWidth / 2 + 0.35, 7.5, depth / 2),
				wall,
				M.Concrete
			)
		end
		g:Part(
			"Roof",
			Vector3.new(unitWidth, 1, depth + 1),
			Vector3.new(0, 15.2, depth / 2 - 0.5),
			Palette.Concrete,
			M.Concrete
		)
		g:Part("Parapet", Vector3.new(unitWidth, 4.4, 1), Vector3.new(0, 16.8, -0.4), wall, M.Limestone)
		local board = g:Part(
			"Board",
			Vector3.new(unitWidth - 1, 3.4, 0.6),
			Vector3.new(0, 12.9, -0.8),
			shop[2] :: Color3,
			M.SmoothPlastic,
			{ attributes = { Emissive = true }, tags = { "NightWindow" } }
		)
		g:Sign(board, shop[1] :: string, Enum.NormalId.Front, Palette.White, true)
		for _, side in { -1, 1 } do
			g:Part(
				"Glass",
				Vector3.new(unitWidth / 2 - 3.2, 10.6, 0.25),
				Vector3.new(side * (unitWidth / 4 + 1.2), 5.8, 0),
				Color3.fromRGB(170, 196, 206),
				M.Glass,
				{ transparency = 0.55 }
			)
		end
		g:Door(
			"Door",
			CFrame.new(-2.1, 0.3, 0),
			Vector3.new(4.2, 9.4, 0.3),
			Color3.fromRGB(60, 62, 66),
			M.Metal,
			{ glass = true }
		)
		g:Part(
			"Counter",
			Vector3.new(unitWidth - 6, 3.4, 2),
			Vector3.new(1, 1.9, depth - 9),
			Palette.Wood,
			M.Wood
		)
		for row = 1, 3 do
			g:Part(
				"Display",
				Vector3.new(unitWidth - 2, 0.3, 1.6),
				Vector3.new(0, 2 + row * 2.4, depth - 1.8),
				Palette.WoodLight,
				M.Wood,
				{ collide = false }
			)
			for item = 1, 5 do
				g:Part(
					"Goods",
					Vector3.new(1.4, rng:NextNumber(0.8, 1.7), 1),
					Vector3.new(-unitWidth / 2 + item * 2.6, 2.9 + row * 2.4, depth - 1.8),
					(shop[2] :: Color3):Lerp(Color3.fromHSV(rng:NextNumber(), 0.5, 0.9), 0.6),
					M.SmoothPlastic,
					{ collide = false, shadow = false, tags = { "SmallProp" } }
				)
			end
		end
		local lamp = g:Part(
			"CeilingLight",
			Vector3.new(unitWidth * 0.5, 0.2, 8),
			Vector3.new(0, 14.4, depth * 0.45),
			Color3.fromRGB(255, 246, 226),
			M.Neon,
			{ collide = false, shadow = false, tags = { "NightWindow" } }
		)
		g:Light(lamp, "PointLight", 26, 0.9, Color3.fromRGB(255, 240, 214), false)
	end
	for index = 0, 9 do
		b:Part(
			"BayLine",
			Vector3.new(0.4, 0.05, 18),
			Vector3.new(-W / 2 + 8 + index * unitWidth, 0.03, -D / 2 + 12),
			Palette.White,
			M.SmoothPlastic,
			{ collide = false, shadow = false }
		)
	end
	b:Spot("ShopsFront", CFrame.new(0, 3, z0 - 8))
	b:Spot("MilitaryShop", CFrame.new(-W / 2 + 8.5 * unitWidth, 3, z0 + 10))
	b:Spot("ShopsInside", CFrame.new(-W / 2 + 9.5 * unitWidth, 3, z0 + 12) * CFrame.Angles(0, math.pi, 0))
end

local function hall(
	b: any,
	lot: any,
	name: string,
	color: Color3,
	height: number,
	spot: string
): (any, number, number, number)
	local W, D = lot.size.X, lot.size.Z
	b:Part(
		"Pavement",
		Vector3.new(W, 1, D),
		Vector3.new(0, -0.5, 0),
		Color3.fromRGB(160, 154, 146),
		M.Pavement,
		{ shadow = false }
	)
	local w, d = W - 4, D - 18
	local z0 = -D / 2 + 15
	b:Part(
		"Floor",
		Vector3.new(w, 0.4, d),
		Vector3.new(0, 0.2, z0 + d / 2),
		Color3.fromRGB(222, 216, 206),
		M.CeramicTiles,
		{ shadow = false }
	)
	b:Part(
		"Roof",
		Vector3.new(w + 1, 1, d + 1),
		Vector3.new(0, height + 0.5, z0 + d / 2),
		Palette.Concrete,
		M.Concrete
	)
	b:Part(
		"Back",
		Vector3.new(w, height, 0.8),
		Vector3.new(0, height / 2, z0 + d - 0.4),
		Palette.Walls[2],
		M.Concrete
	)
	for _, side in { -1, 1 } do
		b:Part(
			"Side",
			Vector3.new(0.8, height, d),
			Vector3.new(side * (w / 2 - 0.4), height / 2, z0 + d / 2),
			Palette.Walls[2],
			M.Concrete
		)
	end
	b:Wall("Front", "x", z0, -w / 2, w / 2, 0, height, 0.8, Palette.Walls[1], M.Concrete, {
		{ at = 0, width = 8.4, bottom = 0, top = 9.6 },
		{ at = -w * 0.3, width = w * 0.26, bottom = 2, top = 9.6 },
		{ at = w * 0.3, width = w * 0.26, bottom = 2, top = 9.6 },
	})
	for _, side in { -1, 1 } do
		b:Part(
			"Glass",
			Vector3.new(w * 0.26, 7.6, 0.2),
			Vector3.new(side * w * 0.3, 5.8, z0),
			Color3.fromRGB(170, 196, 206),
			M.Glass,
			{ transparency = 0.55 }
		)
	end
	b:Door(
		"DoorL",
		CFrame.new(-4.2, 0.4, z0),
		Vector3.new(4.1, 9, 0.3),
		Color3.fromRGB(60, 62, 66),
		M.Metal,
		{ glass = true }
	)
	b:Door(
		"DoorR",
		CFrame.new(4.2, 0.4, z0) * CFrame.Angles(0, math.pi, 0),
		Vector3.new(4.1, 9, 0.3),
		Color3.fromRGB(60, 62, 66),
		M.Metal,
		{ glass = true, angle = -96 }
	)
	b:Part(
		"Parapet",
		Vector3.new(w + 1, 5, 1),
		Vector3.new(0, height + 2, z0 - 0.3),
		Palette.Stone[1],
		M.Limestone
	)
	local board = b:Part(
		"Board",
		Vector3.new(w * 0.7, 4, 0.7),
		Vector3.new(0, height + 1.4, z0 - 1),
		color,
		M.SmoothPlastic,
		{ tags = { "NightWindow" }, attributes = { Emissive = true } }
	)
	b:Sign(board, name, Enum.NormalId.Front, Palette.White, true)
	for index = -1, 1 do
		local lamp = b:Part(
			"CeilingLight",
			Vector3.new(1, 0.2, d * 0.6),
			Vector3.new(index * w * 0.28, height - 0.3, z0 + d / 2),
			Color3.fromRGB(255, 248, 232),
			M.Neon,
			{ collide = false, shadow = false, tags = { "NightWindow" } }
		)
		b:Light(lamp, "PointLight", 30, 0.8, Color3.fromRGB(255, 242, 220), false)
	end
	b:Spot(spot, CFrame.new(0, 3, z0 - 6))
	return b, w, d, z0
end

function ShopGenerator.grocery(b: any, lot: any)
	local _, w, d, z0 =
		hall(b, lot, lot.name or "بقالة", Color3.fromRGB(30, 110, 60), 14, "GroceryFront")
	local rng = Random.new(12)
	for index = 0, 2 do
		shelf(
			b,
			CFrame.new(-w * 0.12 + index * 11, 0.4, z0 + d * 0.62) * CFrame.Angles(0, math.rad(90), 0),
			d * 0.5,
			rng
		)
	end
	local fridge = b:Part(
		"DrinksFridge",
		Vector3.new(16, 8.4, 3),
		Vector3.new(4, 4.6, z0 + d - 2.4),
		Color3.fromRGB(210, 224, 230),
		M.Metal
	)
	b:Part(
		"FridgeGlass",
		Vector3.new(15, 7, 0.15),
		Vector3.new(4, 4.8, z0 + d - 4),
		Color3.fromRGB(160, 210, 230),
		M.Glass,
		{ transparency = 0.4, collide = false }
	)
	b:Interact(fridge, "ShopBuy", "موية باردة", { Item = "water" })
	local counter = b:Part(
		"Counter",
		Vector3.new(3, 3.6, 12),
		Vector3.new(-w / 2 + 7, 2.2, z0 + 11),
		Palette.Wood,
		M.Wood
	)
	b:Part(
		"Register",
		Vector3.new(1.6, 1.4, 1.4),
		Vector3.new(-w / 2 + 7, 4.7, z0 + 9),
		Palette.Black,
		M.SmoothPlastic
	)
	b:Interact(counter, "OpenShop", "الحساب والمشتريات", { Shop = "grocery" })
	b:Spot("GroceryCounter", CFrame.new(-w / 2 + 11, 3.4, z0 + 11) * CFrame.Angles(0, math.rad(90), 0))
	b:Spot("GroceryClerk", CFrame.new(-w / 2 + 3.6, 3.4, z0 + 11) * CFrame.Angles(0, math.rad(-90), 0))
end

function ShopGenerator.restaurant(b: any, lot: any)
	local _, w, d, z0 =
		hall(b, lot, lot.name or "مطعم", Color3.fromRGB(140, 40, 28), 15, "RestaurantFront")
	for column = 0, 2 do
		for row = 0, 1 do
			local x, z = -w * 0.3 + column * w * 0.26, z0 + 9 + row * 12
			b:Part("Table", Vector3.new(5, 0.3, 5), Vector3.new(x, 3.2, z), Palette.WoodLight, M.Wood)
			b:Cylinder("Leg", 0.8, 2.8, Vector3.new(x, 1.7, z), Palette.Black, M.Metal)
			for _, side in { -1, 1 } do
				local chair = b:Part(
					"Chair",
					Vector3.new(2.2, 0.4, 2.2),
					Vector3.new(x + side * 4, 2.1, z),
					Palette.Red,
					M.Fabric
				)
				b:Part(
					"ChairBack",
					Vector3.new(0.3, 2.6, 2.2),
					Vector3.new(x + side * 5, 3.4, z),
					Palette.Red,
					M.Fabric
				)
				b:Interact(chair, "Sit", "اجلس", { FaceYaw = side * 90 })
			end
		end
	end
	local counter = b:Part(
		"Counter",
		Vector3.new(w * 0.5, 3.8, 2.6),
		Vector3.new(w * 0.12, 2.3, z0 + d - 9),
		Palette.Wood,
		M.Wood
	)
	b:Part(
		"KitchenHood",
		Vector3.new(w * 0.4, 3, 4),
		Vector3.new(w * 0.12, 10, z0 + d - 3),
		Color3.fromRGB(180, 180, 178),
		M.DiamondPlate
	)
	b:Part(
		"Grill",
		Vector3.new(w * 0.36, 3.6, 3),
		Vector3.new(w * 0.12, 2.2, z0 + d - 2.6),
		Palette.Black,
		M.Metal
	)
	b:Interact(counter, "OpenShop", "اطلب من المطعم", { Shop = "restaurant" })
	b:Spot("RestaurantCounter", CFrame.new(w * 0.12, 3.4, z0 + d - 13) * CFrame.Angles(0, math.pi, 0))
	b:Spot("RestaurantTable", CFrame.new(-w * 0.3 + 4, 3.4, z0 + 9) * CFrame.Angles(0, math.rad(90), 0))
end

return ShopGenerator
