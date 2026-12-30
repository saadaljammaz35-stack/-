--!strict
-- أداة البناء المشتركة: كل المولدات تكتب بإحداثيات محلية (الواجهة = -Z، الأرض y = 0).
-- تعمل وقت البناء (Lune) وداخل Studio ووقت التشغيل على العميل بنفس الكود.

export type Factory = { Get: (class: string) -> any }
export type Context = { spots: { [string]: CFrame }, factory: Factory?, count: number }

local Builder = {}
Builder.__index = Builder

function Builder.context(factory: Factory?): Context
	return { spots = {}, factory = factory, count = 0 }
end

function Builder.new(parent: Instance, origin: CFrame, context: Context): any
	return setmetatable({ Parent = parent, Origin = origin, Context = context }, Builder)
end

-- مجموعة فرعية بأصل محلي جديد.
function Builder.Group(self: any, name: string, offset: CFrame?): any
	local model = Instance.new("Model")
	model.Name = name
	model.Parent = self.Parent
	return Builder.new(model, self.Origin * (offset or CFrame.identity), self.Context)
end

function Builder.At(self: any, offset: CFrame): any
	return Builder.new(self.Parent, self.Origin * offset, self.Context)
end

export type Options = {
	collide: boolean?,
	shadow: boolean?,
	transparency: number?,
	reflectance: number?,
	tags: { string }?,
	attributes: { [string]: any }?,
	shape: Enum.PartType?,
	query: boolean?,
}

function Builder._make(
	self: any,
	class: string,
	name: string,
	size: Vector3,
	cframe: CFrame,
	color: Color3,
	material: Enum.Material?,
	options: Options?
): any
	local factory: Factory? = self.Context.factory
	local part: any = if factory then factory.Get(class) else Instance.new(class :: any)
	self.Context.count += 1
	part.Name = name
	part.Anchored = true
	part.CanTouch = false
	part.TopSurface = Enum.SurfaceType.Smooth
	part.BottomSurface = Enum.SurfaceType.Smooth
	part.Size = size
	part.CFrame = self.Origin * cframe
	part.Color = color
	part.Material = material or Enum.Material.SmoothPlastic
	local o: Options = options or {}
	if o.shape then
		part.Shape = o.shape
	end
	part.CanCollide = o.collide ~= false
	part.CanQuery = o.query ~= false
	part.CastShadow = o.shadow ~= false
	part.Transparency = o.transparency or 0
	part.Reflectance = o.reflectance or 0
	for key, value in o.attributes or {} do
		part:SetAttribute(key, value)
	end
	for _, tag in o.tags or {} do
		part:AddTag(tag)
	end
	part.Parent = self.Parent
	return part
end

function Builder.Part(
	self: any,
	name: string,
	size: Vector3,
	position: Vector3 | CFrame,
	color: Color3,
	material: Enum.Material?,
	options: Options?
): any
	local cframe = if typeof(position) == "CFrame" then position else CFrame.new(position :: Vector3)
	return self:_make("Part", name, size, cframe, color, material, options)
end

function Builder.Wedge(
	self: any,
	name: string,
	size: Vector3,
	cframe: CFrame,
	color: Color3,
	material: Enum.Material?,
	options: Options?
): any
	return self:_make("WedgePart", name, size, cframe, color, material, options)
end

-- أسطوانة قائمة: diameter وheight.
function Builder.Cylinder(
	self: any,
	name: string,
	diameter: number,
	height: number,
	position: Vector3 | CFrame,
	color: Color3,
	material: Enum.Material?,
	options: Options?
): any
	local cframe = if typeof(position) == "CFrame" then position else CFrame.new(position :: Vector3)
	local o: any = if options then table.clone(options :: any) else {}
	o.shape = Enum.PartType.Cylinder
	return self:_make(
		"Part",
		name,
		Vector3.new(height, diameter, diameter),
		cframe * CFrame.Angles(0, 0, math.rad(90)),
		color,
		material,
		o
	)
end

function Builder.Ball(
	self: any,
	name: string,
	diameter: number,
	position: Vector3,
	color: Color3,
	material: Enum.Material?,
	options: Options?
): any
	local o: any = if options then table.clone(options :: any) else {}
	o.shape = Enum.PartType.Ball
	return self:_make("Part", name, Vector3.one * diameter, CFrame.new(position), color, material, o)
