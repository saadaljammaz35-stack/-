--!strict
-- نظام التفاعل الموحد: العميل يطلب، والخادم يتحقق من المسافة والقفل ثم ينفذ المعالج المسجل للأمر.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local GameConfig = require(ReplicatedStorage.Shared.Config.GameConfig)
local Guard = require(script.Parent.Parent.Systems.Guard)
local Log = require(ReplicatedStorage.Shared.Utilities.Log)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)

local InteractionService = {
	Name = "InteractionService",
	Dependencies = { "DataService", "PlayerService", "WorldStateService", "InventoryService" },
}

export type Handler = (player: Player, instance: Instance, payload: any?) -> boolean?

function InteractionService.Init(self: any, context: any)
	self.Data = context.Services.DataService
	self.Players = context.Services.PlayerService
	self.World = context.Services.WorldStateService
	self.Inventory = context.Services.InventoryService
	self.Interacted = Signal.new() -- (player, action, id, instance)
	self.Expected = {} :: { [Player]: { [string]: boolean } } -- عناصر القصة المطلوبة الآن
	self._handlers = {} :: { [string]: Handler }
	self._seats = {} :: { [Player]: Instance }
end

function InteractionService.Register(self: any, action: string, handler: Handler)
	assert(not self._handlers[action], `action {action} registered twice`)
	self._handlers[action] = handler
end

function InteractionService.Start(self: any)
	self:_builtin()
	Guard.connect("Interact", 8, 12, function(player, instance, payload)
		if typeof(instance) == "Instance" then
			self:Perform(player, instance, payload)
		end
	end)
end

local function positionOf(instance: Instance): Vector3
	if instance:IsA("Model") then
		return instance:GetBoundingBox().Position
	end
	return (instance :: BasePart).Position
end
InteractionService.PositionOf = positionOf

function InteractionService.Perform(
	self: any,
	player: Player,
	instance: Instance,
	payload: any?
): (boolean, string?)
	if not instance:HasTag(Tags.Interactable) or not instance:IsDescendantOf(workspace) then
		return false, "not interactable"
	end
	if not self.Data:Get(player) then
		return false, "no profile"
	end
	local root = self.Players:Root(player)
	local range: number = ((instance:GetAttribute("Range") or GameConfig.Interaction.Range) :: any)
		+ GameConfig.Interaction.ServerRangeSlack
	local size: number = if instance:IsA("Model")
		then instance:GetExtentsSize().Magnitude / 2
		else (instance :: BasePart).Size.Magnitude / 2
	if not root or (positionOf(instance) - root.Position).Magnitude > range + size then
		return false, "too far"
	end
	local id: any = instance:GetAttribute("InteractId") or instance:GetAttribute("LinkedId")
	local expected = id ~= nil and self.Expected[player] ~= nil and self.Expected[player][id] == true
	if instance:GetAttribute("StoryOnly") and not expected then
		self.Data:Notify(player, "مو وقتها الحين")
		return false, "story only"
	end
	local lock = instance:GetAttribute("Locked")
	if lock and not self.Inventory:Has(player, lock) then
		self.Data:Notify(player, instance:GetAttribute("LockedText") or "مقفل")
		return false, "locked"
	end
	local action = instance:GetAttribute("Action")
	local handler = self._handlers[action]
	if not handler then
		Log.warn("Interact", `no handler for {action} on {instance:GetFullName()}`)
		return false, "no handler"
	end
	if handler(player, instance, payload) == false then
		return false, "refused"
	end
	self.Interacted:Fire(player, action, id, instance)
	return true, nil
end

function InteractionService._builtin(self: any)
	local function toggle(_player: Player, instance: Instance)
		local target: any = instance
		local linked = instance:GetAttribute("LinkedId")
		if linked then
			target = self.World:Find(linked)
		end
		if target then
			self.World:SetMover(target, target:GetAttribute("State") ~= "Open")
		end
	end
	self:Register("OpenDoor", toggle)
	self:Register("OpenDrawer", toggle)
	self:Register("OpenGarage", toggle)
	self:Register("ToggleLight", function(_player, instance)
		local room = instance:GetAttribute("Room")
		self.World:SetLight(room, not self.World:IsLightOn(room))
	end)
	self:Register("TakeKeys", function(player, instance)
		local item = instance:GetAttribute("Item")
		if self.Inventory:Has(player, item) then
			self.Data:Notify(player, "المفاتيح معك")
			return
		end
		self.Inventory:Add(player, item)
		self.Data:Notify(player, `أخذت {self.Inventory.Names[item] or item}`, "good")
	end)
	self:Register("EatFood", function(player, instance)
		local meal = self.Inventory.Meals[instance:GetAttribute("Food")]
		if self.Data:Get(player).needs.hunger > 92 then
			self.Data:Notify(player, "شبعان، الحمد لله")
			return
		end
		self.Inventory:Feed(player, meal.hunger, meal.energy)
		self.Data:Notify(player, `بالعافية: {meal.name}`, "good")
	end)
	self:Register("DrinkCoffee", function(player)
		self.Inventory:Feed(player, self.Inventory.Meals.coffee.hunger, self.Inventory.Meals.coffee.energy)
		self.Data:Notify(player, "قهوة تعدل المزاج", "good")
	end)
	self:Register("WatchTV", function(_player, instance)
		instance:SetAttribute("On", not instance:GetAttribute("On"))
	end)
	self:Register("UsePhone", function(player, instance)
		local expected = self.Expected[player]
		if expected and expected[instance:GetAttribute("InteractId") :: any] then
			Net.Event("PhoneEvent"):FireClient(player, { kind = "alarm_off" })
			return
		end
		Net.Event("ShowPanel"):FireClient(player, { panel = "Phone" })
	end)
	self:Register("ChangeClothes", function(player, instance, payload)
		if payload == nil then
			Net.Event("ShowPanel"):FireClient(player, { panel = "Wardrobe", instance = instance })
			return
		end
		if payload == "military" or payload == "thobe" or payload == "sport" or payload == "sleep" then
			self.Players:SetOutfit(player, payload)
		end
	end)
	self:Register("Sit", function(player, instance)
		self:Sit(player, instance)
	end)
	self:Register("Rest", function(player)
		self.Inventory:Feed(player, 0, 30)
		self.Data:Notify(player, "ارتحت شوي", "good")
	end)
end

-- الجلوس: Seat مؤقت غير مرئي فوق الكرسي. القفز أو الحركة يقومان اللاعب.
function InteractionService.Sit(self: any, player: Player, instance: Instance)
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if not humanoid or humanoid.SeatPart then
		return
	end
	local part = if instance:IsA("Model")
		then (instance.PrimaryPart or instance:FindFirstChildWhichIsA("BasePart", true))
		else instance :: BasePart
	if not part then
		return
	end
	local face: any = instance:GetAttribute("FaceYaw")
	local base = CFrame.new(part.Position + Vector3.new(0, part.Size.Y / 2, 0))
		* part.CFrame.Rotation
		* CFrame.Angles(0, math.rad(face or 0), 0)
	local seat = Instance.new("Seat")
	seat.Name = "TemporarySeat"
	seat.Size = Vector3.new(1.6, 0.2, 1.6)
	seat.Transparency = 1
	seat.CanCollide = false
	seat.Anchored = true
	seat.CFrame = base
	seat.Parent = workspace
	seat:Sit(humanoid)
	self._seats[player] = seat
	seat:GetPropertyChangedSignal("Occupant"):Connect(function()
		if not seat.Occupant then
			seat:Destroy() -- يفصل الاتصال معه
		end
	end)
end

return InteractionService
