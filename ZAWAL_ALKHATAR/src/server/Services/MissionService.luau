--!strict
-- الأهداف: يتابع هدف القصة وهدف المهمة الجانبية، ويحدد الإنجاز من أحداث الخادم فقط.
local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Net = require(ReplicatedStorage.Shared.Network.Net)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local Spots = require(ReplicatedStorage.Shared.Utilities.Spots)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)

local MissionService = {
	Name = "MissionService",
	Dependencies = {
		"DataService",
		"PlayerService",
		"InteractionService",
		"NPCService",
		"VehicleService",
		"WorldStateService",
		"EmergencyService",
		"TimeService",
		"InventoryService",
	},
}

export type Objective = {
	id: string,
	text: string,
	kind: string,
	spot: string?,
	radius: number?,
	vehicle: boolean?,
	interact: { string }?,
	action: string?,
	npc: string?,
	dialogue: string?,
	people: { any }?,
	item: string?,
	hour: number?,
	count: number?,
	hint: string?,
}

local Kinds: { [string]: any } = {}

function MissionService.Init(self: any, context: any)
	local services = context.Services
	self.Data, self.Players, self.Interaction, self.NPCs, self.Vehicles =
		services.DataService,
		services.PlayerService,
		services.InteractionService,
		services.NPCService,
		services.VehicleService
	self.World, self.Emergency, self.Time, self.Inventory =
		services.WorldStateService, services.EmergencyService, services.TimeService, services.InventoryService
	self.Completed = Signal.new() -- (player, objectiveId, slot)
	self.Jobs = {} :: { [Player]: { [string]: any } }
end

function MissionService.Start(self: any)
	self.Interaction:Register("RepairPower", function(player, box)
		if not box:GetAttribute("Broken") then
			self.Data:Notify(player, "اللوحة شغالة")
			return false
		end
		return self.World:RepairPower(player, box)
	end)
	self.Interaction:Register("Rescue", function(player, model)
		self:_each(player, function(job)
			if job.objective.kind == "rescue" and job.people[model:GetAttribute("NpcId")] == false then
				job.people[model:GetAttribute("NpcId")] = true
				model:RemoveTag(Tags.Interactable)
				self.NPCs:Hold(
					model:GetAttribute("NpcId"),
					job.objective.spot or "ClinicFront",
					"Helping",
					{ walk = true, run = true }
				)
				self:_advance(job, 1)
			end
		end)
	end)
	self.Interaction.Interacted:Connect(function(player, action, id)
		self:_each(player, function(job)
			local o = job.objective
			if
				o.kind == "interact"
				and ((o.action and o.action == action) or (id and o.interact and table.find(o.interact, id)))
			then
				self:_advance(job, 1)
			end
		end)
	end)
	self.NPCs.Talked:Connect(function(player, npc)
		self:_each(player, function(job)
			if job.objective.kind == "talk" and job.objective.npc == npc then
				self:_advance(job, 1)
			end
		end)
	end)
	self.World.PowerRepaired:Connect(function(player)
		self:_each(player, function(job)
			if job.objective.kind == "repair" then
				self:_advance(job, 1)
			end
		end)
	end)
	self.Players.Leaving:Connect(function(player)
		for _, job in self.Jobs[player] or {} do
			job.cancelled = true
			job.done:Fire()
		end
		self.Jobs[player] = nil
	end)
	task.spawn(function()
		while true do
			task.wait(0.4)
			for player, jobs in self.Jobs do
				for _, job in jobs do
					self:_poll(player, job)
				end
			end
		end
	end)
end

function MissionService._each(self: any, player: Player, fn: (any) -> ())
	for _, job in table.clone(self.Jobs[player] or {}) do
		fn(job)
	end
end

function MissionService._marker(self: any, player: Player, job: any): Vector3?
	local o = job.objective
	if o.kind == "talk" then
		return self.NPCs:Position(o.npc)
	elseif o.interact then
		local best, bestDistance = nil, math.huge
		local here = self.Players:Position(player) or Vector3.zero
		for _, id in o.interact do
			local instance = self.World:Find(id)
			if instance then
				local position = self.Interaction.PositionOf(instance)
				if (position - here).Magnitude < bestDistance then
					best, bestDistance = position, (position - here).Magnitude
				end
			end
		end
		return best
	elseif o.kind == "repair" then
		for _, box in CollectionService:GetTagged(Tags.PowerBox) do
			if box:GetAttribute("Broken") then
				return (box :: BasePart).Position
			end
		end
	elseif o.kind == "rescue" then
		for id, rescued in job.people do
			if not rescued then
				return self.NPCs:Position(id)
			end
		end
	end
	return if o.spot then Spots.Get(o.spot).Position else nil
end

