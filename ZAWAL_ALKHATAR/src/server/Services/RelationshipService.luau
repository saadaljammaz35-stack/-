--!strict
-- العلاقات والذاكرة: كل شخصية تتذكر أشياء محددة، والحوار يقرأها كشروط.
local RelationshipService = { Name = "RelationshipService", Dependencies = { "DataService" } }

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local NPCConfig = require(ReplicatedStorage.Shared.Config.NPCConfig)

function RelationshipService.Init(self: any, context: any)
	self.Data = context.Services.DataService
end

function RelationshipService.Get(self: any, player: Player, npc: string): number
	local profile = self.Data:Get(player)
	return profile and profile.relationships[npc] or 0
end

function RelationshipService.Change(self: any, player: Player, npc: string, delta: number, memory: string?)
	local person = (NPCConfig.People :: any)[npc]
	assert(person, `unknown npc {npc}`)
	local profile = self.Data:Get(player)
	profile.relationships[npc] =
		math.clamp((profile.relationships[npc] or person.relationship) + delta, 0, 100)
	if memory then
		self:Remember(player, npc, memory)
	end
	if math.abs(delta) >= 3 then
		self.Data:Notify(
			player,
			if delta > 0
				then `علاقتك مع {person.name} صارت أقوى`
				else `{person.name} شايل بخاطره عليك`,
			if delta > 0 then "good" else "bad"
		)
	end
	self.Data:Touch(player)
end

function RelationshipService.Remember(self: any, player: Player, npc: string, memory: string)
	local profile = self.Data:Get(player)
	local list = profile.memories[npc] or {}
	profile.memories[npc] = list
	if not table.find(list, memory) then
		table.insert(list, 1, memory)
		while #list > 12 do
			table.remove(list)
		end
	end
end

function RelationshipService.Remembers(self: any, player: Player, npc: string, memory: string): boolean
	local profile = self.Data:Get(player)
	return profile ~= nil and table.find(profile.memories[npc] or {}, memory) ~= nil
end

return RelationshipService
