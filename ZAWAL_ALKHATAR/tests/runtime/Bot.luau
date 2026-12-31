-- لاعب آلي: يضغط أزرار الواجهة الحقيقية، ويوجه الكاميرا ويضغط زر التفاعل، ويقود السيارة بنقلها على الطريق.
local roblox = require("@lune/roblox")
local Vector3, CFrame, Enum = roblox.Vector3, roblox.CFrame, roblox.Enum

return function(R, options)
	local Bot = { problems = {}, trail = {}, answers = options.answers or "good", log = options.log }
	local S = R.scheduler
	local client = function(module)
		return R.require(
			"client",
			R.player
				:FindFirstChild("PlayerScripts")
				:FindFirstChild("Client")
				:FindFirstChild("Controllers")
				:FindFirstChild(module)
		)
	end
	local function problem(text)
		table.insert(Bot.problems, string.format("[%.0f] %s", S.now, text))
		if Bot.log then
			print("PROBLEM", text)
		end
	end
	-- عين اللاعب فوق مركز جسمه، من نفس إعداد الكاميرا.
	local rig = R.require("client", R.service("ReplicatedStorage").Shared.Config.BodyRig)
	local EYE = Vector3.new(0, rig.EyeHeight - rig.RootHeight, 0)
	Bot.problem = problem
	Bot.client = client

	function Bot.root()
		local character = R.player.Character
		return character and character:FindFirstChild("HumanoidRootPart")
	end
	function Bot.humanoid()
		return R.player.Character:FindFirstChildOfClass("Humanoid")
	end

	------------------------------------------------------------ الواجهة
	-- يعيد كل الأزرار الظاهرة فعلًا (كل آبائها ظاهرون).
	function Bot.buttons()
		local list = {}
		local function visit(instance)
			if instance:IsA("ScreenGui") and not instance.Enabled then
				return
			elseif instance:IsA("GuiObject") and not instance.Visible then
				return
			end
			if instance:IsA("TextButton") then
				table.insert(list, instance)
			end
			for _, child in instance:GetChildren() do
				visit(child)
			end
		end
		for _, screen in R.player:FindFirstChild("PlayerGui"):GetChildren() do
			visit(screen)
		end
		return list
	end
	function Bot.find(text)
		for _, button in Bot.buttons() do
			if string.find(button.Text, text, 1, true) then
				return button
			end
		end
		return nil
	end
	function Bot.click(button)
		if type(button) == "string" then
			local found = Bot.find(button)
			if not found then
				problem(`button not found: {button}`)
				return false
			end
			button = found
		end
		button.Activated:Fire({
			__kind = "InputObject",
			KeyCode = Enum.KeyCode.Return,
			UserInputType = Enum.UserInputType.MouseButton1,
		}, 1)
		R.step(0.2)
		return true
	end
	function Bot.key(code, hold)
		local input = {
			__kind = "InputObject",
			KeyCode = code,
			UserInputType = Enum.UserInputType.Keyboard,
			Position = Vector3.zero,
			Delta = Vector3.zero,
		}
		local service = R.service("UserInputService")
		service.InputBegan:Fire(input, false)
		R.step(hold or 0.1)
		service.InputEnded:Fire(input, false)
		R.step(0.1)
	end

	------------------------------------------------------------ الحركة
	function Bot.moveTo(position, look)
		local character = R.player.Character
		local humanoid = Bot.humanoid()
		if humanoid.SeatPart then
			R.unseat(humanoid)
		end
		local at = CFrame.new(position)
		if look then
			local flat = Vector3.new(look.X, position.Y, look.Z)
			if (flat - position).Magnitude > 0.05 then
				at = CFrame.lookAt(position, flat)
			end
		end
		character:PivotTo(at)
		if look then
			local eye = position + EYE
			local d = look - eye
			local camera = client("CameraController")
			camera.Yaw = math.atan2(-d.X, -d.Z)
			camera.Pitch = math.asin(math.clamp(d.Y / math.max(d.Magnitude, 0.01), -0.95, 0.95))
		end
	end

	-- مكان واقف قريب من الهدف لا يتقاطع مع جدار، والهدف مرئي منه.
	function Bot.standNear(target, position)
		local accept = function(part)
			return part.CanCollide
				and part.Transparency < 1
				and not part:IsDescendantOf(R.player.Character)
				and part.Parent.Name ~= "NPCs"
		end
		local best
		for _, radius in { 4, 5.5, 3, 7 } do
			for step = 0, 15 do
				local angle = step / 16 * math.pi * 2
				local x, z = position.X + math.cos(angle) * radius, position.Z + math.sin(angle) * radius
				local part, floor =
					R.space.raycast(Vector3.new(x, position.Y + 2.5, z), Vector3.new(0, -12, 0), accept)
				if part then
					local at = Vector3.new(x, floor.Y + 3, z)
					local blocked = R.space.overlap(at, Vector3.new(0.9, 2.2, 0.9), accept)
					local eye = at + EYE
					local wall = R.space.raycast(eye, position - eye, function(p)
						return accept(p) and p ~= target and not p:IsDescendantOf(target)
					end)
					if #blocked == 0 and not wall then
						return at
					end
					best = best or (#blocked == 0 and at or nil)
				end
			end
		end
		return nil, best
	end

	local function positionOf(instance)
		return if instance:IsA("Model") then (instance:GetBoundingBox()).Position else instance.Position
	end
	Bot.positionOf = positionOf

	-- يمشي للعنصر، ينظر له، يتأكد أن التلميح ظهر عليه فعلًا، ثم يضغط E.
	function Bot.use(instance)
		local position = positionOf(instance)
		local at, fallback = Bot.standNear(instance, position)
		local clear = at ~= nil
		at = at or fallback or position + Vector3.new(0, 0, 4)
		Bot.moveTo(at, position)
		R.step(0.4)
		local interaction = client("InteractionController")
		if interaction.Focus ~= instance then
			local input = client("InputController")
			problem(
				`focus on {interaction.Focus} instead of {instance:GetFullName()} (line of sight {clear}, context {input.Context}, menus {next(
					client("UIController").Menus
				)})`
			)
			S:spawnAs("client", function()
				R.service("ReplicatedStorage")
					:FindFirstChild("Remotes")
					:FindFirstChild("Interact")
					:FireServer(instance)
			end)
		elseif options.touch then
			S:spawnAs("client", function()
				client("InputController"):Press("Interact")
			end)
		else
			Bot.key(Enum.KeyCode.E)
		end
		R.step(0.4)
	end
	return Bot
end
