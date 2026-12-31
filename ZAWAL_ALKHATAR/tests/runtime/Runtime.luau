-- بيئة تشغيل كاملة للخادم والعميل داخل Lune: نفس سكربتات اللعبة، نفس ملف place، بدون Roblox Studio.
-- ما تحاكيه: الأحداث، الوقت، الشبكة (نسخ الوسائط ورفض غير المدعوم)، الحفظ، الوسوم، المقاعد، المشي البسيط، Raycast.
-- ما لا تحاكيه: الفيزياء، الرسم، الصوت، البث. هذه تحتاج Studio.
local fs = require("@lune/fs")
local luau = require("@lune/luau")
local net = require("@lune/serde")
local roblox = require("@lune/roblox")
local process = require("@lune/process")
local Scheduler = require("./Scheduler")
local makeInstances = require("./Instances")
local makeMeshes = require("./Meshes")
local makeSpace = require("./Space")
local Loader = require("../../tools/lib_loader")

local Vector3, Vector2, CFrame, Color3, Enum =
	roblox.Vector3, roblox.Vector2, roblox.CFrame, roblox.Color3, roblox.Enum
local Runtime = {}

function Runtime.new(options)
	local R = {
		options = options,
		scheduler = Scheduler.new(),
		logs = {},
		remotes = {},
		stats = { remote = {}, bytes = 0 },
	}
	local S = R.scheduler
	local I = makeInstances(S)
	local Space = makeSpace(I)
	R.instances, R.space = I, Space
	local methods, events, getters, setters = I.methods, I.events, I.getters, I.setters
	local typeofI = I.typeof

	local function raw(self, key)
		return rawget(self, "_props")[key]
	end
	local function put(self, key, value)
		local props = rawget(self, "_props")
		if props[key] ~= value then
			props[key] = if value == nil then I.NIL else value
			local signal = rawget(self, "_signals")["@" .. key]
			if signal then
				signal:Fire()
			end
		end
	end
	R.put = put

	-------------------------------------------------------------- القطع والنماذج
	I.onPart = function(part, inside)
		if inside then
			Space.add(part)
		else
			Space.remove(part)
		end
	end
	local function setCFrame(part, cf)
		rawget(part, "_props").CFrame = cf
		if Space.tracks(part) then
			Space.moved(part)
		end
	end
	setters.BasePart = {
		CFrame = setCFrame,
		Position = function(self, value)
			setCFrame(self, CFrame.new(value) * self.CFrame.Rotation)
		end,
		Orientation = function(self, value)
			setCFrame(
				self,
				CFrame.new(self.CFrame.Position)
					* CFrame.fromOrientation(math.rad(value.X), math.rad(value.Y), math.rad(value.Z))
			)
		end,
		Size = function(self, value)
			rawget(self, "_props").Size = value
			if Space.tracks(self) then
				Space.moved(self)
			end
		end,
		AssemblyLinearVelocity = function(self, value)
			rawget(self, "_props").AssemblyLinearVelocity = value
		end,
	}
	getters.BasePart = {
		Position = function(self)
			return self.CFrame.Position
		end,
		Orientation = function(self)
			local x, y, z = self.CFrame:ToOrientation()
			return Vector3.new(math.deg(x), math.deg(y), math.deg(z))
		end,
		AssemblyRootPart = function(self)
			return self
		end,
	}
	local function anchoredAssembly(part)
		return part.Anchored
	end
	methods.BasePart = {
		SetNetworkOwner = function(self, _player)
			if anchoredAssembly(self) then
				error(
					"Network Ownership API cannot be called on Anchored parts or parts welded to Anchored parts.",
					2
				)
			end
			assert(
				self:IsDescendantOf(I.dataModel),
				"Can only call Network Ownership API on a part that is descendent of Workspace"
			)
			assert(S.side == "server", "Network Ownership API can only be called from the Server")
		end,
		GetMass = function(self)
			return self.Size.X * self.Size.Y * self.Size.Z * 0.7
		end,
		GetPivot = function(self)
			return self.CFrame
		end,
		PivotTo = function(self, cf)
			setCFrame(self, cf)
		end,
		ApplyImpulse = function() end,
	}
	local function bounds(model)
		local pivot = model:GetPivot()
		local inverse = pivot:Inverse()
		local low, high =
			Vector3.new(math.huge, math.huge, math.huge), Vector3.new(-math.huge, -math.huge, -math.huge)
		local any = false
		for _, part in model:GetDescendants() do
			if part:IsA("BasePart") then
				any = true
				local cf = inverse * part.CFrame
				local half = part.Size / 2
				local rx, ux, lx = cf.RightVector, cf.UpVector, cf.LookVector
				local extent = Vector3.new(
					math.abs(rx.X) * half.X + math.abs(ux.X) * half.Y + math.abs(lx.X) * half.Z,
					math.abs(rx.Y) * half.X + math.abs(ux.Y) * half.Y + math.abs(lx.Y) * half.Z,
					math.abs(rx.Z) * half.X + math.abs(ux.Z) * half.Y + math.abs(lx.Z) * half.Z
				)
				low, high = low:Min(cf.Position - extent), high:Max(cf.Position + extent)
			end
		end
		if not any then
			return pivot, Vector3.zero
		end
		return pivot * CFrame.new((low + high) / 2), high - low
	end
	methods.Model = {
		GetPivot = function(self)
			local primary = self.PrimaryPart
			return if primary then primary.CFrame * primary.PivotOffset else self.WorldPivot
		end,
		PivotTo = function(self, cf)
			assert(typeofI(cf) == "CFrame", "PivotTo expects a CFrame")
			assert(cf.X == cf.X, "PivotTo with NaN")
			local delta = cf * self:GetPivot():Inverse()
			for _, part in self:GetDescendants() do
				if part:IsA("BasePart") then
					setCFrame(part, delta * part.CFrame)
				elseif part:IsA("Model") then
					rawget(part, "_props").WorldPivot = delta * part.WorldPivot
				end
			end
			rawget(self, "_props").WorldPivot = cf
		end,
		GetExtentsSize = function(self)
			local _, size = bounds(self)
			return size
		end,
		GetBoundingBox = function(self)
			return bounds(self)
		end,
		MoveTo = function(self, position)
			self:PivotTo(CFrame.new(position))
		end,
	}
	getters.Model = {
		WorldPivot = function(self)
			local value = raw(self, "WorldPivot")
			if value then
				return value
			end
			local source = rawget(self, "_raw")
			local ok, pivot = pcall(function()
				return source.WorldPivot
			end)
			if ok and pivot then
				rawget(self, "_props").WorldPivot = pivot
				return pivot
			end
			local primary = self.PrimaryPart
			local cf = if primary then primary.CFrame else CFrame.identity
			if not primary then
				for _, part in self:GetDescendants() do
					if part:IsA("BasePart") then
						cf = CFrame.new(part.Position)
						break
					end
				end
			end
			return cf
		end,
	}
	setters.Model = {
		WorldPivot = function(self, cf)
			rawget(self, "_props").WorldPivot = cf
		end,
		PrimaryPart = function(self, part)
			assert(part == nil or part:IsDescendantOf(self), "PrimaryPart must be a descendant of the Model")
			rawget(self, "_props").PrimaryPart = part or I.NIL
		end,
	}
	getters.Attachment = {
		WorldCFrame = function(self)
			return self.Parent.CFrame * self.CFrame
		end,
		WorldPosition = function(self)
			return (self.Parent.CFrame * self.CFrame).Position
		end,
		Position = function(self)
			return self.CFrame.Position
		end,
	}
	setters.Attachment = {
		Position = function(self, value)
			rawget(self, "_props").CFrame = CFrame.new(value) * self.CFrame.Rotation
		end,
		WorldPosition = function(self, value)
			rawget(self, "_props").CFrame = self.Parent.CFrame:ToObjectSpace(CFrame.new(value))
		end,
	}

	-------------------------------------------------------------- المقاعد والشخصيات
	local function unseat(humanoid)
		local seat = raw(humanoid, "SeatPart")
		if seat and seat ~= I.NIL then
			put(seat, "Occupant", nil)
			put(humanoid, "SeatPart", nil)
			put(humanoid, "Sit", false)
		end
	end
	R.unseat = unseat
	local function sit(seat, humanoid)
		assert(typeofI(humanoid) == "Instance" and humanoid:IsA("Humanoid"), "Sit expects a Humanoid")
		if raw(seat, "Occupant") and raw(seat, "Occupant") ~= I.NIL then
			return
		end
		unseat(humanoid)
		put(seat, "Occupant", humanoid)
		put(humanoid, "SeatPart", seat)
		put(humanoid, "Sit", true)
		local root = humanoid.Parent:FindFirstChild("HumanoidRootPart")
		root.Anchored = false
		humanoid.Parent:PivotTo(seat.CFrame * CFrame.new(0, 2, 0))
	end
	methods.Seat = { Sit = sit }
	methods.VehicleSeat = { Sit = sit }
	events.Humanoid =
		{ Died = true, MoveToFinished = true, Seated = true, StateChanged = true, Running = true }
	setters.Humanoid = {
		Sit = function(self, value)
			if value == false then
				unseat(self)
			end
			put(self, "Sit", value)
		end,
		Health = function(self, value)
			rawget(self, "_props").Health = value
			if value <= 0 and not rawget(self, "_dead") then
				rawset(self, "_dead", true)
				self.Died:Fire()
			end
		end,
	}
	local walkers = {}
	methods.Humanoid = {
		SetStateEnabled = function(_self, state, enabled)
			assert(typeofI(state) == "EnumItem" and type(enabled) == "boolean")
		end,
		MoveTo = function(self, position)
			assert(typeofI(position) == "Vector3")
			walkers[self] = position
		end,
		GetState = function()
			return Enum.HumanoidStateType.Running
		end,
		ChangeState = function() end,
	}
	local function stepWalkers(dt)
		for humanoid, target in walkers do
			local model = humanoid.Parent
			local root = model and model:FindFirstChild("HumanoidRootPart")
			if not root or not rawget(root, "_live") or root.Anchored then
				walkers[humanoid] = nil
				continue
			end
			local offset = (target - root.Position) * Vector3.new(1, 0, 1)
			local step = humanoid.WalkSpeed * dt
			if offset.Magnitude <= step then
				walkers[humanoid] = nil
			end
			if offset.Magnitude > 1e-3 then
				local at = root.Position + offset.Unit * math.min(step, offset.Magnitude)
				model:PivotTo(CFrame.lookAt(at, at + offset))
			end
		end
	end
	methods.Animator = {
		LoadAnimation = function(_self, animation)
			assert(
				typeofI(animation) == "Instance" and animation:IsA("Animation"),
				"LoadAnimation expects an Animation"
			)
			local track = I.new("Folder")
			rawset(track, "_props", { Name = "AnimationTrack" })
			-- AnimationTrack لا يُنشأ بـ Instance.new؛ كائن بسيط بنفس الواجهة. الطول صفر = لم تُحمّل الحركة.
			return {
				__kind = "Instance",
				Length = 0,
				IsPlaying = false,
				Looped = false,
				Priority = nil,
				Play = function(t)
					t.IsPlaying = true
				end,
				Stop = function(t)
					t.IsPlaying = false
				end,
				AdjustSpeed = function() end,
				AdjustWeight = function() end,
				Destroy = function() end,
			}
		end,
	}

	-------------------------------------------------------------- الواجهة
	local viewport = options.viewport or Vector2.new(1280, 720)
	local function absolute(gui)
		local parent = rawget(gui, "_parent")
		local size, origin = viewport, Vector2.zero
		if parent and parent:IsA("GuiObject") then
			origin, size = absolute(parent)
		end
		if not gui:IsA("GuiObject") then
			return Vector2.zero, viewport
		end
		local s, p, a = gui.Size, gui.Position, gui.AnchorPoint
		local own = Vector2.new(size.X * s.X.Scale + s.X.Offset, size.Y * s.Y.Scale + s.Y.Offset)
		return Vector2.new(
			origin.X + size.X * p.X.Scale + p.X.Offset - own.X * a.X,
			origin.Y + size.Y * p.Y.Scale + p.Y.Offset - own.Y * a.Y
		),
			own
	end
	getters.GuiBase2d = {
		AbsoluteSize = function(self)
			local _, size = absolute(self)
			return size
		end,
		AbsolutePosition = function(self)
			return (absolute(self))
		end,
	}
	events.GuiObject = {
		InputBegan = true,
		InputEnded = true,
		InputChanged = true,
		MouseEnter = true,
		MouseLeave = true,
		SelectionGained = true,
		SelectionLost = true,
	}
	events.GuiButton =
		{ Activated = true, MouseButton1Click = true, MouseButton1Down = true, MouseButton1Up = true }
	events.TextBox = { FocusLost = true, Focused = true }

	-------------------------------------------------------------- الصوت والمؤثرات
	methods.Sound = {
		Play = function(self)
			put(self, "Playing", true)
			R.stats.sounds = (R.stats.sounds or 0) + 1
			if not self.Looped then
				S:delay(1, function()
					if raw(self, "Playing") then
						put(self, "Playing", false)
						self.Ended:Fire(self.SoundId)
					end
				end)
			end
		end,
		Stop = function(self)
			put(self, "Playing", false)
		end,
		Pause = function(self)
			put(self, "Playing", false)
		end,
		Resume = function(self)
			put(self, "Playing", true)
		end,
	}
	getters.Sound = {
		IsLoaded = function()
			return true
		end,
		IsPlaying = function(self)
			return self.Playing
		end,
		TimeLength = function()
			return 1
		end,
	}
	events.Sound = { Ended = true, Loaded = true, Played = true, Stopped = true }
	methods.ParticleEmitter = {
		Emit = function(_self, count)
			assert(count == nil or type(count) == "number")
		end,
		Clear = function() end,
	}

	methods.Trail = { Clear = function() end }

	-------------------------------------------------------------- الشبكة
	local function encode(value, path, depth)
		local kind = typeofI(value)
		if depth > 12 then
			error(`remote argument too deep at {path}`)
		end
		if kind == "table" then
			assert(getmetatable(value) == nil, `remote argument {path} has a metatable (lost in transit)`)
			local copy, numbers, strings = {}, 0, 0
			for key in value do
				if type(key) == "number" then
					numbers += 1
				elseif type(key) == "string" then
					strings += 1
				else
					error(`remote argument {path} has a {typeofI(key)} key`)
				end
			end
			assert(numbers == 0 or strings == 0, `remote argument {path} is a mixed table`)
			assert(numbers == #value, `remote argument {path} is a sparse array`)
			for key, item in value do
				copy[key] = encode(item, `{path}.{key}`, depth + 1)
			end
			R.stats.bytes += 2
			return copy
		elseif kind == "function" or kind == "thread" then
			error(`remote argument {path} is a {kind}`)
		elseif kind == "number" then
			assert(value == value, `remote argument {path} is NaN`)
			R.stats.bytes += 9
		elseif kind == "string" then
			R.stats.bytes += #value + 2
		else
			R.stats.bytes += 8
		end
		return value
	end
	R.encode = encode
	local function ship(self, event, player, ...)
		local args = table.pack(...)
		for index = 1, args.n do
			args[index] = encode(args[index], `{self.Name}#{index}`, 0)
		end
		local count = R.stats.remote
		count[self.Name] = (count[self.Name] or 0) + 1
		if R.onRemote then
			R.onRemote(self.Name, event, table.unpack(args, 1, args.n))
		end
		S:delay(options.latency or 0.04, function()
			if event == "OnServerEvent" then
				self.OnServerEvent:Fire(player, table.unpack(args, 1, args.n))
			else
				self.OnClientEvent:Fire(table.unpack(args, 1, args.n))
			end
		end)
	end
	local remote = {
		FireServer = function(self, ...)
			assert(S.side == "client", "FireServer can only be called from the client")
			ship(self, "OnServerEvent", R.player, ...)
		end,
		FireClient = function(self, player, ...)
			assert(S.side == "server", "FireClient can only be called from the server")
			assert(
				typeofI(player) == "Instance" and player:IsA("Player"),
				`{self.Name}:FireClient expects a Player`
			)
			assert(player.Parent, `{self.Name}:FireClient to a player who left`)
			ship(self, "OnClientEvent", player, ...)
		end,
		FireAllClients = function(self, ...)
			assert(S.side == "server", "FireAllClients can only be called from the server")
			if R.player and R.player.Parent then
				ship(self, "OnClientEvent", R.player, ...)
			end
		end,
	}
	methods.RemoteEvent, methods.UnreliableRemoteEvent = remote, remote
	events.RemoteEvent = { OnServerEvent = true, OnClientEvent = true }
	events.UnreliableRemoteEvent = events.RemoteEvent

	-------------------------------------------------------------- تحميل ملف اللعبة
	local game = I.load(roblox.deserializePlace(fs.readFile(options.place)))
	R.game = game
	local services = {}
	local function service(name)
		if services[name] then
			return services[name]
		end
		local found = game:FindFirstChildOfClass(name)
		if not found then
			found = I.new(name)
			rawget(found, "_props").Name = name
			I.setParent(found, game)
		end
		services[name] = found
		return found
	end
	R.service = service
	methods.DataModel = {
		GetService = function(_, name)
			return service(name)
		end,
		BindToClose = function(_, fn)
			R.onClose = R.onClose or {}
			table.insert(R.onClose, { fn = fn, side = S.side })
		end,
		IsLoaded = function()
			return true
		end,
	}
	events.DataModel = { Loaded = true }
	I.classInfo("DataModel").methods.GetService = methods.DataModel.GetService
	I.classInfo("DataModel").methods.BindToClose = methods.DataModel.BindToClose
	I.classInfo("DataModel").methods.IsLoaded = methods.DataModel.IsLoaded
	local workspace = service("Workspace")
	R.workspace = workspace

	local function define(className, list)
		local info = I.classInfo(className)
		for name, fn in list do
			info.methods[name] = fn
		end
	end
	local function signals(className, list)
		local info = I.classInfo(className)
		for _, name in list do
			info.events[name] = true
		end
	end
	local function computed(className, list)
		local info = I.classInfo(className)
		for name, fn in list do
			info.getters[name] = fn
		end
	end

	service("Terrain")
	I.setParent(services.Terrain, workspace)
	computed("Workspace", {
		Terrain = function()
			return services.Terrain
		end,
	})
	local camera = I.new("Camera", workspace)
	rawget(camera, "_props").ViewportSize = viewport
	rawget(camera, "_props").CFrame = CFrame.new(0, 10, 0)
	rawget(workspace, "_props").CurrentCamera = camera
	local function project(self, point)
		local cf = self.CFrame:PointToObjectSpace(point)
		local depth = -cf.Z
		local f = viewport.Y / 2 / math.tan(math.rad(self.FieldOfView) / 2)
		local d = if math.abs(depth) < 1e-3 then 1e-3 else depth
		local x, y = viewport.X / 2 + cf.X / d * f, viewport.Y / 2 - cf.Y / d * f
		return Vector3.new(x, y, depth),
			depth > 0 and x >= 0 and x <= viewport.X and y >= 0 and y <= viewport.Y
	end
	define("Camera", { WorldToViewportPoint = project, WorldToScreenPoint = project })

	local function excluded(params)
		return function(part)
			if not part.CanQuery and not part.CanCollide then
				return false
			end
			if params then
				if params.RespectCanCollide and not part.CanCollide then
					return false
				end
				for _, item in params.FilterDescendantsInstances or {} do
					if part == item or part:IsDescendantOf(item) then
						return params.FilterType == Enum.RaycastFilterType.Include
					end
				end
				if params.FilterType == Enum.RaycastFilterType.Include then
					return false
				end
			end
			return true
		end
	end
	define("Workspace", {
		Raycast = function(_, origin, direction, params)
			assert(
				typeofI(origin) == "Vector3" and typeofI(direction) == "Vector3",
				"Raycast expects Vector3"
			)
			local part, position, normal, t = Space.raycast(origin, direction, excluded(params))
			if part then
				return {
					Instance = part,
					Position = position,
					Normal = normal,
					Distance = direction.Magnitude * t,
					Material = part.Material,
				}
			end
			return nil
		end,
		BulkMoveTo = function(_, parts, frames, _mode)
			assert(#parts == #frames, "BulkMoveTo: list sizes differ")
			for index, part in parts do
				setCFrame(part, frames[index])
			end
		end,
		GetServerTimeNow = function()
			return 1.7e9 + S.now
		end,
	})
	signals(
		"RunService",
		{ "Heartbeat", "RenderStepped", "PreSimulation", "PostSimulation", "Stepped", "PreRender" }
	)
	local runService = service("RunService")
	local bound = {}
	define("RunService", {
		IsServer = function()
			return S.side == "server"
		end,
		IsClient = function()
			return S.side == "client"
		end,
		IsStudio = function()
			return options.studio == true
		end,
		IsRunning = function()
			return true
		end,
		BindToRenderStep = function(_, name, priority, fn)
			assert(S.side == "client")
			table.insert(bound, { name = name, priority = priority, fn = fn })
			table.sort(bound, function(a, b)
				return a.priority < b.priority
			end)
		end,
		UnbindFromRenderStep = function(_, name)
			for index, item in bound do
				if item.name == name then
					table.remove(bound, index)
					break
				end
			end
		end,
	})
	signals("CollectionService", { "TagAdded" })
	local function tagSignal(kind)
		return function(_, tag)
			I.tagSignals[kind .. tag] = I.tagSignals[kind .. tag] or I.signal(`{tag} {kind}`)
			return I.tagSignals[kind .. tag]
		end
	end
	define("CollectionService", {
		GetTagged = function(_, tag)
			return I.getTagged(tag)
		end,
		GetInstanceAddedSignal = tagSignal("+"),
		GetInstanceRemovedSignal = tagSignal("-"),
		HasTag = function(_, instance, tag)
			return instance:HasTag(tag)
		end,
	})
	local tweens = {}
	define("TweenService", {
		Create = function(_, instance, info, goals)
			assert(typeofI(instance) == "Instance", "TweenService:Create expects an Instance")
			assert(typeofI(info) == "TweenInfo", "TweenService:Create expects TweenInfo")
			for key, value in goals do
				local property = rawget(instance, "_info").props[key]
				assert(property, `TweenService: no property named '{key}' for {instance.ClassName}`)
				assert(property.Datatype ~= "Font" and property.Datatype ~= "String", `cannot tween {key}`)
				local _ = value
			end
			local tween = {
				__kind = "Instance",
				Completed = I.signal("Completed"),
				PlaybackState = Enum.PlaybackState.Begin,
			}
			function tween:Play()
				local old = tweens[instance]
				if old then
					for key in goals do
						old[key] = nil
					end
				end
				tweens[instance] = tweens[instance] or {}
				for key in goals do
					tweens[instance][key] = tween
				end
				tween.PlaybackState = Enum.PlaybackState.Playing
				if info.RepeatCount < 0 then
					return
				end
				S:delay(info.Time + info.DelayTime, function()
					for key, value in goals do
						if
							tweens[instance]
							and tweens[instance][key] == tween
							and not rawget(instance, "_locked")
						then
							instance[key] = value
							tweens[instance][key] = nil
						end
					end
					if tweens[instance] and next(tweens[instance]) == nil then
						tweens[instance] = nil
					end
					if tween.PlaybackState == Enum.PlaybackState.Playing then
						tween.PlaybackState = Enum.PlaybackState.Completed
						tween.Completed:Fire(tween.PlaybackState)
					end
				end)
			end
			function tween:Cancel()
				tween.PlaybackState = Enum.PlaybackState.Cancelled
				for key in goals do
					if tweens[instance] and tweens[instance][key] == tween then
						tweens[instance][key] = nil
					end
				end
			end
			tween.Destroy = tween.Cancel
			return tween
		end,
		GetValue = function(_, alpha, style, direction)
			assert(typeofI(style) == "EnumItem" and typeofI(direction) == "EnumItem")
			return alpha * alpha * (3 - 2 * alpha)
		end,
	})
	define("Debris", {
		AddItem = function(_, instance, lifetime)
			S:delay(lifetime or 10, function()
				instance:Destroy()
			end)
		end,
	})
	local guid = 0
	define("HttpService", {
		GenerateGUID = function(_, wrap)
			guid += 1
			local id = string.format("%08X-0000-4000-8000-%012X", guid, guid)
			return if wrap == false then id else `\{{id}\}`
		end,
		JSONEncode = function(_, value)
			return net.encode("json", value)
		end,
		JSONDecode = function(_, value)
			return net.decode("json", value)
		end,
	})
	local groups = { Default = true }
	define("PhysicsService", {
		RegisterCollisionGroup = function(_, name)
			groups[name] = true
		end,
		CollisionGroupSetCollidable = function(_, a, b, value)
			assert(groups[a] and groups[b] and type(value) == "boolean", `unknown collision group {a}/{b}`)
		end,
	})
	setters.BasePart.CollisionGroup = function(self, name)
		assert(groups[name], `unknown collision group {name}`)
		rawget(self, "_props").CollisionGroup = name
	end
	define("PathfindingService", {
		CreatePath = function(_, _params)
			local path = { __kind = "Instance", Status = Enum.PathStatus.NoPath }
			function path:ComputeAsync(from, to)
				S:wait(0.03)
				path.points = { from, (from + to) / 2, to }
				path.Status = Enum.PathStatus.Success
			end
			function path:GetWaypoints()
				local list = {}
				for _, point in path.points do
					table.insert(
						list,
						{ Position = point, Action = Enum.PathWaypointAction.Walk, Label = "" }
					)
				end
				return list
			end
			return path
		end,
	})
	define("StarterGui", {
		SetCoreGuiEnabled = function(_, item, enabled)
			assert(typeofI(item) == "EnumItem" and type(enabled) == "boolean")
		end,
		SetCore = function() end,
	})
	define("GuiService", {
		GetGuiInset = function()
			return Vector2.new(0, 36), Vector2.zero
		end,
	})
	signals("UserInputService", { "InputBegan", "InputChanged", "InputEnded", "LastInputTypeChanged" })
	computed("UserInputService", {
		KeyboardEnabled = function()
			return options.device ~= "touch"
		end,
		MouseEnabled = function()
			return options.device ~= "touch" and options.device ~= "gamepad"
		end,
		TouchEnabled = function()
			return options.device == "touch"
		end,
		GamepadEnabled = function()
			return options.device == "gamepad"
		end,
	})
	define("UserInputService", {
		GetFocusedTextBox = function()
			return nil
		end,
		GetGamepadState = function()
			return {}
		end,
		IsKeyDown = function()
			return false
		end,
	})
	define("ContextActionService", {
		BindActionAtPriority = function(_, name, fn, touch, priority, ...)
			assert(
				type(name) == "string"
					and type(fn) == "function"
					and type(touch) == "boolean"
					and type(priority) == "number"
			)
			for _, key in { ... } do
				assert(typeofI(key) == "EnumItem")
			end
		end,
		UnbindAction = function() end,
	})

	-------------------------------------------------------------- DataStore: نفس قيود الحقيقي
	local stores = options.stores or {}
	R.stores = stores
	local function checkJson(value, path)
		local kind = typeofI(value)
		if kind == "table" then
			local numbers, strings = 0, 0
			for key, item in value do
				if type(key) == "number" then
					numbers += 1
				elseif type(key) == "string" then
					strings += 1
				else
					error(`datastore: {path} key {typeofI(key)}`)
				end
				checkJson(item, `{path}.{key}`)
			end
			assert(
				numbers == 0 or (strings == 0 and numbers == #value),
				`datastore: {path} is mixed or sparse`
			)
		else
			assert(
				kind == "string" or kind == "number" or kind == "boolean",
				`datastore: cannot store {kind} at {path}`
			)
			assert(value == value, `datastore: NaN at {path}`)
			if kind == "string" then
				assert(utf8.len(value), `datastore: invalid UTF-8 at {path}`)
			end
		end
	end
	local function deep(value)
		if type(value) ~= "table" then
			return value
		end
		local copy = {}
		for key, item in value do
			copy[key] = deep(item)
		end
		return copy
	end
	R.deep = deep
	define("DataStoreService", {
		GetDataStore = function(_, name, scope)
			local id = `{name}/{scope}`
			stores[id] = stores[id] or {}
			local records = stores[id]
			local store = { __kind = "Instance" }
			function store:GetAsync(key)
				S:wait(0.05)
				return deep(records[key])
			end
			function store:UpdateAsync(key, transform)
				S:wait(0.08)
				R.stats.datastore = (R.stats.datastore or 0) + 1
				if R.datastoreFailure and R.datastoreFailure(key) then
					error("502: API Services rejected request with error")
				end
				local yielded = coroutine.create(transform)
				local ok, result = coroutine.resume(yielded, deep(records[key]))
				assert(ok, result)
				assert(coroutine.status(yielded) == "dead", "UpdateAsync transform must not yield")
				if result ~= nil then
					checkJson(result, key)
					records[key] = deep(result)
				end
				return deep(result)
			end
			return store
		end,
	})

	-------------------------------------------------------------- اللاعبون
	local players = service("Players")
	signals("Players", { "PlayerAdded", "PlayerRemoving" })
	computed("Players", {
		LocalPlayer = function()
			return if S.side == "client" then R.player else nil
		end,
	})
	define("Players", {
		GetPlayers = function()
			return if R.player and R.player.Parent then { R.player } else {}
		end,
		GetPlayerFromCharacter = function(_, character)
			return if R.player
					and character ~= nil
					and raw(R.player, "Character") == character
				then R.player
				else nil
		end,
	})
	signals("Player", { "CharacterAdded", "CharacterRemoving", "Idled" })
	computed("Player", {
		Character = function(self)
			local value = raw(self, "Character")
			return if value == I.NIL then nil else value
		end,
	})
	define("Player", {
		LoadCharacterAsync = function(self)
			assert(S.side == "server", "LoadCharacterAsync is server only")
			local old = self.Character
			if old then
				self.CharacterRemoving:Fire(old)
				unseat(old:FindFirstChildOfClass("Humanoid"))
				old:Destroy()
			end
			S:wait(0.1)
			local model = service("StarterPlayer"):FindFirstChild("StarterCharacter"):Clone()
			model.Name = self.Name
			I.setParent(model, workspace)
			put(self, "Character", model)
			self.CharacterAdded:Fire(model)
		end,
		RequestStreamAroundAsync = function(_, position, timeout)
			assert(typeofI(position) == "Vector3" and (timeout == nil or type(timeout) == "number"))
			S:wait(0.05)
		end,
		Kick = function(self, message)
			R.kicked = message
			S:defer(function()
				R.leave()
			end)
		end,
	})
	computed("StarterPlayer", {})

	-------------------------------------------------------------- البيئة العامة للسكربتات
	local task = {
		spawn = function(fn, ...)
			return S:spawn(fn, ...)
		end,
		defer = function(fn, ...)
			return S:defer(fn, ...)
		end,
		delay = function(t, fn, ...)
			return S:delay(t, fn, ...)
		end,
		wait = function(t)
			return S:wait(t)
		end,
		cancel = function(thread)
			S:cancel(thread)
		end,
	}
	local function log(kind)
		return function(...)
			local parts = {}
			for index = 1, select("#", ...) do
				parts[index] = tostring((select(index, ...)))
			end
			table.insert(R.logs, { kind = kind, side = S.side, at = S.now, text = table.concat(parts, " ") })
			if options.echo then
				print(`[{string.format("%7.1f", S.now)}] {S.side} {kind}: {table.concat(parts, " ")}`)
			end
		end
	end
	local tweenInfoMeta = {}
	local TweenInfo = {
		new = function(time, style, direction, count, reverses, delay)
			return {
				__kind = "TweenInfo",
				Time = time or 1,
				EasingStyle = style or Enum.EasingStyle.Quad,
				EasingDirection = direction or Enum.EasingDirection.Out,
				RepeatCount = count or 0,
				Reverses = reverses == true,
				DelayTime = delay or 0,
			}
		end,
	}
	local _ = tweenInfoMeta
	local caches = { server = {}, client = {} }
	local env
	local playerModule = {
		GetControls = function()
			return {
				Enable = function() end,
				Disable = function() end,
				GetMoveVector = function()
					return R.moveVector or Vector3.zero
				end,
			}
		end,
	}
	local function requireModule(module)
		assert(
			typeofI(module) == "Instance" and module:IsA("ModuleScript"),
			`require expects a ModuleScript, got {module}`
		)
		if module.Name == "PlayerModule" then
			return playerModule
		end
		local cache = caches[S.side]
		if cache[module] == nil then
			cache[module] = "loading"
			local result = R.run(module)
			assert(result ~= nil, `{module:GetFullName()} returned nothing`)
			cache[module] = result
		end
		assert(cache[module] ~= "loading", `cyclic require of {module:GetFullName()}`)
		return cache[module]
	end
	R.require = function(side, module)
		local previous = S.side
		S.side = side
		local result = requireModule(module)
		S.side = previous
		return result
	end
	local compiled = {}
	function R.run(script)
		local bytecode = compiled[script]
		if not bytecode then
			bytecode = luau.compile(script.Source, { optimizationLevel = 1, debugLevel = 1 })
			compiled[script] = bytecode
		end
		local chunk = luau.load(bytecode, {
			debugName = script:GetFullName(),
			environment = setmetatable({ script = script }, { __index = env }),
			injectGlobals = false,
			codegenEnabled = true,
		})
		return chunk()
	end
	env = {
		game = game,
		workspace = workspace,
		task = task,
		require = requireModule,
		Instance = { new = I.new },
		TweenInfo = TweenInfo,
		Random = Loader.Random,
		typeof = I.typeof,
		type = I.type,
		print = log("print"),
		warn = log("warn"),
		RaycastParams = {
			new = function()
				return {
					__kind = "RaycastParams",
					FilterDescendantsInstances = {},
					FilterType = Enum.RaycastFilterType.Exclude,
					IgnoreWater = false,
					RespectCanCollide = false,
					CollisionGroup = "Default",
				}
			end,
		},
		OverlapParams = {
			new = function()
				return { __kind = "OverlapParams" }
			end,
		},
		os = {
			clock = function()
				return S.now
			end,
			time = function()
				return 1767000000 + math.floor(S.now)
			end,
			date = os.date,
		},
		time = function()
			return S.now
		end,
		tick = function()
			return 1767000000 + S.now
		end,
		math = math,
		table = table,
		string = string,
		utf8 = utf8,
		buffer = buffer,
		coroutine = coroutine,
		debug = debug,
		bit32 = bit32,
		pcall = pcall,
		xpcall = xpcall,
		error = error,
		assert = assert,
		select = select,
		next = next,
		pairs = pairs,
		ipairs = ipairs,
		tostring = tostring,
		tonumber = tonumber,
		setmetatable = setmetatable,
		getmetatable = getmetatable,
		rawget = rawget,
		rawset = rawset,
		unpack = table.unpack,
		_G = {},
	}
	for name, value in roblox do
		if env[name] == nil and name ~= "Instance" and type(value) ~= "function" then
			env[name] = value
		end
	end
	env.Content = makeMeshes(R, I, S)
	R.env = env

	-------------------------------------------------------------- التشغيل
	function R.startServer()
		S:spawnAs("server", function()
			R.run(service("ServerScriptService"):FindFirstChild("Server"):FindFirstChildOfClass("Script"))
		end)
	end
	function R.join(name, userId)
		local player = I.new("Player")
		local props = rawget(player, "_props")
		props.Name, props.UserId, props.DisplayName = name or "Tester", userId or 1, name or "Tester"
		R.player = player
		I.setParent(I.new("PlayerGui"), player)
		local scripts = I.new("PlayerScripts")
		I.setParent(scripts, player)
		local module = I.new("ModuleScript")
		module.Name = "PlayerModule"
		I.setParent(module, scripts)
		I.setParent(player, players)
		players.PlayerAdded:Fire(player)
		if options.client ~= false then
			local source = service("StarterPlayer"):FindFirstChildOfClass("StarterPlayerScripts")
			for _, child in source:GetChildren() do
				I.setParent(child:Clone(), scripts)
			end
			caches.client = {}
			S:delay(0.3, function()
				S:spawnAs("client", function()
					R.run(scripts:FindFirstChild("Client"):FindFirstChildOfClass("LocalScript"))
				end)
			end)
		end
		return player
	end
	function R.leave()
		local player = R.player
		if not player or not player.Parent then
			return
		end
		players.PlayerRemoving:Fire(player)
		S:flush()
		local character = player.Character
		if character then
			unseat(character:FindFirstChildOfClass("Humanoid"))
			character:Destroy()
		end
		I.setParent(player, nil)
		table.clear(bound)
		local render = rawget(runService, "_signals")
		for _, signal in render do
			for connection in signal.listeners do
				if connection.side == "client" then
					connection:Disconnect()
				end
			end
		end
	end

	-- وقت كل نظام حسب ملفه (نسبي فقط: المحاكي أبطأ من المحرك بكثير).
	R.profile = {}
	local function timed(fn, began)
		if not fn then
			return
		end
		local source, line = debug.info(fn, "sl")
		source = `{source}:{line}`
		R.profile[source] = (R.profile[source] or 0) + os.clock() - began
	end
	I.onHandler = timed
	S.onThread = timed

	local frame = 0
	-- يتقدم بالزمن الافتراضي. rate: إطارات في الثانية للمحاكاة.
	function R.step(seconds)
		local dt = 1 / (options.rate or 10)
		local target = S.now + seconds
		while S.now < target - 1e-6 do
			frame += 1
			S:advance(S.now + dt)
			stepWalkers(dt)
			runService.PreSimulation:FireNow(dt)
			runService.Heartbeat:FireNow(dt)
			if #bound > 0 then
				local began = os.clock()
				for _, item in table.clone(bound) do
					local t = os.clock()
					S:spawnAs("client", item.fn, dt)
					timed(item.fn, t)
				end
				S.cpu.client += os.clock() - began
			end
			runService.RenderStepped:FireNow(dt)
			S:flush()
			if R.onStep then
				R.onStep(dt)
			end
		end
	end
	function R.waitFor(condition, limit, what)
		local deadline = S.now + (limit or 60)
		while S.now < deadline do
			local value = condition()
			if value then
				return value
			end
			R.step(0.2)
		end
		error(`timed out after {limit or 60}s waiting for {what or "condition"}`, 2)
	end
	function R.warnings()
		local list = {}
		for _, entry in R.logs do
			if entry.kind == "warn" then
				table.insert(list, entry)
			end
		end
		return list
	end
	local _p = process
	return R
end

return Runtime
