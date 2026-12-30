--!strict
-- واجهة مهمة الدرع الخيالية: مطابقة رموز، تسلسل، توزيع الفريق، والتوقيت.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Kit)
local Theme = require(script.Parent.Theme)

local DefenseView = {}
DefenseView.__index = DefenseView

local GLYPHS = { "🌴", "🦅", "☾", "★", "⚔", "☕", "☀", "≈" }
local PADS = {
	Color3.fromRGB(214, 78, 66),
	Color3.fromRGB(70, 140, 220),
	Color3.fromRGB(230, 180, 60),
	Color3.fromRGB(70, 180, 116),
}
local TITLES = {
	match = "طابق الشفرة",
	sequence = "كرر التسلسل",
	team = "وزّع الفريق على القطاعات",
	timing = "ثبّت التردد داخل المنطقة الخضراء",
}

function DefenseView.new(answer: (number, any) -> ())
	local self = setmetatable({ answer = answer, symbols = {}, connections = {} }, DefenseView)
	local screen = Kit.screen("Defense", 30, true)
	self.screen = screen
	Kit.frame({
		Size = UDim2.fromScale(1, 1),
		BackgroundColor3 = Color3.fromRGB(6, 14, 18),
		BackgroundTransparency = 0.38,
		Parent = screen,
	})
	local panel = Kit.frame({
		AnchorPoint = Vector2.new(0.5, 0.5),
		Position = UDim2.fromScale(0.5, 0.52),
		Size = UDim2.fromOffset(820, 520),
		BackgroundColor3 = Theme.Background,
		BackgroundTransparency = 0.12,
		Parent = screen,
	}, { Kit.corner(18), Kit.stroke(Color3.fromRGB(90, 210, 214), 1.5, 0.35) })
	Kit.scale(panel, Vector2.new(940, 620))
	self.panel = panel
	self.title = Kit.text("شبكة الدرع", 24, {
		FontFace = Theme.Heavy,
		Position = UDim2.fromOffset(280, 16),
		Size = UDim2.fromOffset(516, 34),
		Parent = panel,
	})
	self.counter = Kit.text("", 16, {
		TextColor3 = Theme.Muted,
		TextXAlignment = Enum.TextXAlignment.Left,
		Position = UDim2.fromOffset(24, 20),
		Size = UDim2.fromOffset(240, 26),
		Parent = panel,
	})
	Kit.text("سلامة الشبكة", 13, {
		TextColor3 = Theme.Muted,
		Position = UDim2.fromOffset(676, 58),
		Size = UDim2.fromOffset(120, 20),
		Parent = panel,
	})
	local _, integrity = Kit.bar(
		panel,
		Color3.fromRGB(90, 210, 214),
		{ Position = UDim2.fromOffset(24, 64), Size = UDim2.fromOffset(640, 10) }
	)
	self.integrity = integrity
	self.timerBack = Kit.frame({
		Position = UDim2.fromOffset(24, 84),
		Size = UDim2.fromOffset(772, 5),
		BackgroundColor3 = Theme.Raised,
		Parent = panel,
	}, { Kit.corner(3) })
	self.timer = Kit.frame(
		{ Size = UDim2.fromScale(1, 1), BackgroundColor3 = Theme.Amber, Parent = self.timerBack },
		{ Kit.corner(3) }
	)
	self.area =
		Kit.clear({ Position = UDim2.fromOffset(24, 104), Size = UDim2.fromOffset(772, 392), Parent = panel })
	self.flash = Kit.text("", 40, {
		Position = UDim2.fromOffset(0, 220),
		Size = UDim2.fromOffset(820, 60),
		TextXAlignment = Enum.TextXAlignment.Center,
		FontFace = Theme.Heavy,
		TextTransparency = 1,
		ZIndex = 10,
		Parent = panel,
	})
	return self
end

function DefenseView._clear(self: any)
	for _, connection in self.connections do
		connection:Disconnect()
	end
	self.connections = {}
	self.area:ClearAllChildren()
end

function DefenseView.Start(self: any, data: any)
	self.symbols = data.symbols
	self.integrity(data.integrity / 100)
	self.counter.Text = Format.arabicDigits(`{data.total} جولات`)
	self:_clear()
	Kit.text("استعد. الشبكة تحتاج تركيزك.", 24, {
		TextXAlignment = Enum.TextXAlignment.Center,
		Position = UDim2.fromOffset(0, 160),
		Parent = self.area,
	})
end

function DefenseView._symbol(self: any, parent: Instance, index: number, size: number, order: number): Frame
	local cell = Kit.frame({
		Size = UDim2.fromOffset(size, size),
		BackgroundColor3 = Theme.Raised,
		LayoutOrder = -order,
		Parent = parent,
	}, { Kit.corner(10) })
	Kit.text(GLYPHS[index], size * 0.44, {
		Size = UDim2.new(1, 0, 0.6, 0),
		Position = UDim2.fromScale(0, 0.06),
		TextXAlignment = Enum.TextXAlignment.Center,
		AutomaticSize = Enum.AutomaticSize.None,
		Parent = cell,
	})
	Kit.text(self.symbols[index], math.max(10, size * 0.19), {
		Size = UDim2.new(1, 0, 0.3, 0),
		Position = UDim2.fromScale(0, 0.68),
		TextXAlignment = Enum.TextXAlignment.Center,
		AutomaticSize = Enum.AutomaticSize.None,
		TextColor3 = Theme.Muted,
		Parent = cell,
	})
	return cell