end

-- مثلث أفقي من وتدين. يُستخدم حول فتحات الأنفاق.
function Builder.Triangle(
	self: any,
	a: Vector3,
	b: Vector3,
	c: Vector3,
	thickness: number,
	color: Color3,
	material: Enum.Material
)
	local ab, ac, bc = b - a, c - a, c - b
	local abd, acd, bcd = ab:Dot(ab), ac:Dot(ac), bc:Dot(bc)
	if abd > acd and abd > bcd then
		c, a = a, c
	elseif acd > bcd and acd > abd then
		a, b = b, a
	end
	ab, ac, bc = b - a, c - a, c - b
	local right = ac:Cross(ab).Unit
	local up = bc:Cross(right).Unit
	local back = bc.Unit
	local height = math.abs(ab:Dot(up))
	local down = Vector3.new(0, -thickness / 2, 0)
	if height < 0.05 then
		return
	end
	local s1, s2 = math.abs(ab:Dot(back)), math.abs(ac:Dot(back))
	if s1 > 0.05 then
		self:Wedge(
			"GroundTri",
			Vector3.new(thickness, height, s1),
			CFrame.fromMatrix((a + b) / 2 + down, right, up, back),
			color,
			material
		)
	end
	if s2 > 0.05 then
		self:Wedge(
			"GroundTri",
			Vector3.new(thickness, height, s2),
			CFrame.fromMatrix((a + c) / 2 + down, -right, up, -back),
			color,
			material
		)
	end
end

export type Opening = { at: number, width: number, bottom: number, top: number }

-- جدار بفتحات أبواب ونوافذ. axis = "x" يعني أن الجدار يمتد على X عند z ثابت.
function Builder.Wall(
	self: any,
	name: string,
	axis: "x" | "z",
	fixed: number,
	from: number,
	to: number,
	y: number,
	height: number,
	thickness: number,
	color: Color3,
	material: Enum.Material?,
	openings: { Opening }?
)
	local function piece(a: number, b: number, bottom: number, top: number)
		if b - a < 0.05 or top - bottom < 0.05 then
			return
		end
		local middle = (a + b) / 2
		local size = if axis == "x"
			then Vector3.new(b - a, top - bottom, thickness)
			else Vector3.new(thickness, top - bottom, b - a)
		local position = if axis == "x"
			then Vector3.new(middle, y + (bottom + top) / 2, fixed)
			else Vector3.new(fixed, y + (bottom + top) / 2, middle)
		self:Part(name, size, position, color, material)
	end
	local list: { Opening } = if openings then table.clone(openings) else {}
	table.sort(list, function(p: any, q: any)
		return p.at < q.at
	end)
	local cursor = from
	for _, opening in list do
		local left, right = opening.at - opening.width / 2, opening.at + opening.width / 2
		piece(cursor, left, 0, height)
		piece(left, right, 0, opening.bottom)
		piece(left, right, opening.top, height)
		cursor = right
	end
	piece(cursor, to, 0, height)
end

function Builder.Spot(self: any, id: string, offset: CFrame)
	self.Context.spots[id] = self.Origin * offset
end

function Builder.Light(
	_self: any,
	part: any,
	class: "PointLight" | "SpotLight" | "SurfaceLight",
	range: number,
	brightness: number,
	color: Color3,
	enabled: boolean?,
	angle: number?,
	face: Enum.NormalId?
): any
	local light: any = Instance.new(class :: any)
	light.Range = range
	light.Brightness = brightness
	light.Color = color
	light.Enabled = enabled ~= false
	light.Shadows = false
	if class ~= "PointLight" then
		light.Angle = angle or 90
		light.Face = face or Enum.NormalId.Bottom
	end
	light.Parent = part
	return light
end

