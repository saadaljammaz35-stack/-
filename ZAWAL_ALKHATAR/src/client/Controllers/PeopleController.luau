--!strict
-- يتابع كل الشخصيات (اللاعبين وأهل الحي) ويلبّسها أشكالها الواقعية عند الظهور وتغيير الزي.
local CollectionService = game:GetService("CollectionService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local BodyRig = require(ReplicatedStorage.Shared.Config.BodyRig)
local MeshLibrary = require(script.Parent.Parent.Visuals.MeshLibrary)
local PersonVisual = require(script.Parent.Parent.Visuals.PersonVisual)
local Tags = require(ReplicatedStorage.Shared.Constants.Tags)

local HELP =
	"الأشكال الواقعية مقفلة في إعدادات لعبتك، فتظهر الشخصيات والسيارات مكعبات. شغّل Allow Mesh / Image APIs من Experience Settings ثم Security، وأعد التشغيل."

local PeopleController = { Name = "PeopleController", Dependencies = { "UIController" } }

function PeopleController.Init(self: any, context: any)
	self.UI = context.Services.UIController
	self._known = setmetatable({}, { __mode = "k" }) :: { [Instance]: boolean }
end

function PeopleController.Start(self: any)
	-- صاحب اللعبة فقط يحتاج يعرف كيف يشغلها.
	MeshLibrary.Stopped:Connect(function()
		if RunService:IsStudio() or Players.LocalPlayer.UserId == game.CreatorId then
			while not self.UI.Playing do
				task.wait(1)
			end
			self.UI:Toast(HELP, "bad")
		end
	end)
	local function join(player: Player)
		if player.Character then
			self:Watch(player.Character)
		end
		player.CharacterAdded:Connect(function(character)
			self:Watch(character)
		end)
	end
	for _, player in Players:GetPlayers() do
		join(player)
	end
	Players.PlayerAdded:Connect(join)
	for _, model in CollectionService:GetTagged(Tags.NPC) do
		self:Watch(model)
	end
	CollectionService:GetInstanceAddedSignal(Tags.NPC):Connect(function(model)
		self:Watch(model)
	end)
end

function PeopleController.Watch(self: any, model: Instance)
	if self._known[model] or not model:IsDescendantOf(workspace) then
		return
	end
	self._known[model] = true
	task.spawn(function()
		for limb in BodyRig.Bones do
			if not model:WaitForChild(limb, 10) then
				self._known[model] = nil
				return -- خرجت من مدى البث قبل ما تكتمل
			end
		end
		PersonVisual.Dress(model :: Model)
		model:GetAttributeChangedSignal("Dress"):Connect(function()
			PersonVisual.Dress(model :: Model)
		end)
	end)
end

return PeopleController
