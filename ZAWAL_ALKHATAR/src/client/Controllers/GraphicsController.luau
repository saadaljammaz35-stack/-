--!strict
-- مستويات الجرافيكس: LOW وMEDIUM وHIGH وULTRA، مع AUTO يختار حسب الجهاز ويخفض إذا ضعف الإطار.
local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local UserInputService = game:GetService("UserInputService")

local GraphicsConfig = require(ReplicatedStorage.Shared.Config.GraphicsConfig)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)
local SpatialGrid = require(ReplicatedStorage.Shared.Utilities.SpatialGrid)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)

local GraphicsController = { Name = "GraphicsController", Dependencies = { "StateController" } }

function GraphicsController.Init(self: any, context: any)
	self.State = context.Services.StateController
	self.Changed = Signal.new() -- (level)
	self.LevelName = "MEDIUM"
	self.Level = GraphicsConfig.Levels.MEDIUM
	self.Fps = 60
	self._auto = true
	self._props = SpatialGrid.new(64)
	self._shown = {} :: { [any]: boolean }
end

function GraphicsController.Start(self: any)
	self:Set("AUTO")
	self.State:Observe(function(profile, previous)
		if not previous or previous.settings.graphics ~= profile.settings.graphics then
			self:Set(profile.settings.graphics)
		end
	end)
	local frames, since = 0, os.clock()
	RunService.RenderStepped:Connect(function()
		frames += 1
		if os.clock() - since >= 1 then
			self.Fps = frames / (os.clock() - since)
			frames, since = 0, os.clock()
		end
	end)
	task.spawn(function()
		local slow = 0
		while true do
			task.wait(1)
			slow = if self.Fps < GraphicsConfig.AutoDowngradeFps then slow + 1 else 0
			if self._auto and slow >= GraphicsConfig.AutoCheckSeconds then
				slow = 0
				local index = table.find(GraphicsConfig.Order, self.LevelName) :: number
				if index > 1 then
					self:_apply(GraphicsConfig.Order[index - 1])
				end
			end
		end
	end)
	-- القطع الصغيرة تختفي حسب المسافة (LocalTransparencyModifier لا يلمس اللون الأصلي).
	for _, part in CollectionService:GetTagged(Tags.SmallProp) do
		self:_prop(part)
	end
	CollectionService:GetInstanceAddedSignal(Tags.SmallProp):Connect(function(part)
		self:_prop(part)
	end)
	CollectionService:GetInstanceRemovedSignal(Tags.SmallProp):Connect(function(part)
		self._props:Remove(part)
		self._shown[part] = nil
	end)
	task.spawn(function()
		while true do
			task.wait(0.5)
			self:_cullProps()
		end
	end)
end

function GraphicsController._prop(self: any, part: Instance)
	if part:IsA("BasePart") and part:IsDescendantOf(workspace) then
		part.LocalTransparencyModifier = 1
		self._props:Insert(part, part.Position)
	end
end

function GraphicsController._cullProps(self: any)
	local center = workspace.CurrentCamera.CFrame.Position
	local seen = {}
	for _, part in self._props:Query(center, self.Level.smallPropDistance) do
		seen[part] = true
		if not self._shown[part] then
			self._shown[part] = true
			part.LocalTransparencyModifier = 0
		end
	end
	for part in table.clone(self._shown) do
		if not seen[part] then
			self._shown[part] = nil
			part.LocalTransparencyModifier = 1
		end
	end
end

function GraphicsController.Set(self: any, name: string)
	self._auto = name == "AUTO" or not (GraphicsConfig.Levels :: any)[name]
	if self._auto then
		local mobile = UserInputService.TouchEnabled and not UserInputService.KeyboardEnabled
		self:_apply(if mobile then "LOW" else "HIGH")
	else
		self:_apply(name)
	end
end

function GraphicsController._apply(self: any, name: string)
	self.LevelName = name
	self.Level = (GraphicsConfig.Levels :: any)[name]
	game:GetService("Lighting").GlobalShadows = self.Level.shadows
	self.Changed:Fire(self.Level)
end

return GraphicsController
