--!strict
-- يختار أقرب عنصر أمام اللاعب ويعرض اسمه وزره. التنفيذ كله على الخادم.
local CollectionService = game:GetService("CollectionService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local GameConfig = require(ReplicatedStorage.Shared.Config.GameConfig)
local Kit = require(script.Parent.Parent.UI.Kit)
local Net = require(ReplicatedStorage.Shared.Network.Net)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local SpatialGrid = require(ReplicatedStorage.Shared.Utilities.SpatialGrid)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)
local Theme = require(script.Parent.Parent.UI.Theme)

local InteractionController = {
	Name = "InteractionController",
	Dependencies = { "InputController", "UIController", "AudioController" },
}

function InteractionController.Init(self: any, context: any)
	self.Input, self.UI, self.Audio =
		context.Services.InputController, context.Services.UIController, context.Services.AudioController
	self.Used = Signal.new() -- (instance, action, position)
	self.Focus = nil :: Instance?
	self._grid = SpatialGrid.new(24)
	self._moving = {} :: { [Instance]: { local_: Vector3, size: number } }
	self._fixed = {} :: { [Instance]: { position: Vector3, size: number } }
end

-- قياس العنصر مرة واحدة: المركز ونصف الحجم. حساب صندوق النموذج كل مسح مكلف.
local function measure(instance: Instance): (Vector3, number)
	if instance:IsA("Model") then
		local frame, size = instance:GetBoundingBox()
		return frame.Position, size.Magnitude / 2
	end
	return (instance :: BasePart).Position, (instance :: BasePart).Size.Magnitude / 2
end

function InteractionController.Start(self: any)
	local gui = Kit.screen("Prompt", 12)
	self._prompt = Kit.frame({
		AnchorPoint = Vector2.new(0.5, 0),
		Size = UDim2.fromOffset(0, 40),
		AutomaticSize = Enum.AutomaticSize.X,
		BackgroundTransparency = 0.15,
		Visible = false,
		Parent = gui,
	}, { Kit.corner(20), Kit.pad(8, 5), Kit.list(8, true), Kit.stroke(Theme.Line, 1) })
	Kit.scale(self._prompt)
	self._label = Kit.new("TextLabel", {
		Text = "",
		TextSize = 17,
		FontFace = Theme.Bold,
		BackgroundTransparency = 1,
		Size = UDim2.fromOffset(0, 30),
		AutomaticSize = Enum.AutomaticSize.X,
		LayoutOrder = 1,
		Parent = self._prompt,
	})
	self._key = Kit.new("TextLabel", {
		Text = "E",
		TextSize = 15,
		FontFace = Theme.Heavy,
		TextColor3 = Theme.Background,
		BackgroundColor3 = Theme.Sand,
		Size = UDim2.fromOffset(34, 28),
		LayoutOrder = 2,
		Parent = self._prompt,
	}, { Kit.corner(8) })
	self._dot = Kit.frame({
		AnchorPoint = Vector2.new(0.5, 0.5),
		Position = UDim2.fromScale(0.5, 0.5),
		Size = UDim2.fromOffset(4, 4),
		BackgroundColor3 = Theme.Text,
		BackgroundTransparency = 0.5,
		Parent = gui,
	}, { Kit.corner(4) })
	self._gui = gui
	local function add(instance: Instance)
		-- الشخصيات والسيارات تتحرك، فلا تدخل الشبكة الثابتة.
		if
			instance:HasTag(Tags.NPC)
			or instance:HasTag(Tags.PlayerVehicle)
			or instance:GetAttribute("NpcId")
		then
			local position, size = measure(instance)
			local pivot = (instance :: PVInstance):GetPivot()
			self._moving[instance] = { local_ = pivot:PointToObjectSpace(position), size = size }
		else
			local position, size = measure(instance)
			self._fixed[instance] = { position = position, size = size }
			self._grid:Insert(instance, position)
		end
	end
	for _, instance in CollectionService:GetTagged(Tags.Interactable) do
		if instance:IsDescendantOf(workspace) then
			add(instance)
		end
	end
	CollectionService:GetInstanceAddedSignal(Tags.Interactable):Connect(function(instance)
		if instance:IsDescendantOf(workspace) then
			add(instance)
		end
	end)
	CollectionService:GetInstanceRemovedSignal(Tags.Interactable):Connect(function(instance)
		self._moving[instance], self._fixed[instance] = nil, nil
		self._grid:Remove(instance)
	end)
	self.Input.Pressed:Connect(function(action)
		if action == "Interact" then
			self:Use()
		end
	end)
	task.spawn(function()
		while true do
			task.wait(0.08)
			self:Scan()
		end
	end)
	game:GetService("RunService").RenderStepped:Connect(function()
		self:_place()
	end)
