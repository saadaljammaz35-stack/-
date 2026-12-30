--!strict
-- أثاث مبني من قطع مفصلة. كل قطعة لها أصل على الأرض وواجهتها -Z.
local Palette = require(script.Parent.Parent.Palette)

local F = {}
local M = Enum.Material
local rgb = Color3.fromRGB

function F.bed(b: any, frame: CFrame, width: number, color: Color3): any
	local g = b:Group("Bed", frame)
	g:Part("Frame", Vector3.new(width + 0.5, 1.1, 8), Vector3.new(0, 0.75, 0), Palette.Wood, M.Wood)
	local mattress =
		g:Part("Mattress", Vector3.new(width, 1, 7.5), Vector3.new(0, 1.8, 0), Palette.White, M.Fabric)
	g:Part("Headboard", Vector3.new(width + 0.5, 4.4, 0.5), Vector3.new(0, 2.4, 4), Palette.Wood, M.Wood)
	g:Part(
		"Blanket",
		Vector3.new(width + 0.25, 0.4, 5),
		Vector3.new(0, 2.32, -1.3),
		color,
		M.Fabric,
		{ collide = false }
	)
	g:Part(
		"BlanketFold",
		Vector3.new(width + 0.27, 0.5, 0.8),
		Vector3.new(0, 2.38, 1.1),
		color:Lerp(Palette.White, 0.5),
		M.Fabric,
		{ collide = false }
	)
	local pillows = if width > 5 then { -width / 4, width / 4 } else { 0 }
	for _, x in pillows do
		g:Part(
			"Pillow",
			Vector3.new(2.6, 0.6, 1.4),
			CFrame.new(x, 2.55, 2.9) * CFrame.Angles(math.rad(-12), 0, 0),
			Palette.White,
			M.Fabric,
			{ collide = false }
		)
	end
	return mattress
end

function F.nightstand(b: any, frame: CFrame): any
	local g = b:Group("Nightstand", frame)
	g:Part("Body", Vector3.new(2, 2.3, 1.8), Vector3.new(0, 1.15, 0), Palette.Wood, M.Wood)
	local drawer = g:Group("Drawer", CFrame.new(0, 1.5, -0.6))
	local face = drawer:Part(
		"Face",
		Vector3.new(1.7, 0.8, 0.9),
		Vector3.zero,
		Palette.WoodLight,
		M.Wood,
		{ collide = false }
	)
	drawer:Part(
		"Knob",
		Vector3.new(0.3, 0.15, 0.2),
		Vector3.new(0, 0, -0.52),
		Palette.Gold,
		M.Metal,
		{ collide = false, shadow = false }
	)
	drawer.Parent.PrimaryPart = face
	b:Slider(drawer.Parent, Vector3.new(0, 0, -1), 0.4, "OpenDrawer", "افتح الدرج", {})
	g:Cylinder("LampBase", 0.7, 0.9, Vector3.new(0.4, 2.75, 0.2), Palette.Gold, M.Metal, { collide = false })
	g:Cylinder(
		"LampShade",
		1.2,
		0.9,
		Vector3.new(0.4, 3.6, 0.2),
		rgb(236, 220, 190),
		M.Fabric,
		{ collide = false }
	)
	return g
end

function F.wardrobe(b: any, frame: CFrame, width: number): any
	local g = b:Group("Wardrobe", frame)
	local body = g:Part("Body", Vector3.new(width, 9, 2.2), Vector3.new(0, 4.5, 0), Palette.Wood, M.Wood)
	for index = 0, 2 do
		g:Part(
			"DoorFace",
			Vector3.new(width / 3 - 0.15, 8.5, 0.12),
			Vector3.new((index - 1) * width / 3, 4.5, -1.15),
			Palette.WoodLight,
			M.Wood,
			{ collide = false, shadow = false }
		)
		g:Part(
			"Handle",
			Vector3.new(0.12, 1.2, 0.2),
			Vector3.new((index - 1) * width / 3 + width / 7, 4.5, -1.28),
			Palette.Gold,
			M.Metal,
			{ collide = false, shadow = false }
		)
	end
	return body
end