-- لوحة نصية عربية على وجه قطعة.
function Builder.Sign(
	_self: any,
	part: any,
	text: string,
	face: Enum.NormalId,
	textColor: Color3,
	glow: boolean?
): any
	local surface = Instance.new("SurfaceGui")
	surface.Name = "Sign"
	surface.Face = face
	surface.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud
	surface.PixelsPerStud = 36
	surface.LightInfluence = if glow then 0 else 1
	surface.MaxDistance = 260
	local label = Instance.new("TextLabel")
	label.Name = "Text"
	label.Size = UDim2.fromScale(1, 1)
	label.BackgroundTransparency = 1
	label.Text = text
	label.TextColor3 = textColor
	label.TextScaled = true
	label.TextDirection = Enum.TextDirection.RightToLeft
	label.FontFace = Font.new("rbxasset://fonts/families/GothamSSm.json", Enum.FontWeight.Bold)
	label.Parent = surface
	surface.Parent = part
	return label
end

-- عنصر تفاعلي موحد: Tag + Attributes يقرأها العميل للعرض والخادم للتنفيذ.
function Builder.Interact(
	_self: any,
	instance: any,
	action: string,
	prompt: string,
	attributes: { [string]: any }?
)
	instance:SetAttribute("Action", action)
	instance:SetAttribute("Prompt", prompt)
	for key, value in attributes or {} do
		instance:SetAttribute(key, value)
	end
	instance:AddTag("Interactable")
end

-- باب بمفصلة: النموذج يدور حول Pivot. width على X، والمفصلة عند الطرف الأيسر.
function Builder.Door(
	self: any,
	name: string,
	hinge: CFrame,
	size: Vector3,
	color: Color3,
	material: Enum.Material,
	options: {
		prompt: string?,
		angle: number?,
		attributes: { [string]: any }?,
		glass: boolean?,
		id: string?,
	}?
): any
	local o = options or {} :: any
	local group = self:Group(name, hinge)
	local w, h, t = size.X, size.Y, size.Z
	local panel = group:Part("Panel", Vector3.new(w, h, t), Vector3.new(w / 2, h / 2, 0), color, material)
	local dark = color:Lerp(Color3.new(0, 0, 0), 0.25)
	for _, side in { -1, 1 } do
		if o.glass then
			group:Part(
				"Glass",
				Vector3.new(w * 0.6, h * 0.62, 0.05),
				Vector3.new(w / 2, h * 0.58, side * (t / 2 + 0.01)),
				Color3.fromRGB(150, 180, 190),
				Enum.Material.Glass,
				{ collide = false, transparency = 0.35, shadow = false }
			)
		else
			for _, y in { 0.28, 0.72 } do
				group:Part(
					"Inset",
					Vector3.new(w * 0.68, h * 0.34, 0.06),
					Vector3.new(w / 2, h * y, side * (t / 2 + 0.02)),
					dark,
					material,
					{ collide = false, shadow = false }
				)
			end
		end
		group:Part(
			"Handle",
			Vector3.new(0.5, 0.12, 0.16),
			Vector3.new(w - 0.55, h * 0.46, side * (t / 2 + 0.12)),
			Color3.fromRGB(190, 160, 96),
			Enum.Material.Metal,
			{ collide = false, shadow = false }
		)
	end
	local model = group.Parent
	model.PrimaryPart = panel
	model.WorldPivot = group.Origin
	-- Explicit pivot on the panel, so PivotTo turns the whole leaf about its hinge.
	panel.PivotOffset = panel.CFrame:ToObjectSpace(group.Origin)
	model:SetAttribute("Mover", "Hinge")
	model:SetAttribute("Angle", o.angle or 96)
	model:SetAttribute("Duration", 0.7)
	model:SetAttribute("State", "Closed")
	model:SetAttribute("Sound", "door")
	model:AddTag("Mover")
	self:Interact(model, "OpenDoor", o.prompt or "افتح الباب", o.attributes)
	if o.id then
		model:SetAttribute("InteractId", o.id)
	end
	return model
end

-- عنصر ينزلق (كراج، درج، ستارة، حاجز).
function Builder.Slider(
	self: any,
	model: any,
	offset: Vector3,
	duration: number,
	action: string,
	prompt: string,
	attributes: { [string]: any }?
)
	model:SetAttribute("Mover", "Slide")
	model:SetAttribute("Offset", offset)
	model:SetAttribute("Duration", duration)
	model:SetAttribute("State", "Closed")
	model:AddTag("Mover")
	self:Interact(model, action, prompt, attributes)
end

return Builder