end

function DefenseView.Round(self: any, data: any)
	self:_clear()
	self.sent = false
	self.index = data.index
	self.title.Text = (TITLES :: any)[data.type]
	self.counter.Text = Format.arabicDigits(`الجولة {data.index} من {data.total}`)
	self.integrity(data.integrity / 100)
	self.timer.Size = UDim2.fromScale(1, 1)
	local started = os.clock()
	table.insert(
		self.connections,
		RunService.RenderStepped:Connect(function()
			local left = math.clamp(1 - (os.clock() - started) / data.seconds, 0, 1)
			self.timer.Size = UDim2.fromScale(left, 1)
			self.timer.BackgroundColor3 = if left < 0.3 then Theme.Red else Theme.Amber
		end)
	)
	if data.type == "match" then
		self:_match(data.data)
	elseif data.type == "sequence" then
		self:_sequence(data.data)
	elseif data.type == "team" then
		self:_team(data.data)
	else
		self:_timing(data.data)
	end
	Kit.focus(self.area)
end

function DefenseView._send(self: any, value: any)
	if not self.sent then
		self.sent = true
		self.answer(self.index, value)
	end
end

function DefenseView._match(self: any, data: any)
	local code = Kit.clear({ Size = UDim2.new(1, 0, 0, 96), Parent = self.area }, { Kit.list(12, true) })
	for order, symbol in data.code do
		self:_symbol(code, symbol, 92, order)
	end
	local grid = Kit.clear(
		{ Position = UDim2.fromOffset(0, 118), Size = UDim2.fromOffset(772, 270), Parent = self.area },
		{
			Kit.new("UIGridLayout", {
				CellSize = UDim2.fromOffset(378, 82),
				CellPadding = UDim2.fromOffset(14, 10),
				SortOrder = Enum.SortOrder.LayoutOrder,
			}),
		}
	)
	for index, option in data.options do
		local button = Kit.button(
			"",
			{ LayoutOrder = index, BackgroundColor3 = Theme.Surface, Parent = grid },
			function()
				self:_send(index)
			end
		)
		Kit.list(8, true).Parent = button
		for order, symbol in option do
			self:_symbol(button, symbol, 62, order)
		end
	end
end

function DefenseView._sequence(self: any, data: any)
	local row = Kit.clear(
		{ Position = UDim2.fromOffset(0, 60), Size = UDim2.new(1, 0, 0, 200), Parent = self.area },
		{ Kit.list(18, true) }
	)
	local status = Kit.text("راقب...", 22, {
		TextXAlignment = Enum.TextXAlignment.Center,
		Position = UDim2.fromOffset(0, 300),
		Parent = self.area,
	})
	local pads: { TextButton } = {}
	local given: { number } = {}
	local ready = false
	local function light(index: number)
		local pad = pads[index]
		pad.BackgroundTransparency = 0
		Kit.tween(pad, TweenInfo.new(0.34), { BackgroundTransparency = 0.7 })
	end
	for index = 1, data.pads do
		pads[index] = Kit.button(Format.arabicDigits(tostring(index)), {
			Size = UDim2.fromOffset(170, 170),
			BackgroundColor3 = PADS[index],
			BackgroundTransparency = 0.7,
			TextSize = 40,
			LayoutOrder = -index,
			Parent = row,
		}, function()
			if ready and not self.sent then
				light(index)
				table.insert(given, index)
				status.Text = Format.arabicDigits(`{#given} من {#data.order}`)
				if #given == #data.order then
					self:_send(given)
				end
			end
		end)
	end
	local round = self.index
	task.spawn(function()
		task.wait(0.4)
		for _, index in data.order do
			if self.index ~= round or not pads[index].Parent then
				return
			end
			light(index)
			task.wait(0.52)
		end
		ready = true
		status.Text = "دورك: كرر الترتيب"
	end)
end