function F.desk(b: any, frame: CFrame): any
	local g = b:Group("Desk", frame)
	local top = g:Part("Top", Vector3.new(6, 0.25, 2.8), Vector3.new(0, 2.9, 0), Palette.WoodLight, M.Wood)
	for _, x in { -2.8, 2.8 } do
		g:Part("Side", Vector3.new(0.2, 2.8, 2.6), Vector3.new(x, 1.4, 0), Palette.WoodLight, M.Wood)
	end
	g:Part(
		"Laptop",
		Vector3.new(1.6, 0.1, 1.1),
		Vector3.new(0, 3.08, -0.1),
		rgb(120, 124, 130),
		M.Metal,
		{ collide = false }
	)
	g:Part(
		"LaptopScreen",
		Vector3.new(1.6, 1.1, 0.08),
		CFrame.new(0, 3.6, 0.5) * CFrame.Angles(math.rad(12), 0, 0),
		Palette.Black,
		M.Glass,
		{ collide = false }
	)
	for index, color in { Palette.Red, rgb(40, 80, 120), Palette.Leaf } do
		g:Part(
			"Book",
			Vector3.new(0.3, 1.1, 0.8),
			Vector3.new(1.8 + index * 0.32, 3.58, 0.6),
			color,
			M.SmoothPlastic,
			{ collide = false, shadow = false }
		)
	end
	return top
end

function F.chair(b: any, frame: CFrame, color: Color3): any
	local g = b:Group("Chair", frame)
	local seat = g:Part("Seat", Vector3.new(2, 0.35, 2), Vector3.new(0, 1.8, 0), color, M.Fabric)
	g:Part("Back", Vector3.new(2, 2.4, 0.25), Vector3.new(0, 3.1, 0.9), color, M.Fabric)
	for _, x in { -0.85, 0.85 } do
		for _, z in { -0.85, 0.85 } do
			g:Part(
				"Leg",
				Vector3.new(0.2, 1.7, 0.2),
				Vector3.new(x, 0.85, z),
				Palette.Wood,
				M.Wood,
				{ collide = false }
			)
		end
	end
	b:Interact(seat, "Sit", "اجلس", {})
	return seat
end

function F.sofa(b: any, frame: CFrame, width: number, color: Color3): any
	local g = b:Group("Sofa", frame)
	local seat = g:Part("Seat", Vector3.new(width, 1.1, 3), Vector3.new(0, 1.25, 0), color, M.Fabric)
	g:Part("Base", Vector3.new(width, 0.6, 2.8), Vector3.new(0, 0.5, 0), Palette.Wood, M.Wood)
	g:Part(
		"Back",
		Vector3.new(width, 2.2, 0.9),
		CFrame.new(0, 2.6, 1.3) * CFrame.Angles(math.rad(-8), 0, 0),
		color,
		M.Fabric
	)
	for _, side in { -1, 1 } do
		g:Part(
			"Arm",
			Vector3.new(0.8, 1.9, 3.2),
			Vector3.new(side * (width / 2 + 0.3), 1.6, 0),
			color:Lerp(Palette.Black, 0.12),
			M.Fabric
		)
	end
	for index = 1, math.floor(width / 2.8) do
		g:Part(
			"Cushion",
			Vector3.new(1.4, 1.4, 0.5),
			CFrame.new(-width / 2 + index * 2.6 - 1, 2.5, 0.7) * CFrame.Angles(math.rad(-16), 0, 0),
			if index % 2 == 0 then Palette.Sadu else Palette.Gold,
			M.Fabric,
			{ collide = false, tags = { "SmallProp" } }
		)
	end
	b:Interact(seat, "Sit", "اجلس", {})
	return seat
end

