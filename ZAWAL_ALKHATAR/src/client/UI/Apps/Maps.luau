--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
local Theme = require(script.Parent.Parent.Theme)
local Players = game:GetService("Players")
local MapData = require(ReplicatedStorage.Shared.Config.MapData)
local Spots = require(ReplicatedStorage.Shared.Utilities.Spots)

local LIMIT = 620 -- أقصى عدد خطوط مرسومة
local zoom = 0.05 -- بكسل لكل stud

-- خريطة الحي من نفس بيانات الشوارع التي بُني منها العالم. الشمال للأعلى.
return function(page: Instance, ctx: any)
	local character = Players.LocalPlayer.Character
	local here = if character then character:GetPivot().Position else Vector3.zero
	local center = Vector2.new(here.X, here.Z)
	local view = Kit.frame({
		Size = UDim2.new(1, -4, 0, 330),
		BackgroundColor3 = Color3.fromRGB(30, 34, 36),
		ClipsDescendants = true,
		LayoutOrder = 1,
		Parent = page,
	}, { Kit.corner(12) })
	local layer = Kit.clear({ Size = UDim2.fromScale(1, 1), Parent = view })
	local function draw()
		layer:ClearAllChildren()
		local width, height = math.max(view.AbsoluteSize.X, 300), 330
		local function project(p: Vector3): Vector2
			return Vector2.new((p.X - center.X) * zoom + width / 2, (p.Z - center.Y) * zoom + height / 2)
		end
		local minimum = if zoom < 0.035 then 4 elseif zoom < 0.07 then 3 else 0
		local drawn = 0
		for _, road in MapData.Roads do
			local class = MapData.RoadClasses[road.class]
			if class.rank >= minimum and not road.bus then
				for index = 2, #road.points do
					local a, b = project(road.points[index - 1]), project(road.points[index])
					local inside = math.max(a.X, b.X) > 0
						and math.min(a.X, b.X) < width
						and math.max(a.Y, b.Y) > 0
						and math.min(a.Y, b.Y) < height
					if inside and drawn < LIMIT and (b - a).Magnitude > 1.5 then
						drawn += 1
						local middle, delta = (a + b) / 2, b - a
						Kit.frame({
							AnchorPoint = Vector2.new(0.5, 0.5),
							Position = UDim2.fromOffset(middle.X, middle.Y),
							Size = UDim2.fromOffset(delta.Magnitude + 1, math.clamp(road.width * zoom, 1, 9)),
							Rotation = math.deg(math.atan2(delta.Y, delta.X)),
							BackgroundColor3 = if road.fictional
								then Color3.fromRGB(150, 140, 96)
								elseif class.rank >= 5 then Color3.fromRGB(230, 184, 96)
								elseif class.rank >= 3 then Color3.fromRGB(200, 204, 208)
								else Color3.fromRGB(96, 102, 108),
							Parent = layer,
						})
					end
				end
			end
		end
		for _, place in MapData.Places do
			local at = project(Spots.Get(place.spot).Position)
			if at.X > 0 and at.X < width and at.Y > 0 and at.Y < height then
				Kit.new("TextLabel", {
					AnchorPoint = Vector2.new(0.5, 0.5),
					Position = UDim2.fromOffset(at.X, at.Y),
					Size = UDim2.fromOffset(24, 24),
					Text = place.icon,
					TextSize = 15,
					BackgroundColor3 = Theme.Background,
					TextColor3 = Theme.Sand,
					ZIndex = 3,
					Parent = layer,
				}, { Kit.corner(12) })
			end
		end
		local target = ctx.UI:Target()
		if target then
			local at = project(target)
			Kit.frame({
				AnchorPoint = Vector2.new(0.5, 0.5),
				Position = UDim2.fromOffset(math.clamp(at.X, 8, width - 8), math.clamp(at.Y, 8, height - 8)),
				Size = UDim2.fromOffset(13, 13),
				Rotation = 45,
				BackgroundColor3 = Theme.Green,
				ZIndex = 4,
				Parent = layer,
			})
		end
		local me = project(here)
		Kit.new("TextLabel", {
			AnchorPoint = Vector2.new(0.5, 0.5),
			Position = UDim2.fromOffset(me.X, me.Y),
			Size = UDim2.fromOffset(26, 26),
			Text = "▲",
			TextSize = 22,
			TextColor3 = Theme.Blue,
			BackgroundTransparency = 1,
			Rotation = -math.deg(ctx.Camera.Yaw),
			ZIndex = 5,
			Parent = layer,
		})
	end
	local controls = Kit.clear(
		{ Size = UDim2.new(1, -4, 0, 38), LayoutOrder = 2, Parent = page },
		{ Kit.list(5, true) }
	)
	local function pan(dx: number, dy: number)
		center += Vector2.new(dx, dy) * 90 / zoom
		draw()
	end
	local function scaleBy(factor: number)
		zoom = math.clamp(zoom * factor, 0.018, 0.22)
		draw()
	end
	for order, item in
		{
			{
				"+",
				function()
					scaleBy(1.6)
				end,
			},
			{
				"−",
				function()
					scaleBy(1 / 1.6)
				end,
			},
			{
				"◀",
				function()
					pan(-1, 0)
				end,
			},
			{
				"▲",
				function()
					pan(0, -1)
				end,
			},
			{
				"▼",
				function()
					pan(0, 1)
				end,
			},
			{
				"▶",
				function()
					pan(1, 0)
				end,
			},
			{
				"موقعي",
				function()
					center = Vector2.new(here.X, here.Z)
					draw()
				end,
			},
		} :: { any }
	do
		Kit.button(
			item[1],
			{ Size = UDim2.new(1 / 7, -5, 1, 0), LayoutOrder = order, TextSize = 14, Parent = controls },
			item[2]
		)
	end
	draw()
	Kit.text(MapData.Credit, 11, { TextColor3 = Theme.Muted, LayoutOrder = 3, Parent = page })
	Rows.heading(page, 4, "حدد وجهتك")
	for order, place in MapData.Places do
		local position = Spots.Get(place.spot).Position
		Kit.button(
			`{place.icon} {place.name} · {Format.arabicDigits(
				string.format("%.1f كم", (position - here).Magnitude * MapData.MetersPerStud / 1000)
			)}`,
			{
				LayoutOrder = 4 + order,
				TextXAlignment = Enum.TextXAlignment.Center,
				TextSize = 15,
				Parent = page,
			},
			function()
				ctx.UI:SetWaypoint(position)
				center = Vector2.new(position.X, position.Z)
				draw()
				ctx.UI:Toast(`الوجهة: {place.name}`, "good")
			end
		)
	end
	if ctx.UI:HasWaypoint() then
		Kit.button(
			"إلغاء الوجهة",
			{ LayoutOrder = 40, BackgroundColor3 = Color3.fromRGB(96, 34, 30), Parent = page },
			function()
				ctx.UI:SetWaypoint(nil)
				draw()
			end
		)
	end
end
