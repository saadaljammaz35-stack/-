-- شجرة Instances بديلة: خصائص وأنواع حقيقية من قاعدة Roblox (عبر Lune)، مع أحداث وسمات ووسوم.
-- أي خاصية غير موجودة أو نوع خاطئ يعطي خطأ مثل المحرك الحقيقي.
local roblox = require("@lune/roblox")
local db = roblox.getReflectionDatabase()
local CFrame, Vector3, Vector2 = roblox.CFrame, roblox.Vector3, roblox.Vector2

return function(scheduler)
	local M = { count = 0 }
	local Instance = {}
	local classes = {}
	local methods = {} -- class -> name -> fn
	local events = {} -- class -> name -> true
	local getters, setters = {}, {}
	M.methods, M.events, M.getters, M.setters = methods, events, getters, setters
	local dataModel

	local rawtypeof, rawtype = typeof, type
	function M.typeof(value)
		if rawtype(value) == "table" then
			local kind = rawget(value, "__kind")
			if kind then
				return kind
			end
		end
		return rawtypeof(value)
	end
	function M.type(value)
		if rawtype(value) == "table" and rawget(value, "__kind") then
			return "userdata"
		end
		return rawtype(value)
	end

	-------------------------------------------------------------- الإشارات
	local SignalMeta = {}
	SignalMeta.__index = SignalMeta
	local ConnectionMeta = {}
	ConnectionMeta.__index = ConnectionMeta
	function ConnectionMeta:Disconnect()
		self.Connected = false
		self.signal.listeners[self] = nil
	end
	M.signals = setmetatable({}, { __mode = "k" }) -- لقياس تسرب الاتصالات
	function M.signal(name)
		local signal =
			setmetatable({ __kind = "RBXScriptSignal", name = name, listeners = {}, order = 0 }, SignalMeta)
		M.signals[signal] = true
		return signal
	end
	function SignalMeta:Connect(fn)
		assert(rawtype(fn) == "function", `{self.name}:Connect expects a function`)
		self.order += 1
		local connection = setmetatable({
			__kind = "RBXScriptConnection",
			Connected = true,
			signal = self,
			fn = fn,
			side = scheduler.side,
			order = self.order,
		}, ConnectionMeta)
		self.listeners[connection] = true
		return connection
	end
	function SignalMeta:Once(fn)
		local connection
		connection = self:Connect(function(...)
			if connection.Connected then
				connection:Disconnect()
				fn(...)
			end
		end)
		return connection
	end
	function SignalMeta:Wait()
		local thread = coroutine.running()
		self:Once(function(...)
			scheduler:spawn(thread, ...)
		end)
		return coroutine.yield()
	end
	-- side: يرسل لجهة واحدة فقط (مثل InputBegan على العميل).
	function SignalMeta:Fire(...)
		if next(self.listeners) == nil then
			return
		end
		local list = {}
		for connection in self.listeners do
			table.insert(list, connection)
		end
		if #list > 1 then
			table.sort(list, function(a, b)
				return a.order < b.order
			end)
		end
		local previous = scheduler.side
		for _, connection in list do
			scheduler.side = connection.side
			local args = table.pack(...)
			scheduler:defer(function()
				if connection.Connected then
					connection.fn(table.unpack(args, 1, args.n))
				end
			end)
		end
		scheduler.side = previous
	end
	-- أحداث الإطار: تشغيل مباشر بلا نسخ (أداء المحاكي).
	function SignalMeta:FireNow(...)
		for connection in self.listeners do
			local previous = scheduler.side
			scheduler.side = connection.side
			local began = os.clock()
			scheduler:spawn(connection.fn, ...)
			scheduler.cpu[connection.side] += os.clock() - began
			if M.onHandler then
				M.onHandler(connection.fn, began)
			end
			scheduler.side = previous
		end
	end

	-------------------------------------------------------------- معلومات الأصناف
	local function classInfo(name)
		local info = classes[name]
		if info then
			return info
		end
		local class = db:GetClass(name)
		assert(class, `unknown class {name}`)
		info = {
			name = name,
			chain = {},
			isA = {},
			props = {},
			defaults = class.DefaultProperties,
			methods = {},
			events = {},
			getters = {},
			setters = {},
		}
		local current = class
		while current do
			table.insert(info.chain, current.Name)
			info.isA[current.Name] = true
			for key, property in current.Properties do
				if not info.props[key] then
					info.props[key] = property
				end
			end
			for key, fn in methods[current.Name] or {} do
				info.methods[key] = info.methods[key] or fn
			end
			for key in events[current.Name] or {} do
				info.events[key] = true
			end
			for key, fn in getters[current.Name] or {} do
				info.getters[key] = info.getters[key] or fn
			end
			for key, fn in setters[current.Name] or {} do
				info.setters[key] = info.setters[key] or fn
			end
			current = current.Superclass and db:GetClass(current.Superclass)
		end
		classes[name] = info
		return info
	end
	M.classInfo = classInfo

	local ZERO = {
		Float32 = 0,
		Float64 = 0,
		Int32 = 0,
		Int64 = 0,
		Bool = false,
		String = "",
		ContentId = "",
		Vector3 = Vector3.zero,
		Vector2 = Vector2.zero,
		CFrame = CFrame.identity,
		Color3 = roblox.Color3.new(),
	}
	local EXPECT = {
		Float32 = "number",
		Float64 = "number",
		Int32 = "number",
		Int64 = "number",
		Bool = "boolean",
		String = "string",
		ContentId = "string",
		Color3uint8 = "Color3",
		Ref = "Instance",
	}
	local OVERRIDE = {
		CanCollide = true,
		CanQuery = true,
		WalkSpeed = 16,
		Health = 100,
		MaxHealth = 100,
		JumpHeight = 7.2,
		FieldOfView = 70,
		Playing = false,
		Volume = 0.5,
		PlaybackSpeed = 1,
		Enabled = true,
		CanTouch = true,
		Gravity = 196.2,
		Archivable = true,
		Visible = true,
		AutoRotate = true,
	}

	local function readDefault(self, info, key, property)
		local raw = rawget(self, "_raw")
		if raw then
			local ok, value = pcall(function()
				return raw[key]
			end)
			if ok and value ~= nil then
				if rawtypeof(value) == "Instance" then
					value = M.byDebugId[value:GetDebugId()]
				end
				return value
			end
		end
		local value = info.defaults[key]
		if value == nil then
			value = OVERRIDE[key]
		end
		if value == nil then
			value = ZERO[property.Datatype]
		end
		if value == nil and string.sub(property.Datatype, 1, 5) == "Enum." then
			local ok, items = pcall(function()
				return roblox.Enum[string.sub(property.Datatype, 6)]:GetEnumItems()
			end)
			if ok then
				-- الافتراضي في المحرك هو العنصر الأول بالقيمة (0) إلا هذه.
				local special = ({
					TextXAlignment = "Center",
					TextYAlignment = "Center",
					BorderMode = "Outline",
				})[key]
				for _, item in items do
					if special then
						value = if item.Name == special then item else value
					elseif value == nil or item.Value < value.Value then
						value = item
					end
				end
			end
		end
		return value
	end

	local meta = {}
	function meta.__index(self, key)
		local info = rawget(self, "_info")
		local method = info.methods[key]
		if method then
			return method
		end
		local getter = info.getters[key]
		if getter then
			return getter(self)
		end
		local value = rawget(self, "_props")[key]
		if value ~= nil then
			return if value == M.NIL then nil else value
		end
		if key == "Parent" then
			return rawget(self, "_parent")
		elseif key == "ClassName" then
			return info.name
		end
		if info.events[key] then
			local signals = rawget(self, "_signals")
			if not signals[key] then
				signals[key] = M.signal(key)
			end
			return signals[key]
		end
		local property = info.props[key]
		if property then
			value = readDefault(self, info, key, property)
			if value ~= nil then
				rawget(self, "_props")[key] = value
			end
			return value
		end
		if rawtype(key) == "string" then
			for _, child in rawget(self, "_children") do
				if child.Name == key then
					return child
				end
			end
		end
		error(`{key} is not a valid member of {info.name} "{self:GetFullName()}"`, 2)
	end

	local function setProperty(self, key, value)
		local info = rawget(self, "_info")
		if key == "Parent" then
			M.setParent(self, value)
			return
		end
		local setter = info.setters[key]
		local property = info.props[key]
		if not property then
			error(`{key} is not a valid member of {info.name} "{self:GetFullName()}"`, 3)
		end
		if property.Scriptability == "Read" or property.Scriptability == "None" then
			error(`{info.name}.{key} is read-only`, 3)
		end
		local expected = EXPECT[property.Datatype] or property.Datatype
		local actual = M.typeof(value)
		if string.sub(expected, 1, 5) == "Enum." then
			assert(
				(actual == "EnumItem" and string.sub(tostring(value), 1, #expected + 1) == `{expected}.`)
					or actual == "number"
					or actual == "string",
				`{info.name}.{key} expects {expected}, got {actual} {value}`
			)
		elseif value == nil then
			if expected ~= "Instance" then
				error(`{info.name}.{key} cannot be nil`, 3)
			end
		elseif actual ~= expected and not (expected == "string" and actual == "number") then
			error(`{info.name}.{key} expects {expected}, got {actual}`, 3)
		end
		if actual == "number" and value ~= value then
			error(`{info.name}.{key} set to NaN`, 3)
		elseif actual == "CFrame" and value.X ~= value.X then
			error(`{info.name}.{key} set to a NaN CFrame`, 3)
		end
		if expected == "string" and actual == "number" then
			value = tostring(value)
		end
		if setter then
			setter(self, value)
		else
			rawget(self, "_props")[key] = if value == nil then M.NIL else value
		end
		local signals = rawget(self, "_signals")
		if signals["@" .. key] then
			signals["@" .. key]:Fire()
		end
	end
	M.NIL = table.freeze({})
	meta.__newindex = setProperty
	function meta.__tostring(self)
		return self.Name
	end

	-------------------------------------------------------------- الوسوم والشجرة
	M.tagged = {} -- tag -> { list, set }
	M.tagSignals = {}
	M.byDebugId = {}
	local function tagStore(tag)
		local store = M.tagged[tag]
		if not store then
			store = { set = {}, cache = nil, seq = 0 }
			M.tagged[tag] = store
		end
		return store
	end
	local function tagEvent(tag, kind, instance)
		local signal = M.tagSignals[kind .. tag]
		if signal then
			signal:Fire(instance)
		end
	end
	local function tagIn(instance, tag)
		local store = tagStore(tag)
		if not store.set[instance] then
			store.seq += 1
			store.set[instance] = store.seq
			store.cache = nil
			tagEvent(tag, "+", instance)
		end
	end
	local function tagOut(instance, tag)
		local store = tagStore(tag)
		if store.set[instance] then
			store.set[instance] = nil
			store.cache = nil
			tagEvent(tag, "-", instance)
		end
	end
	function M.getTagged(tag)
		local store = tagStore(tag)
		if not store.cache then
			local list = {}
			for instance in store.set do
				table.insert(list, instance)
			end
			table.sort(list, function(a, b)
				return store.set[a] < store.set[b]
			end)
			store.cache = list
		end
		return table.clone(store.cache)
	end

	local function walk(instance, fn)
		fn(instance)
		for _, child in rawget(instance, "_children") do
			walk(child, fn)
		end
	end
	M.walk = walk

	function M.setParent(self, parent)
		local old = rawget(self, "_parent")
		if rawget(self, "_locked") then
			if parent == nil then
				return
			end
			error(
				`The Parent property of {self.Name} is locked, current parent: NULL, new parent {parent}`,
				3
			)
		end
		if old == parent then
			return
		end
		assert(parent == nil or M.typeof(parent) == "Instance", "Parent expects an Instance")
		local ancestor = parent
		while ancestor do
			assert(ancestor ~= self, `Attempt to set {self.Name} as a child of its own descendant`)
			ancestor = rawget(ancestor, "_parent")
		end
		if old then
			local siblings = rawget(old, "_children")
			table.remove(siblings, table.find(siblings, self))
		end
		rawset(self, "_parent", parent)
		if parent then
			table.insert(rawget(parent, "_children"), self)
		end
		local inside = parent ~= nil and rawget(parent, "_live") == true
		if inside ~= (rawget(self, "_live") == true) then
			walk(self, function(instance)
				rawset(instance, "_live", inside or nil)
				local tags = rawget(instance, "_tags")
				if tags then
					for tag in tags do
						if inside then
							tagIn(instance, tag)
						else
							tagOut(instance, tag)
						end
					end
				end
				local info = rawget(instance, "_info")
				if info.isA.BasePart and M.onPart then
					M.onPart(instance, inside)
				end
			end)
		end
		if parent then
			local signals = rawget(parent, "_signals")
			if signals.ChildAdded then
				signals.ChildAdded:Fire(self)
			end
		elseif old then
			local signals = rawget(old, "_signals")
			if signals.ChildRemoved then
				signals.ChildRemoved:Fire(self)
			end
		end
	end

	function M.new(class, parent)
		local info = classInfo(class)
		M.count += 1
		local self = setmetatable({
			__kind = "Instance",
			_info = info,
			_props = { Name = class },
			_children = {},
			_signals = {},
			_id = M.count,
		}, meta)
		if parent then
			M.setParent(self, parent)
		end
		return self
	end

	-- يحمل ملف place حقيقي (ناتج Rojo) كما هو.
	function M.load(rawRoot)
		local loaded = {}
		local function build(raw, parent)
			local self = M.new(raw.ClassName)
			rawset(self, "_raw", raw)
			rawget(self, "_props").Name = raw.Name
			M.byDebugId[raw:GetDebugId()] = self
			local attributes, tags = raw:GetAttributes(), raw:GetTags()
			if next(attributes) then
				rawset(self, "_attributes", attributes)
			end
			if #tags > 0 then
				local set = {}
				for _, tag in tags do
					set[tag] = true
				end
				rawset(self, "_tags", set)
			end
			rawset(self, "_parent", parent)
			if parent then
				table.insert(rawget(parent, "_children"), self)
			end
			table.insert(loaded, self)
			for _, child in raw:GetChildren() do
				build(child, self)
			end
			return self
		end
		dataModel = build(rawRoot, nil)
		M.dataModel = dataModel
		for _, instance in loaded do
			rawset(instance, "_live", true)
			for tag in rawget(instance, "_tags") or {} do
				tagIn(instance, tag)
			end
			if rawget(instance, "_info").isA.BasePart and M.onPart then
				M.onPart(instance, true)
			end
		end
		return dataModel
	end

	-------------------------------------------------------------- طرق Instance
	local ATTRIBUTE_TYPES = {
		string = true,
		boolean = true,
		number = true,
		Vector3 = true,
		CFrame = true,
		Color3 = true,
		Vector2 = true,
		UDim = true,
		UDim2 = true,
		BrickColor = true,
		NumberRange = true,
		NumberSequence = true,
		ColorSequence = true,
		Rect = true,
		Font = true,
		EnumItem = true,
	}
	methods.Instance = Instance
	events.Instance = {
		ChildAdded = true,
		ChildRemoved = true,
		Destroying = true,
		AncestryChanged = true,
		DescendantAdded = true,
	}
	function Instance:IsA(class)
		assert(db:GetClass(class), `IsA: unknown class {class}`)
		return rawget(self, "_info").isA[class] == true
	end
	function Instance:GetChildren()
		return table.clone(rawget(self, "_children"))
	end
	function Instance:GetDescendants()
		local list = {}
		local function add(instance)
			for _, child in rawget(instance, "_children") do
				table.insert(list, child)
				add(child)
			end
		end
		add(self)
		return list
	end
	function Instance:FindFirstChild(name, recursive)
		for _, child in rawget(self, "_children") do
			if child.Name == name then
				return child
			end
		end
		if recursive then
			for _, child in self:GetDescendants() do
				if child.Name == name then
					return child
				end
			end
		end
		return nil
	end
	function Instance:FindFirstChildOfClass(class)
		assert(db:GetClass(class), `unknown class {class}`)
		for _, child in rawget(self, "_children") do
			if rawget(child, "_info").name == class then
				return child
			end
		end
		return nil
	end
	function Instance:FindFirstChildWhichIsA(class, recursive)
		assert(db:GetClass(class), `unknown class {class}`)
		for _, child in if recursive then self:GetDescendants() else rawget(self, "_children") do
			if rawget(child, "_info").isA[class] then
				return child
			end
		end
		return nil
	end
	function Instance:FindFirstAncestorWhichIsA(class)
		local current = rawget(self, "_parent")
		while current do
			if rawget(current, "_info").isA[class] then
				return current
			end
			current = rawget(current, "_parent")
		end
		return nil
	end
	function Instance:FindFirstAncestorOfClass(class)
		return self:FindFirstAncestorWhichIsA(class)
	end
	function Instance:WaitForChild(name, timeout)
		local started = scheduler.now
		while true do
			local child = self:FindFirstChild(name)
			if child then
				return child
			end
			if scheduler.now - started > (timeout or 30) then
				if timeout then
					return nil
				end
				error(`Infinite yield possible on '{self:GetFullName()}:WaitForChild("{name}")'`)
			end
			scheduler:wait(0.05)
		end
	end
	function Instance:IsDescendantOf(ancestor)
		if ancestor == dataModel then
			return rawget(self, "_live") == true
		end
		local current = rawget(self, "_parent")
		while current do
			if current == ancestor then
				return true
			end
			current = rawget(current, "_parent")
		end
		return false
	end
	function Instance:IsAncestorOf(other)
		return other:IsDescendantOf(self)
	end
	function Instance:GetFullName()
		local names, current = {}, self
		while current and current ~= dataModel do
			table.insert(names, 1, rawget(current, "_props").Name)
			current = rawget(current, "_parent")
		end
		return table.concat(names, ".")
	end
	function Instance:Destroy()
		if rawget(self, "_locked") then
			return
		end
		-- مثل Roblox: الحدث يصل العنصر وكل ما بداخله.
		walk(self, function(instance)
			local destroying = rawget(instance, "_signals").Destroying
			if destroying then
				destroying:Fire()
			end
		end)
		M.setParent(self, nil)
		walk(self, function(instance)
			rawset(instance, "_locked", true)
			local destroying = rawget(instance, "_signals").Destroying
			for name, signal in rawget(instance, "_signals") do
				if signal ~= destroying then
					for connection in signal.listeners do
						connection.Connected = false
					end
					table.clear(signal.listeners)
				end
			end
		end)
	end
	function Instance:ClearAllChildren()
		for _, child in self:GetChildren() do
			child:Destroy()
		end
	end
	function Instance:Clone()
		local map = {}
		local function copy(source, parent)
			local target = M.new(rawget(source, "_info").name)
			map[source] = target
			rawset(target, "_props", table.clone(rawget(source, "_props")))
			rawset(target, "_raw", rawget(source, "_raw"))
			rawset(target, "_shape", rawget(source, "_shape")) -- شبكة EditableMesh
			rawset(
				target,
				"_attributes",
				rawget(source, "_attributes") and table.clone(rawget(source, "_attributes"))
			)
			rawset(target, "_tags", rawget(source, "_tags") and table.clone(rawget(source, "_tags")))
			if parent then
				rawset(target, "_parent", parent)
				table.insert(rawget(parent, "_children"), target)
			end
			for _, child in rawget(source, "_children") do
				copy(child, target)
			end
			return target
		end
		local root = copy(self, nil)
		-- المراجع داخل النسخة تشير للنسخة (Part0, PrimaryPart...).
		for source, target in map do
			for key, property in rawget(target, "_info").props do
				if
					property.Datatype == "Ref"
					and key ~= "Parent"
					and property.Scriptability == "ReadWrite"
				then
					local value = source[key]
					rawget(target, "_props")[key] = if value then (map[value] or value) else M.NIL
				end
			end
		end
		return root
	end
	function Instance:GetAttribute(name)
		local attributes = rawget(self, "_attributes")
		return attributes and attributes[name]
	end
	function Instance:GetAttributes()
		return table.clone(rawget(self, "_attributes") or {})
	end
	function Instance:SetAttribute(name, value)
		assert(
			rawtype(name) == "string" and string.match(name, "^[%w_]+$") and #name <= 100,
			`invalid attribute name {name}`
		)
		local kind = M.typeof(value)
		assert(value == nil or ATTRIBUTE_TYPES[kind], `attribute {name} does not support {kind}`)
		local attributes = rawget(self, "_attributes")
		if not attributes then
			attributes = {}
			rawset(self, "_attributes", attributes)
		end
		if attributes[name] == value then
			return
		end
		attributes[name] = value
		local signals = rawget(self, "_signals")
		if signals["#" .. name] then
			signals["#" .. name]:Fire()
		end
	end
	function Instance:GetAttributeChangedSignal(name)
		local signals = rawget(self, "_signals")
		signals["#" .. name] = signals["#" .. name] or M.signal(`{name} attribute`)
		return signals["#" .. name]
	end
	function Instance:GetPropertyChangedSignal(name)
		assert(rawget(self, "_info").props[name], `{name} is not a property of {self.ClassName}`)
		local signals = rawget(self, "_signals")
		signals["@" .. name] = signals["@" .. name] or M.signal(`{name} property`)
		return signals["@" .. name]
	end
	function Instance:AddTag(tag)
		local tags = rawget(self, "_tags")
		if not tags then
			tags = {}
			rawset(self, "_tags", tags)
		end
		if not tags[tag] then
			tags[tag] = true
			if rawget(self, "_live") then
				tagIn(self, tag)
			end
		end
	end
	function Instance:RemoveTag(tag)
		local tags = rawget(self, "_tags")
		if tags and tags[tag] then
			tags[tag] = nil
			tagOut(self, tag)
		end
	end
	function Instance:HasTag(tag)
		local tags = rawget(self, "_tags")
		return tags ~= nil and tags[tag] == true
	end
	function Instance:GetTags()
		local list = {}
		for tag in rawget(self, "_tags") or {} do
			table.insert(list, tag)
		end
		return list
	end

	return M
end