-- جلسة عربية أرضية على ثلاث جهات.
function F.majlis(b: any, frame: CFrame, width: number, depth: number)
	local g = b:Group("Majlis", frame)
	g:Part(
		"Rug",
		Vector3.new(width - 1, 0.1, depth - 1),
		Vector3.new(0, 0.05, 0),
		Palette.Sadu,
		M.Fabric,
		{ collide = false, shadow = false }
	)
	for index = 0, 5 do
		g:Part(
			"RugStripe",
			Vector3.new(width - 2, 0.03, 0.4),
			Vector3.new(0, 0.12, -depth / 2 + 2.4 + index * (depth - 4.8) / 5),
			if index % 2 == 0 then Palette.Black else Palette.Gold,
			M.Fabric,
			{ collide = false, shadow = false }
		)
	end
	local function run(length: number, offset: CFrame)
		local r = g:At(offset)
		local seat = r:Part(
			"FloorSeat",
			Vector3.new(length, 0.9, 2.8),
			Vector3.new(0, 0.45, 0),
			Palette.Sadu,
			M.Fabric
		)
		r:Part("FloorBack", Vector3.new(length, 2, 0.7), Vector3.new(0, 1.8, 1.2), Palette.Sadu, M.Fabric)
		r:Part(
			"Piping",
			Vector3.new(length, 0.16, 0.1),
			Vector3.new(0, 0.8, -1.42),
			Palette.Gold,
			M.Fabric,
			{ collide = false, shadow = false }
		)
		for index = 1, math.floor(length / 5) do
			r:Part(
				"ArmRest",
				Vector3.new(1, 1.4, 2.4),
				Vector3.new(-length / 2 + index * 5 - 0.6, 1.5, -0.1),
				Palette.Black,
				M.Fabric
			)
		end
		b:Interact(seat, "Sit", "تفضل اجلس", {})
	end
	run(width - 1, CFrame.new(0, 0, depth / 2 - 1.8))
	run(depth - 5, CFrame.new(-width / 2 + 1.8, 0, -1.6) * CFrame.Angles(0, math.rad(-90), 0))
	run(depth - 5, CFrame.new(width / 2 - 1.8, 0, -1.6) * CFrame.Angles(0, math.rad(90), 0))
	local table_ =
		g:Part("CoffeeTable", Vector3.new(5, 1.1, 2.6), Vector3.new(0, 0.6, 0), Palette.Wood, M.Wood)
	g:Cylinder("Dallah", 0.8, 1.3, Vector3.new(-0.8, 1.8, 0), Palette.Gold, M.Metal, { collide = false })
	g:Part(
		"DallahSpout",
		Vector3.new(0.18, 0.7, 0.18),
		CFrame.new(-1.3, 2, 0) * CFrame.Angles(0, 0, math.rad(40)),
		Palette.Gold,
		M.Metal,
		{ collide = false }
	)
	for index = 1, 4 do
		g:Cylinder(
			"Finjan",
			0.35,
			0.35,
			Vector3.new(0.1 + index * 0.45, 1.33, 0.4),
			Palette.White,
			M.Marble,
			{ collide = false, shadow = false }
		)
	end
	g:Cylinder(
		"DatesPlate",
		1.2,
		0.2,
		Vector3.new(1.2, 1.25, -0.6),
		Palette.Gold,
		M.Metal,
		{ collide = false }
	)
	b:Interact(table_, "DrinkCoffee", "تقهوى", {})
end

function F.tvUnit(b: any, frame: CFrame, id: string?)
	local g = b:Group("TVUnit", frame)
	g:Part("Cabinet", Vector3.new(11, 1.8, 2), Vector3.new(0, 0.9, 0), Palette.Wood, M.Wood)
	g:Part("Panel", Vector3.new(12, 9, 0.3), Vector3.new(0, 4.5, 1), Palette.Stone[2], M.Limestone)
	local screen = g:Part(
		"Screen",
		Vector3.new(7.6, 4.3, 0.2),
		Vector3.new(0, 5, 0.7),
		Palette.Black,
		M.Glass,
		{ attributes = { State = "Off" } }
	)
	if id then
		screen:SetAttribute("InteractId", id)
	end
	screen:AddTag("TVScreen")
	b:Light(screen, "SurfaceLight", 14, 1.2, rgb(140, 180, 255), false, 110, Enum.NormalId.Front)
	b:Interact(screen, "WatchTV", "شغّل التلفزيون", {})
end