end

function InteractionController.Scan(self: any)
	local character = Players.LocalPlayer.Character
	local root = character and character:FindFirstChild("HumanoidRootPart") :: BasePart?
	local enabled = self.Input.Context == "foot" and not self.UI:AnyMenu() and self.UI.Playing
	self._gui.Enabled = enabled
	if not enabled or not root then
		self.Focus = nil
		return
	end
	local camera = workspace.CurrentCamera
	local eye, look = camera.CFrame.Position, camera.CFrame.LookVector
	local best, bestScore, bestPosition = nil, -math.huge, nil
	local function consider(instance: Instance, position: Vector3, size: number)
		local range: number = (instance:GetAttribute("Range") or GameConfig.Interaction.Range) :: any
		local distance = (position - root.Position).Magnitude - math.min(size, 6)
		if distance > range or instance:GetAttribute("StoryOnly") == "hidden" then
			return
		end
		local direction = position - eye
		local facing = direction.Magnitude > 0.05 and direction.Unit:Dot(look) or 1
		if direction.Magnitude < 2.5 then
			facing = math.max(facing, 0.9)
		end
		if facing < 0.55 then
			return
		end
		-- اللي عليه مؤشر الشاشة بالضبط أولى، ثم الشخص أولى من الكرسي أو السيارة اللي جنبه.
		local score = facing * 3
			- math.max(0, distance) / range * 0.35
			+ math.clamp((facing - 0.97) / 0.03, 0, 1) * 2
			+ (if instance:HasTag(Tags.NPC) then 0.45 else 0)
		if score > bestScore then
			best, bestScore, bestPosition = instance, score, position
		end
	end
	for _, instance in self._grid:Query(root.Position, 26) do
		local info = self._fixed[instance]
		consider(instance, info.position, info.size)
	end
	for instance, info in self._moving do
		if instance:IsDescendantOf(workspace) then
			consider(instance, (instance :: PVInstance):GetPivot() * info.local_, info.size)
		end
	end
	self.Focus, self._focusAt = best, bestPosition
	if best then
		self._label.Text = best:GetAttribute("Prompt") or ""
		self._key.Text = self.Input:Hint("Interact")
		self._key.Size = UDim2.fromOffset(if self.Input.Device == "touch" then 54 else 34, 28)
	end
end

function InteractionController._place(self: any)
	local visible = self.Focus ~= nil and self._gui.Enabled
	self._prompt.Visible = visible
	if visible then
		local point, onScreen = workspace.CurrentCamera:WorldToScreenPoint(self._focusAt)
		local size = workspace.CurrentCamera.ViewportSize
		self._prompt.Position = if onScreen
			then UDim2.fromOffset(point.X, math.clamp(point.Y + 18, 80, size.Y * 0.72))
			else UDim2.fromScale(0.5, 0.62)
	end
end

function InteractionController.Use(self: any)
	local focus = self.Focus
	if focus and focus.Parent and os.clock() > (self._next or 0) then
		self._next = os.clock() + 0.3
		self.Used:Fire(focus, focus:GetAttribute("Action"), self._focusAt)
		Net.Event("Interact"):FireServer(focus)
		if focus:GetAttribute("Action") == "ToggleLight" then
			self.Audio:Play("light_switch")
		end
	end
end

return InteractionController
