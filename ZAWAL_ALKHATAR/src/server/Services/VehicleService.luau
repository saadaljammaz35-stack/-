--!strict
-- سيارات اللاعب: ملكية، شراء، وقود، تشغيل، أنوار، أبواب، تسليم التحكم الفيزيائي للسائق.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerStorage = game:GetService("ServerStorage")

local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)
local Guard = require(script.Parent.Parent.Systems.Guard)
local PhoneConfig = require(ReplicatedStorage.Shared.Config.PhoneConfig)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local Spots = require(ReplicatedStorage.Shared.Utilities.Spots)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)
local VehicleConfig = require(ReplicatedStorage.Shared.Config.VehicleConfig)
local VehicleMath = require(ReplicatedStorage.Shared.Utilities.VehicleMath)

local VehicleService = {
	Name = "VehicleService",
	Dependencies = {
		"DataService",
		"PlayerService",
		"InteractionService",
		"InventoryService",
		"EconomyService",
		"PhoneService",
		"TrafficService",
	},
}

local COLORS = {
	Color3.fromRGB(236, 236, 232),
	Color3.fromRGB(196, 184, 160),
	Color3.fromRGB(34, 36, 40),
	Color3.fromRGB(120, 124, 130),
	Color3.fromRGB(150, 24, 28),
	Color3.fromRGB(30, 56, 104),
	Color3.fromRGB(44, 74, 56),
}
VehicleService.Colors = COLORS

function VehicleService.Init(self: any, context: any)
	local services = context.Services
	self.Data, self.Players, self.Interaction, self.Inventory =
		services.DataService, services.PlayerService, services.InteractionService, services.InventoryService
	self.Economy, self.Phone, self.Traffic =
		services.EconomyService, services.PhoneService, services.TrafficService
	self.Entered = Signal.new()
	self.Exited = Signal.new()
	self._folder = Instance.new("Folder")
	self._folder.Name = "Vehicles"
	self._folder.Parent = workspace
	self._cars = {} :: { [Player]: any }
end

function VehicleService.Start(self: any)
	self.Interaction:Register("EnterVehicle", function(player, model)
		return self:Enter(player, model)
	end)
	self.Interaction:Register("Refuel", function(player)
		return self:Refuel(player)
	end)
	self.Interaction:Register("CarWash", function(player)
		return self:Wash(player)
	end)
	self.Interaction:Register("OpenDealer", function(player)
		require(ReplicatedStorage.Shared.Network.Net)
			.Event("ShowPanel")
			:FireClient(player, { panel = "Dealer" })
	end)
	self.Phone:Register("car_buy", function(player, payload)
		if type(payload) == "table" then
			self:Buy(player, payload.model, payload.color)
		end
	end)
	self.Phone:Register("car_select", function(player, payload)
		self:Select(player, payload)
	end)
	self.Phone:Register("car_summon", function(player)
		self:Summon(player)
	end)
	Guard.connect("VehicleCommand", 14, 20, function(player, command, value)
		self:Command(player, command, value)
	end)
	self.Players.Leaving:Connect(function(player)
		self:Despawn(player)
	end)
	task.spawn(function()
		while true do
			local dt = task.wait(0.5)
			for player, car in self._cars do
				self:_tick(player, car, dt)
			end
		end
	end)
end

function VehicleService.Owned(self: any, player: Player, id: string): any
	for _, vehicle in self.Data:Get(player).vehicles do
		if vehicle.id == id then
			return vehicle
		end
	end
	return nil
end

function VehicleService.Active(self: any, player: Player): any
	return self._cars[player]
end

local function colorOf(record: any, spec: any): Color3
	if record.color then
		return Color3.fromRGB(record.color[1], record.color[2], record.color[3])
	end
	return spec.color
end

function VehicleService._paint(self: any, model: Model, spec: any, record: any)
	local color = colorOf(record, spec)
	local dusty = color:Lerp(Color3.fromRGB(176, 150, 112), math.clamp(record.dirt or 0, 0, 1) * 0.55)
	for _, part in model:GetDescendants() do
		if part:IsA("BasePart") and part:GetAttribute("Paint") then
			part.Color = dusty
		elseif part:IsA("TextLabel") and part.Name == "PlateText" then
			part.Text = record.plate
		end
	end
end

