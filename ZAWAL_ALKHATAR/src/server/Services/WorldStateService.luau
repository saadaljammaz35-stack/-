--!strict
-- حالة العالم: الأبواب، الكهرباء، المباني المتضررة. تُحفظ مع قصة صاحب السيرفر.
local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)

local WorldStateService = { Name = "WorldStateService", Dependencies = { "DataService", "PlayerService" } }

function WorldStateService.Init(self: any, context: any)
	self.Data = context.Services.DataService
	self.PowerRepaired = Signal.new()
	self._byId = {} :: { [string]: Instance }
	workspace:SetAttribute("Power", 1)
end

function WorldStateService.Start(self: any)
	for _, tag in { Tags.Interactable, Tags.Mover } do
		for _, instance in CollectionService:GetTagged(tag) do
			local id = instance:GetAttribute("InteractId")
			if id and instance:IsDescendantOf(workspace) then
				self._byId[id] = instance
			end
		end
	end
end

function WorldStateService.Find(self: any, id: string): Instance?
	return self._byId[id]
end

-- الباب المفتوح يُخزن كـState، والعميل يحركه. حالة أبواب البيت تُحفظ.
function WorldStateService.SetMover(self: any, instance: Instance, open: boolean)
	instance:SetAttribute("State", if open then "Open" else "Closed")
	local id = instance:GetAttribute("InteractId")
	if id then
		for _, profile in self.Data.Profiles do
			profile.homes.states[id] = if open then "Open" else nil
		end
	end
	if instance:IsA("Model") then
		for _, part in instance:GetDescendants() do
			if part:IsA("BasePart") and part.Name == "Panel" then
				part.CanCollide = not open
			end
		end
	end
end

function WorldStateService.SetLight(self: any, room: string, on: boolean)
	for _, light in CollectionService:GetTagged(Tags.HomeLight) do
		if light:GetAttribute("Room") == room then
			light:SetAttribute("On", on)
		end
	end
	for _, profile in self.Data.Profiles do
		profile.homes.states[`light_{room}`] = if on then "On" else "Off"
	end
end

function WorldStateService.IsLightOn(self: any, room: string): boolean
	for _, light in CollectionService:GetTagged(Tags.HomeLight) do
		if light:GetAttribute("Room") == room then
			return light:GetAttribute("On") ~= false
		end
	end
	return false
end

function WorldStateService.SetPower(self: any, level: number)
	workspace:SetAttribute("Power", math.clamp(level, 0, 1))
end

function WorldStateService.SetDamaged(self: any, profile: any, buildingId: string, damaged: boolean)
	profile.world.damaged[buildingId] = if damaged then true else nil
	for _, building in CollectionService:GetTagged(Tags.Damageable) do
		if building:GetAttribute("BuildingId") == buildingId then
			building:SetAttribute("Damaged", damaged)
		end
	end
end

function WorldStateService.BreakPower(self: any, profile: any, boxes: { string })
	for _, box in boxes do
		profile.world.brokenPower[box] = true
	end
	self:_powerBoxes(profile)
end

function WorldStateService._powerBoxes(self: any, profile: any)
	for _, box in CollectionService:GetTagged(Tags.PowerBox) do
		box:SetAttribute("Broken", profile.world.brokenPower[box:GetAttribute("PowerId")] == true)
	end
end

function WorldStateService.BrokenCount(self: any, profile: any): number
	local total = 0
	for _ in profile.world.brokenPower do
		total += 1
	end
	return total
end

function WorldStateService.RepairPower(self: any, player: Player, box: Instance): boolean
	local profile = self.Data:Get(player)
	local id = box:GetAttribute("PowerId")
	if not id or not profile.world.brokenPower[id] then
		return false
	end
	profile.world.brokenPower[id] = nil
	self:_powerBoxes(profile)
	local left = self:BrokenCount(profile)
	self:SetPower(math.max((workspace:GetAttribute("Power") or 0) :: any, 1 - left * 0.3))
	self.Data:Touch(player)
	self.PowerRepaired:Fire(player, id, left)
	return true
end

-- يعيد شكل العالم كما كان في الحفظ.
function WorldStateService.Restore(self: any, profile: any)
	for id, state in profile.homes.states do
		local instance = self._byId[id]
		if instance and instance:HasTag(Tags.Mover) then
			self:SetMover(instance, state == "Open")
		else
			local room = string.match(id, "^light_(.+)")
			if room then
				self:SetLight(room, state == "On")
			end
		end
	end
	for _, building in CollectionService:GetTagged(Tags.Damageable) do
		building:SetAttribute("Damaged", profile.world.damaged[building:GetAttribute("BuildingId")] == true)
	end
	self:_powerBoxes(profile)
end

return WorldStateService
