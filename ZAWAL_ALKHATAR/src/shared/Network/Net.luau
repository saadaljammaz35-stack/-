--!strict
-- تعريف كل القنوات بين الخادم والعميل في مكان واحد.
-- Server creates the instances once; clients wait for them. Names are checked on both sides.

local RunService = game:GetService("RunService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Net = {}

Net.Events = {
	-- client -> server
	"ClientReady", "Interact", "PhoneAction", "DialogueChoose", "DialogueAdvance", "CinematicDone", "DefenseAnswer",
	"VehicleCommand", "SettingsChanged", "MoveMode", "StoryCommand", "ServiceAction",
	-- server -> client
	"ProfileSync", "Notify", "Cinematic", "DialogueShow", "DialogueClose", "ObjectiveUpdate", "DefenseEvent",
	"PhoneEvent", "SkyEvent", "Fade", "Ceremony", "ShowPanel", "CallEvent", "StoryEvent", "CameraShake",
}
Net.Unreliable = { "TrafficSnapshot", "VehicleTelemetry" }
Net.Functions = { "Query" }

local folder: Folder

function Net.Setup()
	assert(RunService:IsServer(), "Net.Setup is server only")
	folder = Instance.new("Folder")
	folder.Name = "Remotes"
	for _, name in Net.Events do
		local remote = Instance.new("RemoteEvent")
		remote.Name = name
		remote.Parent = folder
	end
	for _, name in Net.Unreliable do
		local remote = Instance.new("UnreliableRemoteEvent")
		remote.Name = name
		remote.Parent = folder
	end
	for _, name in Net.Functions do
		local remote = Instance.new("RemoteFunction")
		remote.Name = name
		remote.Parent = folder
	end
	folder.Parent = ReplicatedStorage
end

local function find(name: string): Instance
	if not folder then
		folder = ReplicatedStorage:WaitForChild("Remotes") :: Folder
	end
	local remote = folder:WaitForChild(name, 20)
	assert(remote, `unknown remote {name}`)
	return remote
end

function Net.Event(name: string): RemoteEvent
	return find(name) :: RemoteEvent
end

function Net.UnreliableEvent(name: string): UnreliableRemoteEvent
	return find(name) :: UnreliableRemoteEvent
end

function Net.Function(name: string): RemoteFunction
	return find(name) :: RemoteFunction
end

return Net