function DefenseView._team(self: any, data: any)
	Kit.text(
		"القطاعات تطلب",
		16,
		{ TextColor3 = Theme.Muted, TextXAlignment = Enum.TextXAlignment.Center, Parent = self.area }
	)
	local sectors = Kit.clear(
		{ Position = UDim2.fromOffset(0, 30), Size = UDim2.new(1, 0, 0, 120), Parent = self.area },
		{ Kit.list(26, true) }
	)
	Kit.text("اضغط العضو المناسب لكل قطاع بالترتيب من اليمين", 16, {
		TextColor3 = Theme.Muted,
		TextXAlignment = Enum.TextXAlignment.Center,
		Position = UDim2.fromOffset(0, 168),
		Parent = self.area,
	})
	local team = Kit.clear(
		{ Position = UDim2.fromOffset(0, 206), Size = UDim2.new(1, 0, 0, 170), Parent = self.area },
		{ Kit.list(26, true) }
	)
	local cells: { Frame } = {}
	for index, need in data.needs do
		cells[index] = self:_symbol(sectors, need, 116, index)
	end
	local given: { number } = {}
	local function mark()
		for index, cell in cells do
			local stroke = cell:FindFirstChildOfClass("UIStroke")
				or Kit.new("UIStroke", { Thickness = 3, Parent = cell })
			stroke.Color = if index <= #given
				then Theme.Green
				elseif index == #given + 1 then Theme.Sand
				else Theme.Line
		end
	end
	mark()
	local names = { "تركي", "سعود", "بندر" }
	for index, skill in data.skills do
		local button: TextButton
		button = Kit.button("", {
			Size = UDim2.fromOffset(190, 160),
			LayoutOrder = -index,
			BackgroundColor3 = Theme.Surface,
			Parent = team,
		}, function()
			if #given < #data.needs and not table.find(given, index) then
				table.insert(given, index)
				button.BackgroundColor3 = Theme.Green
				mark()
				if #given == #data.needs then
					self:_send(given)
				end
			end
		end)
		local holder = Kit.clear({
			Size = UDim2.fromOffset(100, 100),
			Position = UDim2.fromOffset(45, 10),
			Parent = button,
		})
		self:_symbol(holder, skill, 100, 1)
		Kit.text(names[index], 18, {
			Position = UDim2.fromOffset(0, 122),
			TextXAlignment = Enum.TextXAlignment.Center,
			FontFace = Theme.Bold,
			Parent = button,
		})
	end
end

function DefenseView._timing(self: any, data: any)
	local track = Kit.frame({
		Position = UDim2.fromOffset(36, 110),
		Size = UDim2.fromOffset(700, 60),
		BackgroundColor3 = Theme.Raised,
		Parent = self.area,
	}, { Kit.corner(12) })
	Kit.frame({
		Position = UDim2.fromScale(data.center - data.width / 2, 0),
		Size = UDim2.fromScale(data.width, 1),
		BackgroundColor3 = Theme.Green,
		BackgroundTransparency = 0.25,
		Parent = track,
	}, { Kit.corner(6) })
	local marker = Kit.frame({
		AnchorPoint = Vector2.new(0.5, 0.5),
		Position = UDim2.fromScale(0, 0.5),
		Size = UDim2.new(0, 6, 1, 18),
		BackgroundColor3 = Theme.Text,
		Parent = track,
	}, { Kit.corner(3) })
	local started, position = os.clock(), 0
	table.insert(
		self.connections,
		RunService.RenderStepped:Connect(function()
			if not self.sent then
				local phase = ((os.clock() - started) / data.period) % 2
				position = if phase > 1 then 2 - phase else phase
				marker.Position = UDim2.fromScale(position, 0.5)
			end
		end)
	)
	Kit.button("ثبّت", {
		AnchorPoint = Vector2.new(0.5, 0),
		Position = UDim2.new(0.5, 0, 0, 230),
		Size = UDim2.fromOffset(280, 86),
		TextSize = 28,
		BackgroundColor3 = Color3.fromRGB(30, 120, 124),
		Parent = self.area,
	}, function()
		self:_send(position)
	end)
end

function DefenseView.Result(self: any, data: any)
	self.integrity(data.integrity / 100)
	self.flash.Text = if data.ok then "صح" elseif data.timeout then "خلص الوقت" else "خطأ"
	self.flash.TextColor3 = if data.ok then Theme.Green else Theme.Red
	self.flash.TextTransparency = 0
	Kit.tween(
		self.flash,
		TweenInfo.new(0.8, Enum.EasingStyle.Quad, Enum.EasingDirection.In),
		{ TextTransparency = 1 }
	)
	self.area:ClearAllChildren()
end

function DefenseView.Finish(self: any, data: any)
	self:_clear()
	self.timer.Size = UDim2.fromScale(0, 1)
	self.title.Text = if data.success then "الشبكة صمدت" else "الشبكة تضررت"
	self.title.TextColor3 = if data.success then Theme.Green else Theme.Red
	Kit.text(if data.success then "تم التصدي" else "بعض القطاعات انقطعت", 40, {
		FontFace = Theme.Heavy,
		TextXAlignment = Enum.TextXAlignment.Center,
		Position = UDim2.fromOffset(0, 90),
		Parent = self.area,
	})
	Kit.text(`التقييم: {data.grade}`, 28, {
		TextColor3 = Theme.Sand,
		TextXAlignment = Enum.TextXAlignment.Center,
		Position = UDim2.fromOffset(0, 160),
		Parent = self.area,
	})
	Kit.text(
		Format.arabicDigits(
			`{data.correct} إجابات صحيحة من {data.total} · سلامة الشبكة {math.floor(
				data.integrity
			)}٪`
		),
		18,
		{
			TextColor3 = Theme.Muted,
			TextXAlignment = Enum.TextXAlignment.Center,
			Position = UDim2.fromOffset(0, 220),
			Parent = self.area,
		}
	)
end

function DefenseView.Destroy(self: any)
	self:_clear()
	self.screen:Destroy()
end

return DefenseView
