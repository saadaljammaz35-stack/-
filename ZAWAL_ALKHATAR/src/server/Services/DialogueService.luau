--!strict
-- الحوار المتفرع: الخادم يمشي على العقد ويطبق الأثر، والعميل يعرض السطر والخيارات.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Conditions = require(ReplicatedStorage.Shared.Utilities.Conditions)
local Guard = require(script.Parent.Parent.Systems.Guard)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)

local DialogueService = {
	Name = "DialogueService",
	Dependencies = {
		"DataService",
		"RelationshipService",
		"EconomyService",
		"InventoryService",
		"PlayerService",
	},
}

function DialogueService.Init(self: any, context: any)
	local services = context.Services
	self.Data, self.Relations, self.Economy, self.Inventory, self.Players =
		services.DataService,
		services.RelationshipService,
		services.EconomyService,
		services.InventoryService,
		services.PlayerService
	self.Finished = Signal.new() -- (player, id)
	self.Library = {} :: { [string]: any }
	self._active = {} :: { [Player]: any }
	for _, module in (ReplicatedStorage.Shared.Localization :: any).Dialogues:GetChildren() do
		for id, dialogue in (require :: any)(module) do
			assert(not self.Library[id], `duplicate dialogue {id}`)
			assert(dialogue.nodes[dialogue.start], `dialogue {id} has no start node`)
			self.Library[id] = dialogue
		end
	end
end

function DialogueService.Start(self: any)
	Guard.connect("DialogueAdvance", 8, 12, function(player, token)
		local active = self._active[player]
		if active and active.token == token and not active.options then
			active.input:Fire(0)
		end
	end)
	Guard.connect("DialogueChoose", 6, 8, function(player, token, index)
		local active = self._active[player]
		if
			active
			and active.token == token
			and active.options
			and type(index) == "number"
			and active.options[index]
		then
			active.input:Fire(index)
		end
	end)
	self.Players.Leaving:Connect(function(player)
		local active = self._active[player]
		if active then
			active.cancelled = true
			active.input:Fire(0)
		end
	end)
end

function DialogueService.IsActive(self: any, player: Player): boolean
	return self._active[player] ~= nil
end

function DialogueService.Effect(self: any, player: Player, effect: any)
	local profile = self.Data:Get(player)
	if effect.flag then
		if effect.add then
			profile.story.flags[effect.flag] = (tonumber(profile.story.flags[effect.flag]) or 0) + effect.add
		else
			profile.story.flags[effect.flag] = if effect.value == nil then true else effect.value
		end
	elseif effect.relation then
		self.Relations:Change(player, effect.relation, effect.delta, effect.memory)
	elseif effect.item then
		self.Inventory:Add(player, effect.item)
	elseif effect.reward then
		self.Economy:Reward(player, effect.reward)
	else
		error("unknown dialogue effect")
	end
	self.Data:Touch(player)
end

-- ينتظر حتى ينتهي الحوار. يعيد true إذا اكتمل.
function DialogueService.Play(self: any, player: Player, id: string, speakerPart: Instance?): boolean
	local dialogue = self.Library[id]
	assert(dialogue, `unknown dialogue {id}`)
	if self._active[player] then
		return false
	end
	local active = { id = id, token = 0, input = Signal.new(), options = nil :: any, cancelled = false }
	self._active[player] = active
	local profile = self.Data:Get(player)
	local key: string? = dialogue.start
	local ok, message = pcall(function()
		while key and not active.cancelled do
			local node = dialogue.nodes[key]
			assert(node, `dialogue {id}: missing node {key}`)
			if node.when and not Conditions.check(node.when, profile) then
				key = node.otherwise
				continue
			end
			for _, effect in node.effects or {} do
				self:Effect(player, effect)
			end
			local visible, texts = {}, {}
			for _, option in node.options or {} do
				if Conditions.check(option.condition, profile) then
					table.insert(visible, option)
					table.insert(texts, option.text)
				end
			end
			active.token += 1
			active.options = if #visible > 0 then visible else nil
			Net.Event("DialogueShow"):FireClient(player, {
				token = active.token,
				speaker = node.speaker,
				text = node.text,
				options = texts,
				key = `{id}.{key}`,
				source = speakerPart,
			})
			local seconds = 3.5 + utf8.len(node.text) :: number * 0.09
			local token = active.token
			if not active.options then
				-- يكمل تلقائيًا إذا لم يضغط اللاعب.
				task.delay(seconds, function()
					if active.token == token then
						active.input:Fire(0)
					end
				end)
			end
			local choice = active.input:Wait()
			if active.cancelled then
				break
			end
			active.token += 1
			if choice > 0 then
				local option: any = visible[choice]
				for _, effect in option.effects or {} do
					self:Effect(player, effect)
				end
				key = option.next
			else
				key = node.next
			end
		end
	end)
	self._active[player] = nil
	if player.Parent then
		Net.Event("DialogueClose"):FireClient(player)
	end
	if not ok then
		error(message, 0)
	end
	if not active.cancelled then
		self.Finished:Fire(player, id)
	end
	return not active.cancelled
end

return DialogueService
