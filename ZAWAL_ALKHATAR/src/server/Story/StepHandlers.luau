--!strict
-- تنفيذ خطوات القصة في العالم. كل نوع خطوة دالة مستقلة، والخطوات التي تترك أثرًا تسجله ليرجع بعد التحميل.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Net = require(ReplicatedStorage.Shared.Network.Net)
local RanksConfig = require(ReplicatedStorage.Shared.Config.RanksConfig)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local Spots = require(ReplicatedStorage.Shared.Utilities.Spots)

local StepHandlers = {}

-- نقطة محلية بالنسبة لنقطة مسماة: x يمين، y فوق، z خلف.
local function point(spot: string, offset: { number }?): Vector3
	local o = offset or { 0, 0, 0 }
	return (Spots.Upright(spot) * CFrame.new(o[1], o[2], o[3])).Position
end

function StepHandlers.resolveShots(shots: { any }): { any }
	local result = {}
	for _, shot in shots do
		local lookSpot = shot.lookSpot or shot.spot
		local eye, target = point(shot.spot, shot.from), point(lookSpot, shot.look)
		local toEye, toTarget =
			if shot.to then point(shot.toSpot or shot.spot, shot.to) else eye,
			if shot.lookTo then point(lookSpot, shot.lookTo) else target
		table.insert(result, {
			from = CFrame.lookAt(eye, target),
			to = CFrame.lookAt(toEye, toTarget),
			duration = shot.t,
			fov = shot.fov or 60,
			fovTo = shot.fovTo or shot.fov or 60,
			cut = shot.cut,
		})
	end
	return result
end

