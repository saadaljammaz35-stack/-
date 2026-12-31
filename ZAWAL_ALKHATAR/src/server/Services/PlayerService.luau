--!strict
-- دخول اللاعب وخروجه، الظهور، الملابس، سرعة الحركة، والاحتياجات.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local CharacterGenerator = require(ReplicatedStorage.WorldGen.Characters.CharacterGenerator)
local GameConfig = require(ReplicatedStorage.Shared.Config.GameConfig)
local Guard = require(script.Parent.Parent.Systems.Guard)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local RanksConfig = require(ReplicatedStorage.Shared.Config.RanksConfig)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local Spots = require(ReplicatedStorage.Shared.Utilities.Spots)

local WARDROBE = { thobe = true, military = true, sport = true, sleep = true }

local PlayerService =
	{ Name = "PlayerService", Dependencies = { "DataService", "TimeService" }, Critical = true }

function PlayerService.Init(self: any, context: any)
	self.Data = context.Services.DataService
	self.Time = context.Services.TimeService
	self.Ready = Signal.new() -- (player, profile) بعد التحميل وظهور الشخصية وجاهزية الواجهة
	self.Leaving = Signal.new()
	self.CharacterSpawned = Signal.new()
	self.Host = nil :: Player? -- صاحب عالم القصة في هذا السيرفر
	self._clientReady = {} :: { [Player]: boolean }
	self._spawnAt = {} :: { [Player]: CFrame }
	self._modes = {} :: { [Player]: string }
end

function PlayerService.Start(self: any)
	Guard.connect("ClientReady", 1, 3, function(player)
		self._clientReady[player] = true
	end)
	Guard.connect("MoveMode", 10, 20, function(player, mode)
		if mode == "walk" or mode == "sprint" or mode == "crouch" then
			self:SetMode(player, mode)
		end
	end)
	Guard.connect("SettingsChanged", 4, 10, function(player, key, value)
		local profile = self.Data:Get(player)
		if profile and type(key) == "string" and type(value) == type(profile.settings[key]) then
			profile.settings[key] = if type(value) == "number"
				then math.clamp(Guard.finite(value) or 1, 0, 5)
				elseif type(value) == "string" then string.sub(value, 1, 16)
				else value
		end
	end)
	Players.PlayerAdded:Connect(function(player)
		self:_join(player)
	end)
	Players.PlayerRemoving:Connect(function(player)
		self:_leave(player)
	end)
	for _, player in Players:GetPlayers() do
		task.spawn(function()
			self:_join(player)
		end)
	end
	self.Time.HourPassed:Connect(function()
		for player, profile in self.Data.Profiles do
			self:_needs(player, profile)
		end
	end)
end

function PlayerService._join(self: any, player: Player)
	local profile, status = self.Data:Load(player)
	if not player.Parent then
		if profile then
			self.Data:Release(player)
		end
		return
	end
	if not profile then
		-- لا نلعب بحفظ افتراضي فوق حفظ لم نستطع قراءته.
		player:Kick(
			if status == "locked"
				then "حفظك مفتوح في سيرفر ثاني. انتظر كم دقيقة وارجع ادخل."
				else "تعذر تحميل حفظك وما راح نغامر فيه. جرب بعد شوي."
		)
		return
	end
	if not self.Host then
		self.Host = player
		self.Time:Set(profile.clock.day, profile.clock.hour)
	end
	self:Spawn(player, Spots.Upright("FahdBedSide"))
	while player.Parent and not self._clientReady[player] do
		task.wait(0.1)
	end
	if player.Parent then
		self.Data:Touch(player)
		self.Ready:Fire(player, profile, status)
	end
end

function PlayerService._leave(self: any, player: Player)
	self.Leaving:Fire(player)
	self.Data:Release(player)
	self._clientReady[player], self._spawnAt[player], self._modes[player] = nil, nil, nil
	if self.Host == player then
		self.Host = nil
	end
end

function PlayerService.Spawn(self: any, player: Player, frame: CFrame)
	self._spawnAt[player] = frame
	player:LoadCharacterAsync()
	local character = player.Character :: Model
	character:PivotTo(frame)
	Net.Event("StoryEvent"):FireClient(player, { kind = "face", look = frame.LookVector })
	local profile = self.Data:Get(player)
	self:SetOutfit(player, profile.outfit)
	self:SetMode(player, "walk")
	local humanoid = character:FindFirstChildOfClass("Humanoid") :: Humanoid
	humanoid.JumpHeight = 5.5
	humanoid.Died:Once(function()
		task.wait(3)
		if player.Parent and self.Data:Get(player) then
			self:Spawn(player, self._spawnAt[player])
		end
	end)
	self.CharacterSpawned:Fire(player, character)
end

function PlayerService.Teleport(self: any, player: Player, target: string | CFrame)
	local frame = if typeof(target) == "CFrame" then target else Spots.Upright(target :: string)
	self._spawnAt[player] = frame
	-- تحميل المنطقة قبل الوصول حتى لا يسقط اللاعب في مكان لم يُحمّل.
	pcall(function()
		player:RequestStreamAroundAsync(frame.Position, 6)
	end)
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if not character or not humanoid then
		self:Spawn(player, frame)
		return
	end
	if humanoid.SeatPart then
		humanoid.Sit = false
		task.wait(0.15)
	end
	character:PivotTo(frame)
	Net.Event("StoryEvent"):FireClient(player, { kind = "face", look = frame.LookVector })
end

function PlayerService.Root(self: any, player: Player): BasePart?
	local character = player.Character
	return character and character:FindFirstChild("HumanoidRootPart") :: BasePart?
end

function PlayerService.Position(self: any, player: Player): Vector3?
	local root = self:Root(player)
	return root and root.Position
end

function PlayerService.SetOutfit(self: any, player: Player, outfit: string)
	assert(table.find(CharacterGenerator.Outfits, outfit), `unknown outfit {outfit}`)
	if not WARDROBE[outfit] then
		outfit = "sleep" -- حفظ قديم سجّل زيًا ما هو من خزانة فهد
	end
	local profile = self.Data:Get(player)
	profile.outfit = outfit
	local character = player.Character
	if character then
		CharacterGenerator.applyOutfit(character, outfit, { chevrons = RanksConfig[profile.rank].chevrons })
	end
	self.Data:Touch(player)
end

function PlayerService.SetMode(self: any, player: Player, mode: string)
	self._modes[player] = mode
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if humanoid then
		local move = GameConfig.Movement
		local profile = self.Data:Get(player)
		local tired = profile ~= nil and (profile.needs.energy < 8 or profile.needs.hunger < 5)
		humanoid.WalkSpeed = if mode == "crouch"
			then move.CrouchSpeed
			elseif mode == "sprint" and not tired then move.SprintSpeed
			else move.WalkSpeed
	end
end

function PlayerService._needs(self: any, player: Player, profile: any)
	local needs, config = profile.needs, GameConfig.Needs
	local before = math.min(needs.hunger, needs.energy)
	needs.hunger = math.clamp(needs.hunger - config.HungerPerGameHour, 0, 100)
	needs.energy = math.clamp(needs.energy - config.EnergyPerGameHour, 0, 100)
	local now = math.min(needs.hunger, needs.energy)
	if before > config.LowThreshold and now <= config.LowThreshold then
		self.Data:Notify(
			player,
			if needs.hunger < needs.energy
				then "جوعان... كل لك شي"
				else "تعبان... تحتاج نوم أو قهوة",
			"bad"
		)
	end
	self.Data:Touch(player)
end

return PlayerService