function VehicleService.Spawn(self: any, player: Player, record: any, frame: CFrame): Model
	self:Despawn(player)
	local spec = VehicleConfig[record.model]
	local model = (ServerStorage.VehicleTemplates:FindFirstChild(record.model) :: Model):Clone()
	model:SetAttribute("OwnerId", player.UserId)
	model:SetAttribute("VehicleId", record.id)
	model:SetAttribute("Fuel", record.fuel)
	model:SetAttribute("Engine", false)
	model:SetAttribute("Lights", false)
	model:SetAttribute("Signal", "off")
	model:SetAttribute("Horn", false)
	model:SetAttribute("Seatbelt", false)
	model:SetAttribute("Windows", false)
	model:SetAttribute("OpenDoors", "")
	model:SetAttribute("Action", "EnterVehicle")
	model:SetAttribute("Prompt", `اركب {spec.name}`)
	model:SetAttribute("Range", 8)
	model:AddTag(Tags.Interactable)
	model:AddTag(Tags.PlayerVehicle)
	self:_paint(model, spec, record)
	-- نقطة الظهور على ارتفاع 2.4 فوق الأرض؛ أصل النموذج على الأرض.
	local ground = frame * CFrame.new(0, -2.4 + 0.25, 0)
	local chassis = model.PrimaryPart :: BasePart
	model:PivotTo(ground * CFrame.new(0, chassis.Position.Y, 0))
	model.Parent = self._folder
	local stiffness, damping = VehicleMath.suspension(
		chassis.AssemblyMass / 4,
		workspace.Gravity,
		spec.suspensionSag,
		spec.suspensionDamping
	)
	for _, spring in model:GetDescendants() do
		if spring:IsA("SpringConstraint") then
			spring.Stiffness, spring.Damping = stiffness, damping
		end
	end
	model:SetAttribute("Mass", chassis.AssemblyMass)
	local seat = model:FindFirstChild("DriverSeat") :: VehicleSeat
	local car = {
		model = model,
		record = record,
		spec = spec,
		seat = seat,
		position = chassis.Position,
		fineAt = 0,
		emptyNotified = false,
	}
	seat:GetPropertyChangedSignal("Occupant"):Connect(function()
		self:_occupant(car)
	end)
	self._cars[player] = car
	self.Traffic.Vehicles[model] = true
	return model
end

function VehicleService.SpawnActive(self: any, player: Player, frame: CFrame): Model
	local profile = self.Data:Get(player)
	local record = self:Owned(player, profile.activeVehicle) or profile.vehicles[1]
	return self:Spawn(player, record, frame)
end

function VehicleService.Despawn(self: any, player: Player)
	local car = self._cars[player]
	if car then
		car.record.fuel = car.model:GetAttribute("Fuel")
		self.Traffic.Vehicles[car.model] = nil
		self._cars[player] = nil
		car.model:Destroy()
	end
end

function VehicleService._occupant(self: any, car: any)
	local humanoid = car.seat.Occupant
	local driver = humanoid and game:GetService("Players"):GetPlayerFromCharacter(humanoid.Parent)
	if driver then
		car.driver = driver
		car.seat:SetNetworkOwner(driver)
		car.model:SetAttribute("DriverId", driver.UserId)
		self.Entered:Fire(driver, car.model)
	elseif car.driver then
		local previous = car.driver
		car.driver = nil
		car.model:SetAttribute("DriverId", nil)
		car.model:SetAttribute("Seatbelt", false)
		car.model:SetAttribute("Horn", false)
		self.Exited:Fire(previous, car.model)
	end
end

function VehicleService.Enter(self: any, player: Player, model: Instance): boolean
	if model:GetAttribute("OwnerId") ~= player.UserId then
		self.Data:Notify(player, "هذي مو سيارتك")
		return false
	end
	if not self.Inventory:Has(player, "car_keys") then
		self.Data:Notify(player, "المفاتيح مو معك. تلقاها عند المدخل")
		return false
	end
	local car = self._cars[player]
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if not car or not humanoid or humanoid.SeatPart then
		return false
	end
	self:_flashDoor(car.model, "FrontLeft")
	car.seat:Sit(humanoid)
	return true
end

-- باب ينفتح لحظة الركوب والنزول ثم ينقفل.
function VehicleService._flashDoor(self: any, model: Model, name: string)
	model:SetAttribute("OpenDoors", name)
	task.delay(0.9, function()
		if model.Parent then
			model:SetAttribute("OpenDoors", "")
		end
	end)
end

function VehicleService.Command(self: any, player: Player, command: any, value: any)
	local car = self._cars[player]
	if not car or car.driver ~= player then
		return
	end
	local model = car.model
	if command == "engine" then
		if not model:GetAttribute("Engine") and model:GetAttribute("Fuel") <= 0 then
			self.Data:Notify(
				player,
				"ما فيها بنزين. استدعِ السيارة من تطبيق السيارات يعبونها لك",
				"bad"
			)
			return
		end
		model:SetAttribute("Engine", not model:GetAttribute("Engine"))
	elseif command == "lights" then
		model:SetAttribute("Lights", not model:GetAttribute("Lights"))
	elseif
		command == "signal" and (value == "left" or value == "right" or value == "hazard" or value == "off")
	then
		model:SetAttribute("Signal", if model:GetAttribute("Signal") == value then "off" else value)
	elseif command == "horn" then
		model:SetAttribute("Horn", value == true)
	elseif command == "seatbelt" then
		model:SetAttribute("Seatbelt", not model:GetAttribute("Seatbelt"))
	elseif command == "windows" then
		model:SetAttribute("Windows", not model:GetAttribute("Windows"))
	elseif command == "exit" then
		self:Exit(player)
	end
