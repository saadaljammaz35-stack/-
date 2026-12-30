--!strict
-- أدوات بناء الواجهة. كل النصوص عربية من اليمين، والأزرار تعمل بالماوس واللمس ويد التحكم.
local GuiService = game:GetService("GuiService")
local Players = game:GetService("Players")
local TweenService = game:GetService("TweenService")
local Theme = require(script.Parent.Theme)

local Kit = {}
Kit.Click = nil :: (() -> ())? -- يربطه AudioController بصوت الضغط

function Kit.new(class: string, props: { [string]: any }?, children: { Instance }?): any
	local object: any = Instance.new(class :: any)
	if object:IsA("GuiObject") then
		object.BorderSizePixel = 0
	end
	if object:IsA("TextLabel") or object:IsA("TextButton") or object:IsA("TextBox") then
		object.FontFace = Theme.Regular
		object.TextColor3 = Theme.Text
		object.TextDirection = Enum.TextDirection.RightToLeft
		object.TextXAlignment = Enum.TextXAlignment.Center
	end
	local parent = nil
	for key, value in props or {} do
		if key == "Parent" then
			parent = value
		else
			object[key] = value
		end
	end
	for _, child in children or {} do
		child.Parent = object
	end
	if parent then
		object.Parent = parent
	end
	return object
end

function Kit.screen(name: string, order: number, ignoreInset: boolean?): ScreenGui
	return Kit.new("ScreenGui", {
		Name = name,
		DisplayOrder = order,
		ResetOnSpawn = false,
		IgnoreGuiInset = ignoreInset == true,
		ZIndexBehavior = Enum.ZIndexBehavior.Sibling,
		Parent = Players.LocalPlayer:WaitForChild("PlayerGui"),
	})
end

function Kit.corner(radius: number): UICorner
	return Kit.new("UICorner", { CornerRadius = UDim.new(0, radius) })
end

function Kit.stroke(color: Color3, thickness: number, transparency: number?): UIStroke
	return Kit.new("UIStroke", {
		Color = color,
		Thickness = thickness,
		Transparency = transparency or 0.3,
		ApplyStrokeMode = Enum.ApplyStrokeMode.Border,
	})
end

function Kit.pad(all: number, vertical: number?): UIPadding
	local v = vertical or all
	return Kit.new("UIPadding", {
		PaddingLeft = UDim.new(0, all),
		PaddingRight = UDim.new(0, all),
		PaddingTop = UDim.new(0, v),
		PaddingBottom = UDim.new(0, v),
	})
end

function Kit.list(gap: number, horizontal: boolean?, align: Enum.HorizontalAlignment?): UIListLayout
	return Kit.new("UIListLayout", {
		Padding = UDim.new(0, gap),
		SortOrder = Enum.SortOrder.LayoutOrder,
		FillDirection = if horizontal then Enum.FillDirection.Horizontal else Enum.FillDirection.Vertical,
		HorizontalAlignment = align or Enum.HorizontalAlignment.Center,
		VerticalAlignment = if horizontal then Enum.VerticalAlignment.Center else Enum.VerticalAlignment.Top,
	})
end

function Kit.frame(props: { [string]: any }, children: { Instance }?): Frame
	local merged = { BackgroundColor3 = Theme.Surface }
	for key, value in props do
		(merged :: any)[key] = value
	end
	return Kit.new("Frame", merged, children)
end

function Kit.clear(props: { [string]: any }, children: { Instance }?): Frame
	local frame = Kit.new("Frame", props, children)
	frame.BackgroundTransparency = 1
	return frame
end

function Kit.text(text: string, size: number, props: { [string]: any }?): TextLabel
	local merged: { [string]: any } = {
		Text = text,
		TextSize = size,
		BackgroundTransparency = 1,
		TextWrapped = true,
		TextXAlignment = Enum.TextXAlignment.Right,
		Size = UDim2.new(1, 0, 0, size + 8),
		AutomaticSize = Enum.AutomaticSize.Y,
	}
	for key, value in props or {} do
		merged[key] = value
	end
	return Kit.new("TextLabel", merged)
end

function Kit.button(text: string, props: { [string]: any }?, callback: (() -> ())?): TextButton
	local merged: { [string]: any } = {
		Text = text,
		TextSize = 17,
		FontFace = Theme.Bold,
		BackgroundColor3 = Theme.Raised,
		Size = UDim2.new(1, 0, 0, 46),
		AutoButtonColor = true,
		Selectable = true,
	}
	for key, value in props or {} do
		merged[key] = value
	end
	local button = Kit.new("TextButton", merged, { Kit.corner(10) })
	button.Activated:Connect(function()
		local click: any = Kit.Click
		if click then
			click()
		end
		local run: any = callback
		if run then
			run()
		end
	end)
	return button
end

function Kit.scroll(props: { [string]: any }, gap: number?): ScrollingFrame
	local merged: { [string]: any } = {
		BackgroundTransparency = 1,
		CanvasSize = UDim2.new(),
		AutomaticCanvasSize = Enum.AutomaticSize.Y,
		ScrollBarThickness = 4,
		ScrollBarImageColor3 = Theme.Line,
		ScrollingDirection = Enum.ScrollingDirection.Y,
	}
	for key, value in props do
		merged[key] = value
	end
	return Kit.new("ScrollingFrame", merged, { Kit.list(gap or 8) })
end

-- شريط قيمة: يعيد دالة تحدّث النسبة.
function Kit.bar(parent: Instance, color: Color3, props: { [string]: any }): (Frame, (number) -> ())
	local back = Kit.frame(props, { Kit.corner(6) })
	back.BackgroundColor3 = Theme.Raised
	local fill = Kit.frame({
		BackgroundColor3 = color,
		Size = UDim2.fromScale(1, 1),
		AnchorPoint = Vector2.new(1, 0),
		Position = UDim2.fromScale(1, 0),
		Parent = back,
	}, { Kit.corner(6) })
	back.Parent = parent
	return back,
		function(value: number)
			Kit.tween(fill, Theme.Smooth, { Size = UDim2.fromScale(math.clamp(value, 0, 1), 1) })
		end
end

function Kit.tween(object: Instance, info: TweenInfo, goal: { [string]: any }): Tween
	local tween = TweenService:Create(object, info, goal)
	tween:Play()
	return tween
end

-- يصغر القوالب على شاشات الجوال ويكبرها على الشاشات الكبيرة.
function Kit.scale(frame: GuiObject, base: Vector2?): UIScale
	local size = base or Vector2.new(1180, 700)
	local scale = Kit.new("UIScale", { Parent = frame })
	local camera = workspace.CurrentCamera
	local function refresh()
		local view = camera.ViewportSize
		scale.Scale = math.clamp(math.min(view.X / size.X, view.Y / size.Y), 0.5, 1.5)
	end
	local connection = camera:GetPropertyChangedSignal("ViewportSize"):Connect(refresh)
	frame.Destroying:Once(function()
		connection:Disconnect()
	end)
	refresh()
	return scale
end

-- ينقل تركيز يد التحكم لأول زر داخل القائمة.
function Kit.focus(container: Instance)
	for _, item in container:GetDescendants() do
		if item:IsA("GuiButton") and item.Selectable and item.Visible then
			GuiService.SelectedObject = item
			return
		end
	end
end

function Kit.unfocus()
	GuiService.SelectedObject = nil
end

return Kit