function MissionService._send(self: any, job: any, done: boolean?)
	local o = job.objective
	Net.Event("ObjectiveUpdate"):FireClient(job.player, {
		slot = job.slot,
		id = o.id,
		text = o.text,
		hint = o.hint,
		progress = job.progress,
		total = job.total,
		position = job.marker,
		done = done == true,
		cancelled = job.cancelled == true,
	})
end

function MissionService._advance(self: any, job: any, amount: number)
	if job.finished then
		return
	end
	job.progress = math.min(job.total, job.progress + amount)
	if job.progress >= job.total then
		job.finished = true
		self:_send(job, true)
		job.done:Fire()
	else
		job.marker = self:_marker(job.player, job)
		self:_send(job)
	end
end

function Kinds.reach(self: any, player: Player, job: any): boolean
	local o = job.objective
	local position = self.Players:Position(player)
	if not position or (o.vehicle and not self.Vehicles:IsDriving(player)) then
		return false
	end
	local offset = position - Spots.Get(o.spot).Position
	return math.abs(offset.Y) < 14 and (offset * Vector3.new(1, 0, 1)).Magnitude < (o.radius or 12)
end

function Kinds.enter(self: any, player: Player): boolean
	return self.Vehicles:IsDriving(player)
end

function Kinds.outfit(self: any, player: Player, job: any): boolean
	return self.Data:Get(player).outfit == job.objective.item
end

function Kinds.time(self: any, _player: Player, job: any): boolean
	return self.Time:Total() >= job.due
end

function Kinds.item(self: any, player: Player, job: any): boolean
	return self.Inventory:Has(player, job.objective.item)
end

function MissionService._poll(self: any, player: Player, job: any)
	if job.finished or job.cancelled then
		return
	end
	local check = Kinds[job.objective.kind]
	if check and check(self, player, job) then
		self:_advance(job, 1)
		return
	end
	local marker = self:_marker(player, job)
	if marker and (not job.marker or (marker - job.marker).Magnitude > 2) then
		job.marker = marker
		self:_send(job)
	end
end

-- ينتظر حتى يكتمل الهدف. يعيد false إذا أُلغي.
function MissionService.Run(self: any, player: Player, objective: Objective, slot: string?): boolean
	local where = slot or "story"
	local job = {
		player = player,
		slot = where,
		objective = objective,
		progress = 0,
		total = objective.count or 1,
		done = Signal.new(),
		finished = false,
		cancelled = false,
		marker = nil :: Vector3?,
		people = {} :: { [string]: boolean },
		due = 0,
	}
	self.Jobs[player] = self.Jobs[player] or {}
	assert(not self.Jobs[player][where], `objective slot {where} is busy`)
	self.Jobs[player][where] = job
	if objective.interact then
		self.Interaction.Expected[player] = self.Interaction.Expected[player] or {}
		for _, id in objective.interact do
			self.Interaction.Expected[player][id] = true
		end
	elseif objective.kind == "talk" and objective.dialogue then
		self.NPCs.Overrides[objective.npc :: string] = objective.dialogue
	elseif objective.kind == "repair" then
		job.total = math.max(1, self.World:BrokenCount(self.Data:Get(player)))
	elseif objective.kind == "time" then
		job.due = self.Time:Total() + ((objective.hour :: number) - self.Time.Hour) % 24
	elseif objective.kind == "rescue" then
		job.total = #(objective.people :: { any })
		for index, person in objective.people :: { any } do
			local id = `rescue_{index}`
			job.people[id] = false
			local agent = self.NPCs:Cast(
				id,
				person.person,
				person.spot,
				"Sitting",
				{ offset = Vector3.new(person.x or 0, 0, person.z or 0) }
			)
			agent.keepTag = { action = "Rescue", prompt = "ساعده يوصل المستوصف" }
			self.NPCs:Tag(agent)
		end
	end
	job.marker = self:_marker(player, job)
	self:_send(job)
	if objective.kind == "repair" and self.World:BrokenCount(self.Data:Get(player)) == 0 then
		self:_advance(job, 1)
	end
	if not job.finished then
		job.done:Wait()
	end
	if self.Jobs[player] then
		self.Jobs[player][where] = nil
	end
	if objective.interact and self.Interaction.Expected[player] then
		for _, id in objective.interact do
			self.Interaction.Expected[player][id] = nil
		end
	end
	if objective.kind == "talk" and objective.npc then
		self.NPCs.Overrides[objective.npc] = nil
	end
	if objective.kind == "rescue" then
		task.delay(12, function()
			for id in job.people do
				self.NPCs:Uncast(id)
			end
		end)
	end
	if job.finished then
		self.Completed:Fire(player, objective.id, where)
	end
	return job.finished
end

function MissionService.Cancel(self: any, player: Player, slot: string)
	local job = self.Jobs[player] and self.Jobs[player][slot]
	if job and not job.finished then
		job.cancelled = true
		self:_send(job)
		job.done:Fire()
	end
end

return MissionService
