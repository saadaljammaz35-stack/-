--!strict
-- صفوف وبطاقات مشتركة بين تطبيقات الجوال والألواح.
local UserInputService = game:GetService("UserInputService")
local Kit = require(script.Parent.Kit)
local Theme = require(script.Parent.Theme)

local Rows = {}

function Rows.card(parent: Instance, order: number, color: Color3?): Frame
	return Kit.frame({
		Size = UDim2.new(1, -4, 0, 0),
		AutomaticSize = Enum.AutomaticSize.Y,
		BackgroundColor3 = color or Theme.Surface,
		LayoutOrder = order,
		Parent = parent,
	}, { Kit.corner(12), Kit.pad(14, 11), Kit.list(4, false, Enum.HorizontalAlignment.Right) })
end

-- عنوان يمين وتفصيل تحته، وقيمة اختيارية يسار.
function Rows.item(
	parent: Instance,
	order: number,
	title: string,
	detail: string?,
	value: string?,
	valueColor: Color3?
): Frame
	local card = Rows.card(parent, order)
	local top = Kit.clear({
		Size = UDim2.new(1, 0, 0, 22),
		AutomaticSize = Enum.AutomaticSize.Y,
		LayoutOrder = 1,
		Parent = card,
	})
	Kit.text(title, 16, {
		FontFace = Theme.Bold,
		Size = UDim2.new(if value then 0.62 else 1, 0, 0, 22),
		Position = UDim2.fromScale(if value then 0.38 else 0, 0),
		Parent = top,
	})
	if value then
		Kit.text(value, 16, {
			FontFace = Theme.Bold,
			TextColor3 = valueColor or Theme.Sand,
			TextXAlignment = Enum.TextXAlignment.Left,
			Size = UDim2.new(0.38, 0, 0, 22),
			Parent = top,
		})
	end
	if detail then
		Kit.text(detail, 14, { TextColor3 = Theme.Muted, LayoutOrder = 2, Parent = card })
	end
	return card
end

function Rows.heading(parent: Instance, order: number, text: string)
	Kit.text(
		text,
		14,
		{ TextColor3 = Theme.Sand, LayoutOrder = order, FontFace = Theme.Bold, Parent = parent }
	)
end

function Rows.empty(parent: Instance, text: string, order: number?)
	Kit.text(text, 16, {
		TextColor3 = Theme.Muted,
		TextXAlignment = Enum.TextXAlignment.Center,
		Size = UDim2.new(1, 0, 0, 120),
		LayoutOrder = order or 0,
		Parent = parent,
	})
end

function Rows.toggle(parent: Instance, order: number, title: string, value: boolean, changed: (boolean) -> ())
	local card = Rows.card(parent, order)
	local row = Kit.clear({ Size = UDim2.new(1, 0, 0, 30), Parent = card })
	Kit.text(title, 16, {
		Size = UDim2.new(0.75, 0, 1, 0),
		Position = UDim2.fromScale(0.25, 0),
		AutomaticSize = Enum.AutomaticSize.None,
		Parent = row,
	})
	local state = value
	local button: TextButton
	local knob = Kit.frame({
		Size = UDim2.fromOffset(22, 22),
		Position = UDim2.fromOffset(if state then 27 else 3, 3),
		BackgroundColor3 = Theme.Text,
	}, { Kit.corner(11) })
	button = Kit.button("", {
		Size = UDim2.fromOffset(52, 28),
		BackgroundColor3 = if state then Theme.Green else Theme.Raised,
		Parent = row,
	}, function()
		state = not state
		button.BackgroundColor3 = if state then Theme.Green else Theme.Raised
		Kit.tween(knob, Theme.Fast, { Position = UDim2.fromOffset(if state then 27 else 3, 3) })
		changed(state)
	end)
	knob.Parent = button
end

function Rows.slider(
	parent: Instance,
	order: number,
	title: string,
	low: number,
	high: number,
	value: number,
	changed: (number) -> ()
)
	local card = Rows.card(parent, order)
	Kit.text(title, 15, { LayoutOrder = 1, Parent = card })
	local track = Kit.new("TextButton", {
		Text = "",
		AutoButtonColor = false,
		Size = UDim2.new(1, 0, 0, 22),
		BackgroundColor3 = Theme.Raised,
		LayoutOrder = 2,
		Parent = card,
	}, { Kit.corner(11) })
	local fill = Kit.frame({
		Size = UDim2.fromScale((value - low) / (high - low), 1),
		BackgroundColor3 = Theme.Sand,
		Parent = track,
	}, { Kit.corner(11) })
	local current = value
	local function set(ratio: number)
		current = low + math.clamp(ratio, 0, 1) * (high - low)
		fill.Size = UDim2.fromScale((current - low) / (high - low), 1)
		changed(math.floor(current * 100 + 0.5) / 100)
	end
	local dragging = false
	track.InputBegan:Connect(function(input: InputObject)
		if
			input.UserInputType == Enum.UserInputType.MouseButton1
			or input.UserInputType == Enum.UserInputType.Touch
		then
			dragging = true
			set((input.Position.X - track.AbsolutePosition.X) / track.AbsoluteSize.X)
		elseif input.KeyCode == Enum.KeyCode.DPadLeft then
			set((current - low) / (high - low) - 0.1)
		elseif input.KeyCode == Enum.KeyCode.DPadRight then
			set((current - low) / (high - low) + 0.1)
		end
	end)
	local moved = UserInputService.InputChanged:Connect(function(input)
		if
			dragging
			and (
				input.UserInputType == Enum.UserInputType.MouseMovement
				or input.UserInputType == Enum.UserInputType.Touch
			)
		then
			set((input.Position.X - track.AbsolutePosition.X) / track.AbsoluteSize.X)
		end
	end)
	local ended = UserInputService.InputEnded:Connect(function(input)
		if
			input.UserInputType == Enum.UserInputType.MouseButton1
			or input.UserInputType == Enum.UserInputType.Touch
		then
			dragging = false
		end
	end)
	track.Destroying:Once(function()
		moved:Disconnect()
		ended:Disconnect()
	end)
end

-- اختيار واحد من عدة خيارات.
function Rows.choice(
	parent: Instance,
	order: number,
	title: string,
	options: { { any } },
	value: any,
	changed: (any) -> ()
)
	local card = Rows.card(parent, order)
	Kit.text(title, 15, { LayoutOrder = 1, Parent = card })
	local row = Kit.clear(
		{ Size = UDim2.new(1, 0, 0, 34), LayoutOrder = 2, Parent = card },
		{ Kit.list(5, true) }
	)
	local buttons: { [any]: TextButton } = {}
	for index, option in options do
		buttons[option[1]] = Kit.button(option[2], {
			Size = UDim2.new(1 / #options, -5, 1, 0),
			LayoutOrder = -index,
			TextSize = 13,
			BackgroundColor3 = if option[1] == value then Theme.Sand else Theme.Raised,
			TextColor3 = if option[1] == value then Theme.Background else Theme.Text,
			Parent = row,
		}, function()
			for key, button in buttons do
				button.BackgroundColor3 = if key == option[1] then Theme.Sand else Theme.Raised
				button.TextColor3 = if key == option[1] then Theme.Background else Theme.Text
			end
			changed(option[1])
		end)
	end
end

return Rows
