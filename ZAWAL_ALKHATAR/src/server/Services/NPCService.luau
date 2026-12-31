--!strict
-- سكان الحي: جدول يومي، مشي على الأرصفة الحقيقية، كلام، ذاكرة، وردة فعل للطوارئ.
-- البعيد بيانات فقط، والقريب نموذج R15 كامل. لا يوجد حساب مسار إلا عند تغيير الوجهة.
local CollectionService = game:GetService("CollectionService")
local PathfindingService = game:GetService("PathfindingService")
local PhysicsService = game:GetService("PhysicsService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerStorage = game:GetService("ServerStorage")

local EmergencyConfig = require(ReplicatedStorage.Shared.Config.EmergencyConfig)
local Log = require(ReplicatedStorage.Shared.Utilities.Log)
local MapData = require(ReplicatedStorage.Shared.Config.MapData)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local NPCConfig = require(ReplicatedStorage.Shared.Config.NPCConfig)
local NPCStates = require(ReplicatedStorage.Shared.Constants.NPCStates)
local CharacterGenerator = require(ReplicatedStorage.WorldGen.Characters.CharacterGenerator)
local RanksConfig = require(ReplicatedStorage.Shared.Config.RanksConfig)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local Spots = require(ReplicatedStorage.Shared.Utilities.Spots)
local StateMachine = require(ReplicatedStorage.Shared.Utilities.StateMachine)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)
local WalkGraph = require(ReplicatedStorage.Shared.Utilities.WalkGraph)

local ELBOW_ROOM = 2.8 -- المسافة بين اثنين عند نفس النقطة
local BEDS = { MotherBed = true, ReemBed = true, ClinicPatient = true }

local NPCService = {
	Name = "NPCService",
	Dependencies = {
		"PlayerService",
		"TimeService",
		"InteractionService",
		"DialogueService",
		"EmergencyService",
		"RelationshipService",
		"WorldStateService",
	},
}

local INDOOR_REACH = 170 -- أقرب من هذا نجرب PathfindingService، وأبعد نستخدم أرصفة الحي

local function allTransitions(): { [string]: { string } }
	local map = {}
	for _, from in NPCStates :: any do
		map[from] = {}
		for _, to in NPCStates :: any do
			if to ~= from then
				table.insert(map[from], to)
			end
		end
	end
	-- النائم يصحى أول، والسائق يوقف أول.
	map.Sleeping = { "Idle", "Reacting" }
	map.Driving = { "Idle", "Reacting" }
	return map
end
local TRANSITIONS = allTransitions()

function NPCService.Init(self: any, context: any)
	local services = context.Services
	self.Players, self.Time, self.Interaction =
		services.PlayerService, services.TimeService, services.InteractionService
	self.Dialogue, self.Emergency, self.Relations, self.World =
		services.DialogueService,
		services.EmergencyService,
		services.RelationshipService,
		services.WorldStateService
	self.Talked = Signal.new() -- (player, npcId)
	self.Arrived = Signal.new() -- (npcId, spot)
	self.Agents = {} :: { [string]: any }
	self.Overrides = {} :: { [string]: string } -- حوار القصة بدل الحوار اليومي
	self._folder = Instance.new("Folder")
	self._folder.Name = "NPCs"
	self._folder.Parent = workspace
	self._walk = WalkGraph.build(MapData.Roads, MapData.RoadClasses)
	PhysicsService:RegisterCollisionGroup("NPC")
	PhysicsService:RegisterCollisionGroup("Door")
	PhysicsService:CollisionGroupSetCollidable("NPC", "Door", false)
	PhysicsService:CollisionGroupSetCollidable("NPC", "NPC", false)
end

function NPCService.Start(self: any)
	self._doors = {}
	for _, door in CollectionService:GetTagged(Tags.Mover) do
		if door:GetAttribute("Mover") == "Hinge" and door:IsA("Model") and door.PrimaryPart then
			(door.PrimaryPart :: BasePart).CollisionGroup = "Door"
			table.insert(self._doors, door)
			local pass = Instance.new("PathfindingModifier")
			pass.PassThrough = true
			pass.Parent = door.PrimaryPart
		end
	end
	for id, person in NPCConfig.People do
		if not person.story then
			self:_agent(id, id, person)
		end
	end
	self.Interaction:Register("Talk", function(player, model)
		return self:Talk(player, model:GetAttribute("NpcId"))
	end)
	self.Emergency.Changed:Connect(function(state)
		self:_react((EmergencyConfig.Profile :: any)[state].npcReact, state)
	end)
	task.spawn(function()
		while true do
			task.wait(NPCConfig.ThinkSeconds)
			for _, agent in table.clone(self.Agents) do
				local ok, message = pcall(self._think, self, agent)
				if not ok then
					Log.warn("NPC", `{agent.id}: {message}`)
				end
			end
		end
	end)
	task.spawn(function()
		while true do
			task.wait(0.2)
			for _, agent in self.Agents do
				if agent.path and agent.model then
					self:_follow(agent)
				end
			end
		end
	end)