function F.kitchen(b: any, frame: CFrame)
	local g = b:Group("Kitchen", frame)
	local stone = rgb(60, 58, 58)
	g:Part("CounterA", Vector3.new(13, 3, 2.4), Vector3.new(0, 1.5, 5.6), rgb(226, 222, 212), M.SmoothPlastic)
	g:Part("TopA", Vector3.new(13.2, 0.25, 2.6), Vector3.new(0, 3.1, 5.5), stone, M.Granite)
	g:Part("UpperA", Vector3.new(13, 2.6, 1.4), Vector3.new(0, 8, 6.1), rgb(226, 222, 212), M.SmoothPlastic)
	local stove = g:Part(
		"Stove",
		Vector3.new(2.6, 0.14, 2),
		Vector3.new(-2, 3.3, 5.5),
		Palette.Black,
		M.Glass,
		{ collide = false }
	)
	for _, x in { -0.6, 0.6 } do
		for _, z in { -0.5, 0.5 } do
			g:Cylinder(
				"Burner",
				0.8,
				0.08,
				Vector3.new(-2 + x, 3.4, 5.5 + z),
				rgb(70, 70, 72),
				M.Metal,
				{ collide = false, shadow = false }
			)
		end
	end
	g:Part(
		"Sink",
		Vector3.new(2.4, 0.1, 1.5),
		Vector3.new(3, 3.26, 5.5),
		rgb(190, 194, 196),
		M.Metal,
		{ collide = false }
	)
	g:Part(
		"Tap",
		Vector3.new(0.18, 1.1, 0.18),
		Vector3.new(3, 3.8, 6.3),
		rgb(190, 194, 196),
		M.Metal,
		{ collide = false }
	)
	local fridge =
		g:Part("Fridge", Vector3.new(3.2, 8, 2.8), Vector3.new(-5.2, 4, -4.4), rgb(196, 200, 204), M.Metal)
	g:Part(
		"FridgeSplit",
		Vector3.new(3.22, 0.1, 2.82),
		Vector3.new(-5.2, 5.2, -4.4),
		Palette.Black,
		M.Metal,
		{ collide = false, shadow = false }
	)
	b:Interact(fridge, "EatFood", "كل شي من الثلاجة", { Food = "home_meal" })
	b:Interact(stove, "DrinkCoffee", "سوّ قهوة", {})
	g:Part("Table", Vector3.new(5, 0.25, 3.4), Vector3.new(2, 3, -1), Palette.WoodLight, M.Wood)
	g:Cylinder("TableLeg", 0.8, 2.9, Vector3.new(2, 1.45, -1), Palette.Wood, M.Wood)
	local plate = g:Cylinder(
		"Breakfast",
		1.6,
		0.15,
		Vector3.new(1.4, 3.2, -1),
		Palette.White,
		M.Marble,
		{ collide = false }
	)
	plate:SetAttribute("InteractId", "breakfast_home")
	b:Interact(plate, "EatFood", "افطر", { Food = "breakfast" })
	g:Cylinder(
		"Bread",
		1.2,
		0.15,
		Vector3.new(1.4, 3.34, -1),
		rgb(208, 160, 96),
		M.Sand,
		{ collide = false, shadow = false }
	)
	g:Cylinder(
		"TeaGlass",
		0.4,
		0.6,
		Vector3.new(3, 3.4, -0.6),
		rgb(170, 70, 30),
		M.Glass,
		{ collide = false, transparency = 0.2 }
	)
	F.chair(b, frame * CFrame.new(2, 0, -3.4) * CFrame.Angles(0, math.pi, 0), Palette.WoodLight)
end

function F.bathroom(b: any, frame: CFrame)
	local g = b:Group("Bathroom", frame)
	g:Part("ToiletBase", Vector3.new(1.4, 1.5, 2), Vector3.new(-2, 0.75, 1), Palette.White, M.Marble)
	g:Part("ToiletTank", Vector3.new(1.6, 2, 0.7), Vector3.new(-2, 2, 2.2), Palette.White, M.Marble)
	g:Part("Vanity", Vector3.new(3.4, 2.8, 1.8), Vector3.new(1.8, 1.4, 2), Palette.Wood, M.Wood)
	g:Part("Basin", Vector3.new(2, 0.35, 1.3), Vector3.new(1.8, 2.95, 1.9), Palette.White, M.Marble)
	g:Part(
		"Mirror",
		Vector3.new(3, 3, 0.1),
		Vector3.new(1.8, 5.8, 2.85),
		rgb(200, 214, 220),
		M.Glass,
		{ reflectance = 0.5, collide = false }
	)
