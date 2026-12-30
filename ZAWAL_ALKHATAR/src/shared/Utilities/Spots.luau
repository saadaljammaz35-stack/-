--!strict
-- نقاط العالم المسماة. يسجلها مولّد كل مبنى، فإذا تحرك المبنى تحركت القصة معه.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Spots = {}

function Spots.Has(id: string): boolean
	return (ReplicatedStorage:WaitForChild("Spots") :: Folder):FindFirstChild(id) ~= nil
end

function Spots.Get(id: string): CFrame
	local value = (ReplicatedStorage:WaitForChild("Spots") :: Folder):FindFirstChild(id)
	if not value then
		error(`unknown spot {id}`, 2)
	end
	return (value :: CFrameValue).Value
end

-- يوقف النموذج رأسيًا عند النقطة دون ميلان.
function Spots.Upright(id: string): CFrame
	local frame = Spots.Get(id)
	local look = frame.LookVector * Vector3.new(1, 0, 1)
	return CFrame.lookAt(
		frame.Position,
		frame.Position + (if look.Magnitude > 0.01 then look else Vector3.zAxis)
	)
end

return Spots