end

function NPCService._agent(self: any, id: string, personId: string, person: any): any
	local agent = {
		id = id,
		personId = personId,
		person = person,
		machine = StateMachine.new({ initial = "Idle", transitions = TRANSITIONS }),
		position = Vector3.new(0, -1000, 0),
		facing = CFrame.identity,
		spot = nil :: string?,
		model = nil :: any,
		path = nil :: any,
		waypoint = 1,
		hold = nil :: any,
		outfit = person.look.outfit,
		mood = "عادي",
		cast = false,
		run = false,
		stuck = 0,
		talking = false,
	}
	agent.machine.Changed:Connect(function(state)
		if agent.model then
			agent.model:SetAttribute("NPCState", state)
		end
	end)
	self.Agents[id] = agent
	return agent
end

-- الموعد الحالي من الجدول.
function NPCService.SlotFor(self: any, person: any, hour: number): { any }?
	local current = person.schedule[#person.schedule]
	for _, slot in person.schedule do
		if slot[1] <= hour then
			current = slot
		end
	end
	return current
end

-- مكان الوقوف عند النقطة. إذا سبقه أحد ياخذ المكان اللي جنبه، والقصة لها الأولوية في النص.
function NPCService._frame(self: any, agent: any, spot: string): CFrame
	local center = Spots.Upright(spot)
	local scale = agent.person.look.scale or 1
	if agent.formation then
		return center * CFrame.new(0, -3 + 3 * scale, 0)
	end
	local taken: { [number]: any } = {}
	for _, other in self.Agents do
		if other ~= agent and other.spot == spot and other.place and not other.formation then
			taken[other.place] = other
		end
	end
	local params = RaycastParams.new()
	params.FilterType = Enum.RaycastFilterType.Exclude
	params.FilterDescendantsInstances = { self._folder }
	params.RespectCanCollide = true
	local place, shift = 0, 0
	for index = 0, 6 do
		local side = (if index % 2 == 1 then 1 else -1) * math.ceil(index / 2)
		local reach = center.RightVector * (side * ELBOW_ROOM + math.sign(side) * 1.2)
		local mine = not taken[index] or (agent.hold and not taken[index].hold)
		if mine and (side == 0 or not workspace:Raycast(center.Position, reach, params)) then
			place, shift = index, side * ELBOW_ROOM
			break
		end
	end
	agent.place = place
	local other = taken[place]
	if other and agent.hold and not other.hold and not other.path then
		other.place = nil
		self:_place(other, spot)
	end
	return center * CFrame.new(shift, -3 + 3 * scale, 0)
end

-- يفك التثبيت ويبقي الحركة عند الخادم (الملكية لا تُضبط إلا على جسم غير مثبت).
local function release(model: Model)
	local root = model.PrimaryPart :: BasePart
	root.Anchored = false
	root:SetNetworkOwner(nil)
end

function NPCService._setState(self: any, agent: any, state: string)
	if agent.machine.State ~= state then
		if not agent.machine:Can(state) then
			agent.machine:Go("Idle")
		end
		agent.machine:Go(state)
	end
end

function NPCService._nearestPlayer(self: any, position: Vector3): number
	local best = math.huge
	for player in self.Players.Data.Profiles do
		local at = self.Players:Position(player)
		if at then
			best = math.min(best, (at - position).Magnitude)
		end
	end
	return best
end

function NPCService._think(self: any, agent: any)
	if agent.talking then
		return
	end
	local spot, state
	if agent.hold then
		spot, state = agent.hold.spot, agent.hold.state
	elseif agent.sheltering then
		spot, state = agent.sheltering, "Reacting"
	else
		local slot = self:SlotFor(agent.person, self.Time.Hour)
		if not slot then
			return
		end
		spot, state = slot[2], slot[3]
	end
	agent.goalState = state
	if spot ~= agent.spot then
		self:_goTo(agent, spot)
	elseif not agent.path then
		self:_setState(agent, state)
	end
	self:_mood(agent)
	self:_presence(agent)
end

function NPCService._mood(self: any, agent: any)
	local emergency = (EmergencyConfig.Profile :: any)[self.Emergency:State()].npcReact
	local hour = self.Time.Hour
	agent.mood = if emergency
		then "قلق"
		elseif agent.machine.State == "Working" then "مشغول"
		elseif hour >= 16 and hour < 21 then "رايق"
		else "عادي"
	if agent.model then
		agent.model:SetAttribute("Mood", agent.mood)
	end
end

-- الظهور والاختفاء حسب المسافة. النائم في مكان عام لا يظهر.
function NPCService._presence(self: any, agent: any)
	local distance = self:_nearestPlayer(agent.position)
	-- إذا لعبت القصة دور هذا الشخص في مشهد، تختفي نسخته اليومية.
	local doubled = false
	if not agent.cast then
		for _, other in self.Agents do
			doubled = doubled or (other.cast and other.personId == agent.id)
		end
	end
	local hidden = doubled or agent.machine.State == "Sleeping" and not BEDS[agent.spot]
	if agent.model and (distance > NPCConfig.SpawnDistance + 40 or hidden) then
		agent.model:Destroy()
		agent.model = nil
	elseif not agent.model and distance < NPCConfig.SpawnDistance and not hidden then
		self:_spawn(agent)
	end
end

function NPCService._spawn(self: any, agent: any)
	local template = ServerStorage.CharacterTemplates:FindFirstChild(agent.personId)
	assert(template, `no character template for {agent.personId}`)
	local model = template:Clone() :: Model
	model.Name = agent.person.name
	model:SetAttribute("NpcId", agent.id)
	model:SetAttribute("DisplayName", agent.person.name)
	model:SetAttribute("NPCState", agent.machine.State)
	model:SetAttribute("Mood", agent.mood)
	if agent.outfit ~= agent.person.look.outfit or agent.rank then
		CharacterGenerator.applyOutfit(model, agent.outfit, {
			accent = agent.person.look.accent,
			chevrons = agent.rank and RanksConfig[agent.rank].chevrons or 2,
		})
	end
	for _, part in model:GetDescendants() do
		if part:IsA("BasePart") then
			part.CollisionGroup = "NPC"
		end
	end
	local root = model.PrimaryPart :: BasePart
	root.Anchored = true
	model:PivotTo(CFrame.new(agent.position) * agent.facing.Rotation)
	if not agent.silent and (agent.person.dialogue or self.Overrides[agent.id]) then
		model:SetAttribute("Action", "Talk")
		model:SetAttribute("Prompt", `كلّم {agent.person.name}`)
		model:SetAttribute("Range", 9)
		model:AddTag(Tags.Interactable)
	end
	model:AddTag(Tags.NPC)
	model.Parent = self._folder
	agent.model = model
	self:Tag(agent)
	local humanoid = model:FindFirstChildOfClass("Humanoid") :: Humanoid
	humanoid.WalkSpeed = NPCConfig.WalkSpeed
	humanoid:SetStateEnabled(Enum.HumanoidStateType.Climbing, false)
	humanoid:SetStateEnabled(Enum.HumanoidStateType.Swimming, false)
	agent.model = model
end

function NPCService._place(self: any, agent: any, spot: string)
	local frame = self:_frame(agent, spot)
	agent.position, agent.facing, agent.path, agent.stuck = frame.Position, frame, nil, 0
	if agent.model then
		local root = agent.model.PrimaryPart
		root.Anchored = true
		agent.model:PivotTo(frame)
	end
	self:_setState(agent, agent.goalState or "Idle")
	self.Arrived:Fire(agent.id, spot)
end

function NPCService._goTo(self: any, agent: any, spot: string)
	local first = agent.spot == nil
	agent.spot = spot
	local target = self:_frame(agent, spot).Position
	local distance = (target - agent.position).Magnitude
	local near = math.min(self:_nearestPlayer(agent.position), self:_nearestPlayer(target))
		< NPCConfig.NearDistance
	if first or not near or distance > 2600 or distance < 2 then
		self:_place(agent, spot)
		return
	end
	local points: { Vector3 }? = nil
	if distance < INDOOR_REACH then
		local path = PathfindingService:CreatePath({
			AgentRadius = 1.5,
			AgentHeight = 5,
			AgentCanJump = false,
			WaypointSpacing = 8,
		})
		local ok = pcall(function()
			path:ComputeAsync(agent.position, target)
		end)
		if ok and path.Status == Enum.PathStatus.Success then
			points = {}
			for _, waypoint in path:GetWaypoints() do
				table.insert(points :: { Vector3 }, waypoint.Position)
			end
		end
	end
	if not points then
		if distance < INDOOR_REACH and math.abs(target.Y - agent.position.Y) > 6 then
			self:_place(agent, spot)
			return
		end
		points = WalkGraph.route(self._walk, agent.position, target, if #agent.id % 2 == 0 then 1 else -1)
	end
	agent.path, agent.waypoint, agent.stuck = points, 1, 0
	agent.lastPosition = agent.position
	self:_setState(agent, if agent.sheltering then "ReturningHome" else "Walking")
	if agent.model then
		release(agent.model)
		local humanoid = agent.model:FindFirstChildOfClass("Humanoid")
		humanoid.WalkSpeed = if agent.sheltering or agent.run then NPCConfig.RunSpeed else NPCConfig.WalkSpeed
	end
end

function NPCService._follow(self: any, agent: any)
	local root = agent.model.PrimaryPart :: BasePart
	local humanoid = agent.model:FindFirstChildOfClass("Humanoid") :: Humanoid
	agent.position = root.Position
	local target = agent.path[agent.waypoint]
	local offset = (target - root.Position) * Vector3.new(1, 0, 1)
	if offset.Magnitude < 3 then
		agent.waypoint += 1
		if agent.waypoint > #agent.path then
			local spot = agent.spot
			self:_place(agent, spot)
			return
		end
		target = agent.path[agent.waypoint]
	end
	humanoid:MoveTo(Vector3.new(target.X, root.Position.Y, target.Z))
	-- يفتح الباب أمامه ويقفله بعده.
	for _, door in self._doors do
		local at = door.WorldPivot.Position
		if
			math.abs(at.X - root.Position.X) < 6
			and math.abs(at.Z - root.Position.Z) < 6
			and math.abs(at.Y - root.Position.Y) < 6
			and door:GetAttribute("State") ~= "Open"
			and not door:GetAttribute("Locked")
		then
			door:SetAttribute("State", "Open")
			task.delay(2.5, function()
				door:SetAttribute("State", "Closed")
			end)
		end
	end
	-- عالق؟ ننقله للنقطة التالية بدل ما يدور في مكانه.
	if (root.Position - agent.lastPosition).Magnitude < 0.6 then
		agent.stuck += 1
		if agent.stuck > 15 then
			agent.stuck = 0
			agent.model:PivotTo(CFrame.new(target.X, target.Y + 2.9, target.Z))
		end
	else
		agent.stuck = 0
		agent.lastPosition = root.Position
	end
end

function NPCService.Talk(self: any, player: Player, id: string): boolean
	local agent = self.Agents[id]
	if not agent or not agent.model or agent.talking or self.Dialogue:IsActive(player) then
		return false
	end
	local dialogue = self.Overrides[id] or agent.person.dialogue
	if not dialogue then
		return false
	end
	agent.talking = true
	local previous = agent.machine.State
	local root = agent.model.PrimaryPart
	local before = root.CFrame
	root.Anchored = true
	local at = self.Players:Position(player)
	if at and previous ~= "Sitting" and previous ~= "Sleeping" then
		agent.model:PivotTo(CFrame.lookAt(root.Position, Vector3.new(at.X, root.Position.Y, at.Z)))
	end
	self:_setState(agent, "Talking")
	task.spawn(function()
		local ok, completed = pcall(function()
			return self.Dialogue:Play(player, dialogue, agent.model)
		end)
		agent.talking = false
		if agent.model then
			if agent.path then
				release(agent.model)
			else
				agent.model:PivotTo(before)
			end
		end
		self:_setState(agent, if agent.path then "Walking" else previous)
		if ok and completed then
			self.Relations:Remember(player, id, `talk:{dialogue}`)
			self.Talked:Fire(player, id)
		elseif not ok then
			warn(completed)
		end
	end)
	return true
end

-- مكالمة صادرة من جوال اللاعب لشخص يعرفه.
function NPCService.CallOut(self: any, player: Player, id: any)
	local agent = type(id) == "string" and self.Agents[id]
	if not agent or agent.cast or not agent.person.dialogue or self.Dialogue:IsActive(player) then
		return
	end
	if agent.machine.State == "Sleeping" or agent.talking then
		self.Players.Data:Notify(player, `{agent.person.name} ما رد. جرب وقت ثاني`)
		return
	end
	Net.Event("CallEvent"):FireClient(player, { state = "connected", from = agent.person.name })
	self.Dialogue:Play(player, agent.person.dialogue)
	if player.Parent then
		Net.Event("CallEvent"):FireClient(player, { state = "ended", from = agent.person.name })
	end
end

-- أمر تفاعل خاص بمشهد (إنقاذ، تسليم...).
function NPCService.Tag(self: any, agent: any)
	local keep = agent.keepTag
	if keep and agent.model then
		agent.model:SetAttribute("Action", keep.action)
		agent.model:SetAttribute("Prompt", keep.prompt)
		agent.model:SetAttribute("Range", 9)
		agent.model:AddTag(Tags.Interactable)
	end
end

-- القصة تثبت شخصية في مكان محدد حتى تطلقها.
function NPCService.Hold(
	self: any,
	id: string,
	spot: string,
	state: string?,
	options: { walk: boolean?, run: boolean?, outfit: string? }?
)
	local agent = self.Agents[id]
	assert(agent, `unknown npc {id}`)
	local o: any = options or {}
	agent.hold = { spot = spot, state = state or "Idle" }
	agent.goalState = agent.hold.state
	agent.run = o.run == true
	if o.outfit and o.outfit ~= agent.outfit then
		agent.outfit = o.outfit
		if agent.model then
			CharacterGenerator.applyOutfit(
				agent.model,
				o.outfit,
				{ accent = agent.person.look.accent, chevrons = 2 } :: any
			)
		end
	end
	if o.walk then
		self:_goTo(agent, spot)
	else
		agent.spot = spot
		self:_place(agent, spot)
		self:_presence(agent)
	end
end

function NPCService.Release(self: any, id: string)
	local agent = self.Agents[id]
	if agent then
		agent.hold, agent.run = nil, false
		agent.outfit = agent.person.look.outfit
	end
end

-- ممثلون للمشهد فقط: الأب، فهد الصغير، جنود الطابور، المصابون.
function NPCService.Cast(
	self: any,
	id: string,
	personId: string,
	spot: string,
	state: string?,
	options: { outfit: string?, rank: number?, silent: boolean?, offset: Vector3? }?
): any
	self:Uncast(id)
	local person = (NPCConfig.People :: any)[personId]
	assert(person, `unknown person {personId}`)
	local agent = self:_agent(id, personId, person)
	local o: any = options or {}
	agent.cast, agent.silent, agent.rank = true, o.silent ~= false, o.rank
	agent.outfit = o.outfit or person.look.outfit
	agent.hold = { spot = spot, state = state or "Idle" }
	agent.formation = o.offset ~= nil
	agent.goalState, agent.spot = agent.hold.state, spot
	self:_place(agent, spot)
	if o.offset then
		agent.position += agent.facing:VectorToWorldSpace(o.offset)
	end
	self:_presence(agent)
	return agent
end

function NPCService.Uncast(self: any, id: string)
	local agent = self.Agents[id]
	if agent and agent.cast then
		if agent.model then
			agent.model:Destroy()
		end
		self.Agents[id] = nil
	end
end

function NPCService.ClearCast(self: any)
	for id, agent in table.clone(self.Agents) do
		if agent.cast then
			self:Uncast(id)
		end
	end
end

function NPCService.Position(self: any, id: string): Vector3?
	local agent = self.Agents[id]
	return agent and agent.position
end

function NPCService._react(self: any, reacting: boolean, state: string)
	for _, agent in self.Agents do
		if not agent.cast and not agent.hold and not agent.person.soldier then
			if reacting and state ~= "RECOVERY" then
				local home = if agent.person.home ~= "" then agent.person.home else agent.spot
				agent.sheltering = home
				if agent.machine.State == "Sleeping" then
					self:_setState(agent, "Reacting")
				end
			else
				agent.sheltering = nil
			end
		end
	end
end

return NPCService