end

function F.bookshelf(b: any, frame: CFrame, seed: number)
	local g = b:Group("Bookshelf", frame)
	local rng = Random.new(seed)
	g:Part("Back", Vector3.new(6, 8, 0.2), Vector3.new(0, 4, 0.7), Palette.Wood, M.Wood)
	for _, x in { -3, 3 } do
		g:Part("Side", Vector3.new(0.25, 8, 1.6), Vector3.new(x, 4, 0), Palette.Wood, M.Wood)
	end
	for level = 0, 4 do
		g:Part(
			"Shelf",
			Vector3.new(6, 0.2, 1.6),
			Vector3.new(0, 0.2 + level * 1.9, 0),
			Palette.Wood,
			M.Wood,
			{ collide = false }
		)
		if level < 4 then
			local x = -2.7
			while x < 2.4 do
				local width = rng:NextNumber(0.25, 0.5)
				g:Part(
					"Book",
					Vector3.new(width, rng:NextNumber(1, 1.5), 1),
					Vector3.new(x + width / 2, 0.95 + level * 1.9, 0.1),
					Color3.fromHSV(rng:NextNumber(), 0.5, rng:NextNumber(0.3, 0.7)),
					M.SmoothPlastic,
					{ collide = false, shadow = false, tags = { "SmallProp" } }
				)
				x += width + 0.05
			end
		end
	end
end

function F.picture(b: any, frame: CFrame, w: number, h: number, color: Color3)
	b:Part(
		"PictureFrame",
		Vector3.new(w + 0.4, h + 0.4, 0.14),
		frame,
		Palette.Gold,
		M.Wood,
		{ collide = false, shadow = false }
	)
	b:Part(
		"Picture",
		Vector3.new(w, h, 0.05),
		frame * CFrame.new(0, 0, -0.08),
		color,
		M.SmoothPlastic,
		{ collide = false, shadow = false }
	)
end

function F.curtains(b: any, frame: CFrame, width: number, height: number, color: Color3)
	b:Cylinder(
		"CurtainRod",
		0.16,
		width + 2,
		frame * CFrame.new(0, height / 2 + 0.5, 0) * CFrame.Angles(0, 0, math.rad(90)),
		Palette.Gold,
		M.Metal,
		{ collide = false, shadow = false }
	)
	for _, side in { -1, 1 } do
		b:Part(
			"Curtain",
			Vector3.new(width * 0.26, height + 1.4, 0.3),
			frame * CFrame.new(side * (width / 2 + 0.2), -0.2, 0),
			color,
			M.Fabric,
			{ collide = false }
		)
	end
end

function F.plant(b: any, position: Vector3)
	b:Cylinder("Pot", 1.6, 1.6, position + Vector3.new(0, 0.8, 0), Palette.Stone[3], M.Concrete)
	for index = 1, 6 do
		b:Part(
			"Leaf",
			Vector3.new(0.7, 0.08, 2.6),
			CFrame.new(position + Vector3.new(0, 1.8, 0))
				* CFrame.Angles(0, index * math.pi / 3, 0)
				* CFrame.Angles(math.rad(48), 0, 0)
				* CFrame.new(0, 0, -1.2),
			Palette.Leaf,
			M.Grass,
			{ collide = false, shadow = false }
		)
	end
end

function F.ceilingLight(b: any, position: Vector3, room: string, range: number)
	local lamp = b:Cylinder("CeilingLamp", 3, 0.3, position, rgb(255, 244, 222), M.SmoothPlastic, {
		collide = false,
		shadow = false,
		tags = { "HomeLight" },
		attributes = { Room = room, State = "Off" },
	})
	b:Light(lamp, "PointLight", range, 1.15, rgb(255, 226, 184), false)
end

function F.switch(b: any, frame: CFrame, room: string)
	local plate = b:Part(
		"LightSwitch",
		Vector3.new(0.6, 0.9, 0.12),
		frame,
		Palette.White,
		M.SmoothPlastic,
		{ collide = false, shadow = false }
	)
	b:Interact(plate, "ToggleLight", "اللمبة", { Room = room, Range = 6 })
end

return F
