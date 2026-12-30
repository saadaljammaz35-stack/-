-- يصدّر شجرة الواجهة الظاهرة إلى JSON ليرسمها tests/ui/render.cjs كصورة.
local serde = require("@lune/serde")
return function(R)
	local function color(c)
		return { math.round(c.R * 255), math.round(c.G * 255), math.round(c.B * 255) }
	end
	local function name(item)
		return string.match(tostring(item), "([%w_]+)$")
	end
	local function dim(u)
		return { u.X.Scale, u.X.Offset, u.Y.Scale, u.Y.Offset }
	end
	local function visit(instance)
		local class = instance.ClassName
		local node = { class = class, name = instance.Name, children = {} }
		if instance:IsA("GuiObject") then
			if not instance.Visible then
				return nil
			end
			node.size, node.pos = dim(instance.Size), dim(instance.Position)
			node.anchor = { instance.AnchorPoint.X, instance.AnchorPoint.Y }
			node.bg, node.bgt = color(instance.BackgroundColor3), instance.BackgroundTransparency
			node.z, node.order = instance.ZIndex, instance.LayoutOrder
			node.auto, node.rotation = name(instance.AutomaticSize), instance.Rotation
			node.clip = instance.ClipsDescendants
			if instance:IsA("TextLabel") or instance:IsA("TextButton") or instance:IsA("TextBox") then
				node.text, node.textSize = instance.Text, instance.TextSize
				node.color, node.textt = color(instance.TextColor3), instance.TextTransparency
				node.xa, node.ya = name(instance.TextXAlignment), name(instance.TextYAlignment)
				node.wrap, node.scaled, node.rich =
					instance.TextWrapped, instance.TextScaled, instance.RichText
				node.weight = name(instance.FontFace.Weight)
			elseif instance:IsA("ScrollingFrame") then
				node.canvas, node.autoCanvas = dim(instance.CanvasSize), name(instance.AutomaticCanvasSize)
				node.scroll = { instance.CanvasPosition.X, instance.CanvasPosition.Y }
			end
		elseif class == "UIListLayout" then
			node.gap, node.gapScale = instance.Padding.Offset, instance.Padding.Scale
			node.horizontal = name(instance.FillDirection) == "Horizontal"
			node.ha, node.va = name(instance.HorizontalAlignment), name(instance.VerticalAlignment)
			node.wraps = instance.Wraps
		elseif class == "UIGridLayout" then
			node.cell, node.cellGap = dim(instance.CellSize), dim(instance.CellPadding)
			node.ha, node.va, node.corner =
				name(instance.HorizontalAlignment),
				name(instance.VerticalAlignment),
				name(instance.StartCorner)
			node.max = instance.FillDirectionMaxCells
		elseif class == "UIPadding" then
			node.pad = {
				instance.PaddingLeft.Offset,
				instance.PaddingTop.Offset,
				instance.PaddingRight.Offset,
				instance.PaddingBottom.Offset,
			}
			node.padScale = {
				instance.PaddingLeft.Scale,
				instance.PaddingTop.Scale,
				instance.PaddingRight.Scale,
				instance.PaddingBottom.Scale,
			}
		elseif class == "UICorner" then
			node.radius, node.radiusScale = instance.CornerRadius.Offset, instance.CornerRadius.Scale
		elseif class == "UIStroke" then
			node.color, node.thickness, node.transparency =
				color(instance.Color), instance.Thickness, instance.Transparency
			node.border = name(instance.ApplyStrokeMode) == "Border"
		elseif class == "UIScale" then
			node.scale = instance.Scale
		elseif class == "UISizeConstraint" then
			node.max = { instance.MaxSize.X, instance.MaxSize.Y }
			node.min = { instance.MinSize.X, instance.MinSize.Y }
			for _, list in { node.max, node.min } do
				for index, value in list do
					list[index] = math.clamp(value, 0, 1e6)
				end
			end
		elseif class == "UIGradient" then
			node.stops, node.fades, node.rotation = {}, {}, instance.Rotation
			for _, key in instance.Color.Keypoints do
				table.insert(node.stops, { key.Time, color(key.Value) })
			end
			for _, key in instance.Transparency.Keypoints do
				table.insert(node.fades, { key.Time, key.Value })
			end
		elseif class == "ScreenGui" then
			if not instance.Enabled then
				return nil
			end
			node.order, node.inset = instance.DisplayOrder, instance.IgnoreGuiInset
		else
			return nil
		end
		for _, child in instance:GetChildren() do
			local item = visit(child)
			if item then
				table.insert(node.children, item)
			end
		end
		return node
	end
	return function()
		local screens = {}
		for _, gui in R.player:FindFirstChildOfClass("PlayerGui"):GetChildren() do
			local node = visit(gui)
			if node then
				table.insert(screens, node)
			end
		end
		local view = R.workspace.CurrentCamera.ViewportSize
		return serde.encode("json", { width = view.X, height = view.Y, screens = screens })
	end
end
