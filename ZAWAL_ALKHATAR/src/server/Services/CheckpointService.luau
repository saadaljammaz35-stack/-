--!strict
-- نقاط الحفظ: مكان اللاعب والساعة وسياق القصة في لحظة واحدة، ثم حفظ فوري.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Net = require(ReplicatedStorage.Shared.Network.Net)

local CheckpointService =
	{ Name = "CheckpointService", Dependencies = { "DataService", "PlayerService", "VehicleService" } }

function CheckpointService.Init(self: any, context: any)
	local services = context.Services
	self.Data, self.Players, self.Vehicles =
		services.DataService, services.PlayerService, services.VehicleService
end

local function pack(frame: CFrame): { number }
	local p, l = frame.Position, frame.LookVector
	return {
		math.round(p.X * 10) / 10,
		math.round(p.Y * 10) / 10,
		math.round(p.Z * 10) / 10,
		math.round(l.X * 100) / 100,
		math.round(l.Z * 100) / 100,
	}
end

function CheckpointService.Unpack(self: any, data: { number }): CFrame
	local position = Vector3.new(data[1], data[2], data[3])
	local look = Vector3.new(data[4], 0, data[5])
	return CFrame.lookAt(position, position + (if look.Magnitude > 0.01 then look else Vector3.zAxis))
end

function CheckpointService.Save(self: any, player: Player): boolean
	local profile = self.Data:Get(player)
	local root = self.Players:Root(player)
	if not profile or not root then
		return false
	end
	local car = self.Vehicles:Active(player)
	local context = profile.story.context
	if car and car.driver == player then
		-- داخل السيارة: نحفظ مكان السيارة ونوقف اللاعب جنبها.
		context.place = pack(car.model.PrimaryPart.CFrame * CFrame.new(-car.spec.size.X / 2 - 3, 3, 0))
	else
		context.place = pack(root.CFrame)
	end
	context.vehicle = if car then pack(car.model.PrimaryPart.CFrame * CFrame.new(0, 2.4, 0)) else nil
	context.clock = { day = profile.clock.day, hour = profile.clock.hour }
	context.outfit = profile.outfit
	Net.Event("StoryEvent"):FireClient(player, { kind = "saving" })
	return self.Data:Save(player, "checkpoint")
end

return CheckpointService
