--!strict
-- هيكل الشخصية بمقاسات إنسان حقيقي (1.61 متر بمقياس 0.28). كل المواضع بمحاور الشخصية وهي واقفة:
-- الأرض y=0، والوجه باتجاه -Z، واليمين +X. نفس الأرقام في tools/mesh/figure.py، فالشبكات تركب على العظام بالضبط.

export type Bone = { size: Vector3, center: Vector3 }
export type Joint = { name: string, parent: string, child: string, at: Vector3 }

local BodyRig = {
	Height = 5.75,
	EyeHeight = 5.42, -- عن الأرض
	RootHeight = 3, -- مركز HumanoidRootPart عن الأرض
}

local bones: { [string]: Bone } = {
	HumanoidRootPart = { size = Vector3.new(2, 2, 1), center = Vector3.new(0, 3, 0) },
	LowerTorso = { size = Vector3.new(1.1, 0.5, 0.7), center = Vector3.new(0, 3.24, 0.03) },
	UpperTorso = { size = Vector3.new(1.12, 1.54, 0.7), center = Vector3.new(0, 4.25, 0) },
	Head = { size = Vector3.new(0.7, 0.78, 0.8), center = Vector3.new(0, 5.4, -0.06) },
}
local joints: { Joint } = {
	{ name = "Root", parent = "HumanoidRootPart", child = "LowerTorso", at = Vector3.new(0, 3.151, 0.013) },
	{ name = "Waist", parent = "LowerTorso", child = "UpperTorso", at = Vector3.new(0, 3.458, 0.089) },
	{ name = "Neck", parent = "UpperTorso", child = "Head", at = Vector3.new(0, 5.029, -0.044) },
}

local function side(name: string, sign: number)
	local function point(x: number, y: number, z: number): Vector3
		return Vector3.new(x * sign, y, z)
	end
	local function bone(limb: string, size: Vector3, center: Vector3)
		bones[name .. limb] = { size = size, center = center }
	end
	local function joint(joined: string, parent: string, child: string, at: Vector3)
		table.insert(joints, { name = name .. joined, parent = parent, child = name .. child, at = at })
	end
	bone("UpperArm", Vector3.new(0.42, 0.96, 0.44), point(0.689, 4.271, -0.045))
	bone("LowerArm", Vector3.new(0.36, 0.94, 0.38), point(0.781, 3.426, -0.08))
	bone("Hand", Vector3.new(0.3, 0.6, 0.42), point(0.794, 2.7, -0.17))
	bone("UpperLeg", Vector3.new(0.56, 1.46, 0.6), point(0.37, 2.45, -0.008))
	bone("LowerLeg", Vector3.new(0.46, 1.46, 0.5), point(0.405, 1.03, -0.015))
	bone("Foot", Vector3.new(0.4, 0.34, 1.06), point(0.42, 0.17, -0.2))
	joint("Shoulder", "UpperTorso", "UpperArm", point(0.619, 4.683, -0.065))
	joint("Elbow", name .. "UpperArm", "LowerArm", point(0.759, 3.859, -0.024))
	joint("Wrist", name .. "LowerArm", "Hand", point(0.803, 2.992, -0.137))
	joint("Hip", "LowerTorso", "UpperLeg", point(0.349, 3.151, 0.013))
	joint("Knee", name .. "UpperLeg", "LowerLeg", point(0.391, 1.75, -0.029))
	joint("Ankle", name .. "LowerLeg", "Foot", point(0.42, 0.307, 0))
end
side("Left", -1)
side("Right", 1)

BodyRig.Bones = bones
BodyRig.Joints = joints

-- موضع أصل الشخصية (الأرض بين القدمين) من أحد أطرافها، فتلحم عليه الشبكات.
function BodyRig.Origin(limb: BasePart, scale: number): CFrame
	return limb.CFrame * CFrame.new(-bones[limb.Name].center * scale)
end

return BodyRig