end

function VehicleService.Exit(self: any, player: Player)
	local car = self._cars[player]
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if car and character and humanoid and humanoid.SeatPart == car.seat then
		self:_flashDoor(car.model, "FrontLeft")
		humanoid.Sit = false
		task.wait(0.1)
		local side = car.model.PrimaryPart.CFrame * CFrame.new(-car.spec.size.X / 2 - 2.6, 2.4, 0)
		character:PivotTo(
			CFrame.lookAt(side.Position, side.Position + side.LookVector * Vector3.new(1, 0, 1))
		)
	end
end

-- الخادم يقيس المسافة بنفسه: الوقود والغبار والمخالفات لا تعتمد على كلام العميل.
function VehicleService._tick(self: any, player: Player, car: any, dt: number)
	local chassis = car.model.PrimaryPart
	if not chassis or not chassis.Parent then
		return
	end
	if chassis.Position.Y < -120 then
		self:Rescue(player)
		return
	end
	-- انقلبت؟ نرجعها على كفراتها بعد ثلاث ثواني.
	car.flipped = if chassis.CFrame.UpVector.Y < 0.25 then (car.flipped or 0) + dt else 0
	if car.flipped > 3 then
		car.flipped = 0
		car.position = chassis.Position
		self:Rescue(player)
		return
	end
	local distance = math.min((chassis.Position - car.position).Magnitude, 220 * dt * 2)
	car.position = chassis.Position
	if not car.model:GetAttribute("Engine") then
		return
	end
	local speed = distance / dt
	local fuel = math.max(
		0,
		car.model:GetAttribute("Fuel")
			- VehicleMath.fuelUsed(car.spec, distance, math.clamp(speed / 90, 0, 1), dt)
	)
	car.model:SetAttribute("Fuel", fuel)
	car.record.fuel = fuel
	car.record.dirt = math.clamp(
		(car.record.dirt or 0)
			+ distance / 260000 * (if workspace:GetAttribute("Weather") == "dust" then 5 else 1),
		0,
		1
	)
	if fuel <= 0 then
		car.model:SetAttribute("Engine", false)
		self.Data:Notify(player, "خلص البنزين", "bad")
	elseif fuel < car.spec.tank * 0.12 and not car.emptyNotified then
		car.emptyNotified = true
		self.Data:Notify(
			player,
			"البنزين قرب يخلص. أقرب محطة: محطة الواحة",
			"bad"
		)
	end
	local kmh = speed * VehicleMath.KMH_PER_STUD
	if kmh > 165 and os.clock() > car.fineAt and workspace:GetAttribute("EmergencyState") == "NORMAL" then
		car.fineAt = os.clock() + 120
		local profile = self.Data:Get(player)
		local fine = math.min(EconomyConfig.TrafficFine, profile.money)
		if self.Economy:Spend(player, fine, "مخالفة سرعة") then
			self.Phone:Message(
				player,
				"المرور",
				"تم رصد مخالفة تجاوز السرعة. لا تسرع، أهلك ينتظرونك."
			)
		end
	end
end

function VehicleService.Refuel(self: any, player: Player): boolean
	local car = self._cars[player]
	local position = self.Players:Position(player)
	if not car or not position or (car.model.PrimaryPart.Position - position).Magnitude > 45 then
		self.Data:Notify(player, "قرّب سيارتك من المضخة")
		return false
	end
	local need = car.spec.tank - car.model:GetAttribute("Fuel")
	if need < 1 then
		self.Data:Notify(player, "التانكي مليان")
		return false
	end
	local profile = self.Data:Get(player)
	local liters = math.min(need, profile.money / EconomyConfig.FuelPricePerUnit)
	if liters < 1 then
		self.Data:Notify(player, "رصيدك ما يكفي للبنزين", "bad")
		return false
	end
	if
		self.Economy:Spend(
			player,
			liters * EconomyConfig.FuelPricePerUnit,
			"بنزين - محطة الواحة"
		)
	then
		car.model:SetAttribute("Fuel", car.model:GetAttribute("Fuel") + liters)
		car.record.fuel = car.model:GetAttribute("Fuel")
		car.emptyNotified = false
		self.Data:Notify(player, "تعبت السيارة، الله يحييك", "good")
		return true
	end
	return false
end