function StepHandlers.build(services: any, player: Player, slot: string): { [string]: any }
	local Data, Players, Time, Weather =
		services.DataService, services.PlayerService, services.TimeService, services.WeatherService
	local Emergency, NPCs, Missions, Dialogue =
		services.EmergencyService, services.NPCService, services.MissionService, services.DialogueService
	local Economy, Phone, Relations, Promotion =
		services.EconomyService,
		services.PhoneService,
		services.RelationshipService,
		services.PromotionService
	local Vehicles, Inventory, World, Checkpoints =
		services.VehicleService,
		services.InventoryService,
		services.WorldStateService,
		services.CheckpointService
	local H: { [string]: any } = {}

	function H.fade(step: any)
		Net.Event("Fade"):FireClient(
			player,
			{ to = step.to, seconds = step.seconds or 1, text = step.text, subtext = step.subtext }
		)
		task.wait((step.seconds or 1) + (step.hold or 0))
	end

	function H.wait(step: any)
		task.wait(step.seconds)
	end

	function H.say(step: any)
		Net.Event("StoryEvent"):FireClient(player, {
			kind = "say",
			speaker = step.speaker,
			text = step.text,
			seconds = step.seconds or 4,
			key = step.key,
		})
		task.wait(if step.async then 0 else step.seconds or 4)
	end

	function H.notify(step: any)
		Data:Notify(player, step.text, step.kind)
	end

	function H.sound(step: any)
		Net.Event("StoryEvent"):FireClient(player, { kind = "sound", sound = step.sound, stop = step.stop })
	end

	function H.cinematic(step: any, runner: any)
		local total = 0
		for _, shot in step.shots do
			total += shot.t
		end
		local done = Signal.new()
		runner.cinematic = { id = step.id, done = done }
		-- تحميل مكان أول لقطة قبل عرضها.
		pcall(function()
			player:RequestStreamAroundAsync(point(step.shots[1].spot, step.shots[1].from), 5)
		end)
		Net.Event("Cinematic"):FireClient(player, {
			id = step.id,
			shots = StepHandlers.resolveShots(step.shots),
			subtitles = step.subtitles or {},
			duration = total,
			skippable = step.skippable ~= false,
			sound = step.sound,
			bars = true,
		})
		local timer = task.delay(total + 4, function()
			done:Fire()
		end)
		done:Wait()
		pcall(task.cancel, timer)
		runner.cinematic = nil
	end

	-- camera: لقطة ثابتة تبقى طول الحوار ثم ترجع الكاميرا للاعب.
	function H.dialogue(step: any)
		if step.camera then
			Net.Event("Cinematic"):FireClient(player, {
				id = step.id,
				shots = StepHandlers.resolveShots({ step.camera }),
				subtitles = {},
				duration = step.camera.t,
				hold = true,
				bars = true,
			})
			task.wait(0.4)
		end
		Dialogue:Play(player, step.id, nil)
		if step.camera then
			Net.Event("Cinematic"):FireClient(player, { release = true })
		end
	end

	function H.wake()
		Net.Event("StoryEvent"):FireClient(player, { kind = "wake" })
		task.wait(4)
	end

	function H.alarm()
		Net.Event("PhoneEvent"):FireClient(player, { kind = "alarm", text = "يوم التخرج" })
	end

	function H.objective(step: any, runner: any)
		-- during: أشياء تصير أثناء الهدف (مكالمة، رسالة، تعليق) ولا تنتظرها القصة.
		local active = true
		for _, item in step.during or {} do
			task.delay(item.after, function()
				if active and not runner.cancelled then
					for _, inner in item.steps do
						if active or inner.type ~= "say" then
							H[inner.type](inner, runner)
						end
					end
				end
			end)
		end
		local finished = Missions:Run(player, step, slot)
		active = false
		if not finished then
			runner:Cancel()
		end
	end

	function H.defense(step: any, runner: any)
		local result = Emergency:StartDefense(player, step.difficulty)
		if result.cancelled then
			runner:Cancel()
			return
		end
		local flags = runner.state.flags
		if step.flag then
			flags[step.flag] = result.success
		end
		flags.wins = (flags.wins or 0) + (if result.success then 1 else 0)
		flags.losses = (flags.losses or 0) + (if result.success then 0 else 1)
		if not result.success and step.severity then
			Emergency:ApplyFailure(player, step.severity)
		end
	end

	function H.call(step: any, runner: any)
		local answer = Phone:Call(player, step.from)
		if step.flag then
			runner.state.flags[step.flag] = answer == "accepted"
		end
		if answer == "accepted" and step.dialogue then
			while Dialogue:IsActive(player) do
				task.wait(0.3)
			end
			Dialogue:Play(player, step.dialogue, nil)
			Phone:HangUp(player, step.from)
		elseif answer ~= "accepted" and step.missed then
			Phone:Message(player, step.from, step.missed)
		end
	end

	function H.message(step: any)
		Phone:Message(player, step.from, step.text)
	end

	function H.news(step: any)
		Phone:News(step.title, step.body)
	end

	function H.teleport(step: any)
		Players:Teleport(player, step.spot)
	end

	function H.clock(step: any)
		if step.day == "next" then
			Time:Advance(24 - Time.Hour + step.hour)
		elseif step.set then
			Time:Set(Time.Day, step.hour)
		else
			Time:AdvanceTo(step.hour)
		end
	end

	function H.time(step: any)
		Time:SetPaused(not step.running)
	end

	function H.weather(step: any, runner: any)
		Weather:Set(step.kind, step.locked)
		runner:Remember("weather", { kind = step.kind, locked = step.locked == true })
	end

	function H.outfit(step: any)
		Players:SetOutfit(player, step.outfit)
	end

	function H.emergency(step: any, runner: any)
		if step.state == "ALL_CLEAR" then
			-- الإعلان يكمل بالخلفية والقصة تمشي معه.
			runner:Remember("emergency", nil)
			task.spawn(function()
				Emergency:AllClear(step.text)
			end)
			task.wait(step.hold or 10)
		else
			Emergency:GoTo(step.state, step.pause)
			runner:Remember("emergency", step.state)
		end
	end

	function H.npc(step: any, runner: any)
		local held = runner.state.context.npcs or {}
		if step.release then
			NPCs:Release(step.id)
			held[step.id] = nil
		else
			NPCs:Hold(
				step.id,
				step.spot,
				step.state,
				{ walk = step.walk, run = step.run, outfit = step.outfit }
			)
			held[step.id] = { spot = step.spot, state = step.state, outfit = step.outfit }
		end
		runner:Remember("npcs", held)
	end

	function H.cast(step: any, runner: any)
		local casts = runner.state.context.casts or {}
		casts[step.id] = {
			id = step.id,
			person = step.person,
			spot = step.spot,
			state = step.state,
			outfit = step.outfit,
			rank = step.rank,
			offset = step.offset,
		}
		runner:Remember("casts", casts)
		NPCs:Cast(step.id, step.person, step.spot, step.state, {
			outfit = step.outfit,
			rank = step.rank,
			offset = step.offset and Vector3.new(step.offset[1], step.offset[2], step.offset[3]),
		})
	end

	function H.castMove(step: any, runner: any)
		local casts = runner.state.context.casts
		if casts and casts[step.id] then
			casts[step.id].spot = step.spot
		end
		NPCs:Hold(step.id, step.spot, step.state or "Idle", { walk = true, run = step.run })
	end

	function H.parade(_step: any, runner: any)
		for index = 1, 12 do
			H.cast({
				id = `parade{index}`,
				person = "soldier",
				spot = `ParadeSoldier{index}`,
				state = "Idle",
				rank = 1,
			}, runner)
		end
	end

	function H.clearCast(_step: any, runner: any)
		runner:Remember("casts", nil)
		NPCs:ClearCast()
	end

	function H.vehicle(step: any)
		if step.remove then
			Vehicles:Despawn(player)
		else
			Vehicles:SpawnActive(player, Spots.Upright(step.spot))
		end
	end

	function H.exitVehicle()
		if Vehicles:IsDriving(player) then
			Vehicles:Exit(player)
			task.wait(0.3)
		end
	end

	function H.item(step: any)
		if step.remove then
			Inventory:Remove(player, step.item)
		elseif not Inventory:Has(player, step.item) then
			Inventory:Add(player, step.item)
			Data:Notify(player, `معك الآن: {Inventory.Names[step.item] or step.item}`, "good")
		end
	end

	function H.reward(step: any)
		Economy:Reward(player, step)
	end

	function H.salary()
		Economy:PaySalary(player)
	end

	function H.relationship(step: any)
		Relations:Change(player, step.npc, step.delta, step.memory)
	end

	function H.rank(step: any)
		local profile = Data:Get(player)
		if step.rank > profile.rank or step.force then
			Promotion:SetRank(player, step.rank, step.text)
			task.wait(step.hold or 7)
		end
	end

	function H.medal(step: any)
		Promotion:AwardMedal(player, step.id)
	end

	function H.letter(step: any)
		Net.Event("ShowPanel"):FireClient(player, { panel = "Letter", title = step.title, text = step.text })
		task.wait(step.seconds or 6)
	end

	function H.breakPower(step: any)
		World:BreakPower(Data:Get(player), { table.unpack({ "box1", "box2", "box3" }, 1, step.severity) })
		Data:Touch(player)
	end

	-- الإعلان بصوت اللاعب: النص حسب اختياره في الحوار.
	function H.announce(_step: any, runner: any)
		H.emergency({ state = "ALL_CLEAR", text = runner.state.flags.announcement, hold = 11 }, runner)
	end

	function H.promote(step: any)
		local profile = Data:Get(player)
		if RanksConfig[profile.rank + 1] then
			Promotion:SetRank(player, profile.rank + 1, step.title)
			Economy:Reward(player, { money = 3000, xp = 200, reputation = 8, title = step.title })
			task.wait(8)
		end
	end

	-- نخلة تذكارية تبقى في العالم وفي الحفظ.
	function H.plant_palm()
		Data:Get(player).world.memorialPalm = true
		services.HousingService:PlantPalm()
	end

	function H.repairAll()
		Emergency:RepairBuildings(player)
	end

	function H.power(step: any)
		World:SetPower(step.level)
	end

	function H.sleep(step: any)
		-- قائمة النوم من القصة: ينتظر حتى يتوفر النوم.
		services.HousingService:Sleep(player, step.hour)
	end

	function H.shake(step: any)
		Net.Event("CameraShake"):FireClient(player, { power = step.power, seconds = step.seconds })
	end

	function H.sky(step: any)
		Net.Event("SkyEvent"):FireAllClients({ id = step.id, seed = step.seed or 7, power = step.power or 1 })
	end

	function H.card(step: any)
		Net.Event("StoryEvent"):FireClient(
			player,
			{ kind = "card", title = step.title, subtitle = step.subtitle, seconds = step.seconds or 5 }
		)
		task.wait(step.seconds or 5)
	end

	function H.ending_card(step: any)
		Net.Event("StoryEvent"):FireClient(player, { kind = "ending", title = step.title, text = step.text })
		task.wait(step.seconds or 14)
	end

	-- استرجاع السياق بعد التحميل.
	H.restore = {
		clock = function(value: any)
			Time:Set(value.day, value.hour)
		end,
		outfit = function(value: any)
			Players:SetOutfit(player, value)
		end,
		weather = function(value: any)
			Weather:Set(value.kind, value.locked)
		end,
		emergency = function(value: any)
			Emergency:Restore(value)
		end,
		npcs = function(value: any)
			for id, hold in value do
				NPCs:Hold(id, hold.spot, hold.state, { outfit = hold.outfit })
			end
		end,
		casts = function(value: any, runner: any)
			for _, cast in table.clone(value) do
				H.cast(cast, runner)
			end
		end,
		vehicle = function(value: any)
			Vehicles:SpawnActive(player, Checkpoints:Unpack(value))
		end,
		place = function(value: any)
			Players:Teleport(player, Checkpoints:Unpack(value))
		end,
	}
	return H
end

return StepHandlers