function VehicleService.Wash(self: any, player: Player): boolean
	local car = self._cars[player]
	local position = self.Players:Position(player)
	if not car or not position or (car.model.PrimaryPart.Position - position).Magnitude > 45 then
		self.Data:Notify(player, "دخّل سيارتك المغسلة أول")
		return false
	end
	if (car.record.dirt or 0) < 0.05 then
		self.Data:Notify(player, "السيارة تلمع أصلًا")
		return false
	end
	if self.Economy:Spend(player, EconomyConfig.CarWashPrice, "غسيل سيارة") then
		car.record.dirt = 0
		self:_paint(car.model, car.spec, car.record)
		self.Data:Notify(player, "نعيمًا للسيارة", "good")
		return true
	end
	return false
end

function VehicleService.Buy(self: any, player: Player, modelId: any, colorIndex: any): boolean
	local spec = type(modelId) == "string" and VehicleConfig[modelId]
	if not spec or not spec.forSale then
		return false
	end
	local profile = self.Data:Get(player)
	if #profile.vehicles >= 6 then
		self.Data:Notify(player, "الكراج مليان: ٦ سيارات حد أقصى")
		return false
	end
	if not self.Economy:Spend(player, spec.price, `شراء {spec.name}`) then
		return false
	end
	local color =
		COLORS[if type(colorIndex) == "number" then math.clamp(math.floor(colorIndex), 1, #COLORS) else 1]
	local record = {
		id = `v{os.time()}_{#profile.vehicles + 1}`,
		model = modelId,
		fuel = spec.tank * 0.6,
		dirt = 0,
		plate = `ح ز م {require(ReplicatedStorage.Shared.Utilities.Format).arabicDigits(
			tostring(100 + (os.time() + #profile.vehicles * 37) % 900)
		)}`,
		color = { math.round(color.R * 255), math.round(color.G * 255), math.round(color.B * 255) },
	}
	table.insert(profile.vehicles, record)
	profile.activeVehicle = record.id
	if not self.Inventory:Has(player, "car_keys") then
		self.Inventory:Add(player, "car_keys")
	end
	local position = self.Players:Position(player)
	local atDealer = position and (position - Spots.Get("DealerDelivery").Position).Magnitude < 260
	self:Spawn(player, record, Spots.Upright(if atDealer then "DealerDelivery" else "HomeDriveway"))
	self.Phone:Message(
		player,
		"معرض السيارات",
		`مبروك {spec.name}. {if atDealer
			then "سيارتك جاهزة قدام المعرض"
			else "وصلناها قدام بيتك"}.`
	)
	self.Data:Touch(player)
	self.Data:Save(player, "vehicle purchase")
	return true
end

function VehicleService.Select(self: any, player: Player, id: any)
	if type(id) == "string" and self:Owned(player, id) then
		self.Data:Get(player).activeVehicle = id
		self.Data:Touch(player)
		self.Data:Notify(
			player,
			"تم اختيار السيارة. اطلب إحضارها إذا احتجتها"
		)
	end
end

function VehicleService.Summon(self: any, player: Player): boolean
	local position = self.Players:Position(player)
	local character = player.Character
	local humanoid = character and character:FindFirstChildOfClass("Humanoid")
	if not position or not humanoid or humanoid.SeatPart then
		return false
	end
	local point, direction = self.Traffic:NearestLane(position, 14)
	if not point or not direction then
		self.Data:Notify(player, "ما فيه شارع قريب")
		return false
	end
	if not self.Economy:Spend(player, PhoneConfig.SummonFee, "خدمة إحضار السيارة") then
		return false
	end
	local side = Vector3.new(-direction.Z, 0, direction.X) * 4
	local model = self:SpawnActive(
		player,
		CFrame.lookAt(
			point + side + Vector3.new(0, 2.6, 0),
			point + side + direction * 10 + Vector3.new(0, 2.6, 0)
		)
	)
	if model:GetAttribute("Fuel") < 8 then
		model:SetAttribute("Fuel", 8)
	end
	self.Data:Notify(player, "سيارتك وصلت", "good")
	return true
end

-- سيارة انقلبت أو سقطت: تُعاد لأقرب شارع.
function VehicleService.Rescue(self: any, player: Player)
	local car = self._cars[player]
	if car then
		local point, direction = self.Traffic:NearestLane(car.position)
		if point and direction then
			car.model:PivotTo(
				CFrame.lookAt(point + Vector3.new(0, 3, 0), point + direction * 10 + Vector3.new(0, 3, 0))
			)
			car.model.PrimaryPart.AssemblyLinearVelocity = Vector3.zero
			car.position = point
		end
	end
end

function VehicleService.IsDriving(self: any, player: Player): boolean
	local car = self._cars[player]
	return car ~= nil and car.driver == player
end

return VehicleService
