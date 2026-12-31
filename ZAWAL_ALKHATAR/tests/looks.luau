-- الأشكال الواقعية: سلامة كل شبكة مضغوطة، وتلبيس الشخصيات والسيارات، والبديل إذا كانت الشبكات مقفلة.
local Check = require("./runtime/Check")("looks")
local Runtime = require("./runtime/Runtime")
local ok = Check.ok
local Vector3 = require("@lune/roblox").Vector3
local PLACE = "builds/ZawalAlKhatar.rbxl"

local R = Runtime.new({ place = PLACE, rate = 10 })
local shared = R.service("ReplicatedStorage").Shared
local MeshPack = R.require("client", shared.Meshes.MeshPack)
local visuals = R.service("StarterPlayer").StarterPlayerScripts.Client.Visuals
local PersonVisual = R.require("client", visuals.PersonVisual)
local CarVisual = R.require("client", visuals.CarVisual)
local CharacterGenerator =
	R.require("server", R.service("ReplicatedStorage").WorldGen.Characters.CharacterGenerator)
local NPCs = R.require("server", shared.Config.NPCConfig).People

------------------------------------------------------------ كل شبكة ضمن حدود المحرك وفهارسها صحيحة
local slots, triangles = {}, {}
for _, group in { "People", "Cars" } do
	local names = {}
	for _, module in shared.Meshes:FindFirstChild(group):GetChildren() do
		names[string.match(module.Name, "^(.+)_%d+$") or module.Name] = true
	end
	for name in names do
		local order, texts = MeshPack.Gather(shared.Meshes:FindFirstChild(group), name)
		local total, bad = 0, nil
		slots[name] = {}
		for _, key in order do
			local shape = MeshPack.Decode(texts[key])
			slots[name][key] = true
			total += #shape.faces
			if #shape.vertices > 60000 or #shape.faces > 20000 or #shape.faces == 0 then
				bad = `{key} size`
			elseif #shape.normals ~= #shape.vertices or shape.size.Magnitude ~= shape.size.Magnitude then
				bad = `{key} data`
			end
			for _, face in shape.faces do
				if math.max(face[1], face[2], face[3]) > #shape.vertices then
					bad = `{key} index`
				end
			end
		end
		triangles[name] = total
		ok(`{group}/{name} is valid`, #order > 0 and not bad, bad)
	end
end

------------------------------------------------------------ كل زي له كل قطعه وألوانه
local LIMBS = { "UpperTorso", "LowerTorso", "RightUpperArm", "RightLowerArm", "RightFoot", "Head" }
local function covered(names)
	local limbs = {}
	for _, name in names do
		for key in slots[name] do
			limbs[string.split(key, ".")[1]] = true
		end
	end
	return limbs
end
for _, outfit in CharacterGenerator.Outfits do
	for _, face in { "man_a", "elder_b", "woman_a", "child" } do
		local look = {
			outfit = outfit,
			body = if face == "child" then "c" elseif face == "woman_a" then "f" else "m",
			face = face,
			skin = R.env.Color3.fromRGB(190, 140, 100),
			hair = R.env.Color3.fromRGB(20, 20, 20),
			beard = if face == "elder_b" then "gray" elseif face == "man_a" then "short" else "none",
			glasses = false,
			bare = false,
			chevrons = 4,
		}
		local plan = PersonVisual.Plan(look)
		local names = { plan.mesh, face, "hands_" .. look.body, plan.hat }
		local limbs = covered(names)
		for _, limb in LIMBS do
			ok(`{outfit}/{face} covers {limb}`, limbs[limb], plan.mesh)
		end
		ok(
			`{outfit}/{face} covers the legs`,
			(limbs.UpperLeg or limbs.RightUpperLeg) and (limbs.LowerLeg or limbs.RightLowerLeg),
			plan.mesh
		)
		for _, name in names do
			for key in slots[name] do
				local slot = string.split(key, ".")[2]
				if slot ~= "Hair" and not string.match(slot, "^Beard") then
					ok(`{outfit}/{face} paints {name} {slot}`, plan.paint[slot] ~= nil)
				end
			end
		end
	end
end

------------------------------------------------------------ تلبيس كل شخصية فعليًا
local dressed = {}
local player
R.scheduler:spawnAs("client", function()
	for id in NPCs do
		local model = R.service("ServerStorage").CharacterTemplates:FindFirstChild(id):Clone()
		model.Parent = R.workspace
		dressed[id] = model
		PersonVisual.Dress(model)
	end
	player = R.service("StarterPlayer").StarterCharacter:Clone()
	player.Parent = R.workspace
	dressed.PLAYER = player
	PersonVisual.Dress(player)
end)
R.step(40)
local function visible(model)
	local count = 0
	for _, part in model:GetDescendants() do
		if part:IsA("BasePart") and part.Transparency < 1 and part.Parent.Name ~= "Figure" then
			count += 1
		end
	end
	return count
end
for id, model in dressed do
	local figure = model:FindFirstChild("Figure")
	if ok(`{id} is dressed`, figure ~= nil) then
		ok(`{id} hides the blocks`, visible(model) == 0, visible(model))
		local scale = model:GetAttribute("BodyScale")
		local low, high, left, right = math.huge, -math.huge, 0, 0
		local ground = model.HumanoidRootPart.Position - Vector3.new(0, 3 * scale, 0)
		for _, part in figure:GetChildren() do
			local weld = part:FindFirstChildWhichIsA("Weld") or part:FindFirstChildWhichIsA("WeldConstraint")
			ok(`{id} {part.Name} is welded`, weld ~= nil or part:FindFirstChildWhichIsA("JointInstance"))
			local bone = model:FindFirstChild(part:GetAttribute("Limb"))
			local at = (bone.CFrame * weld.C0 * weld.C1:Inverse()).Position - ground
			low, high = math.min(low, at.Y - part.Size.Y / 2), math.max(high, at.Y + part.Size.Y / 2)
			left += if string.find(part.Name, "^Left") then 1 else 0
			right += if string.find(part.Name, "^Right") then 1 else 0
		end
		ok(`{id} stands on the ground`, math.abs(low) < 0.08 * scale, low)
		ok(`{id} has a human height`, high > 5.6 * scale and high < 6.2 * scale, high / scale)
		ok(`{id} is symmetric`, left == right and left >= 5, `{left}/{right}`)
	end
end

------------------------------------------------------------ تغيير الزي
local before = player.Figure
R.scheduler:spawnAs("client", function()
	CharacterGenerator.applyOutfit(player, "military", { chevrons = 2 })
	PersonVisual.Dress(player)
end)
R.step(6)
local ranks = 0
for _, part in player.Figure:GetChildren() do
	ranks += if string.find(part.Name, "Rank") then 1 else 0
end
ok("changing outfit replaces the figure", player.Figure ~= before and before.Parent == nil)
ok("rank marks follow the chevrons", ranks == 2, ranks)
ok("no blocks after changing", visible(player) == 0, visible(player))

------------------------------------------------------------ السيارات
for _, template in R.service("ServerStorage").VehicleTemplates:GetChildren() do
	local car = template:Clone()
	R.scheduler:spawnAs("client", function()
		car.Parent = R.workspace
		CarVisual.Dress(car)
	end)
	R.step(20)
	ok(`{template.Name} is dressed`, car:GetAttribute("Dressed") == true)
	car:Destroy()
end
for _, issue in R.scheduler.errors do
	ok("no errors while dressing", false, `{issue.message} {issue.trace}`)
end

------------------------------------------------------------ الشبكات مقفلة: اللعبة تكمل بالقطع وتخبر صاحبها
local P = Runtime.new({ place = PLACE, rate = 6, meshes = false })
P.startServer()
P.step(1)
P.join("Owner", 1)
P.step(12)
local character = P.player.Character
ok(
	"plain game has no errors",
	#P.scheduler.errors == 0,
	P.scheduler.errors[1] and P.scheduler.errors[1].message
)
ok(
	"plain player keeps the blocks",
	character and not character:FindFirstChild("Figure") and visible(character) > 20
)
local told = false
for _, warning in P.warnings() do
	told = told or string.find(warning.text, "الأشكال الناعمة", 1, true) ~= nil
end
ok("plain game says why", told)

------------------------------------------------------------ شخصان عند نفس النقطة لا يتداخلان، والنائم له سرير
local service = P.require("server", P.service("ServerScriptService").Server.Services.NPCService)
for _, spot in { "MosqueInside", "LivingSofa", "ParkBench", "RestaurantTable" } do
	for _, id in { "mother", "reem", "abu_khaled" } do
		service:Hold(id, spot, "Sitting")
	end
	P.step(1)
	local at = {}
	for id, agent in service.Agents do
		if agent.spot == spot and not agent.formation then
			table.insert(at, { id, agent.position })
		end
	end
	ok(`{spot} holds everyone`, #at >= 3, #at)
	for index, first in at do
		for other = index + 1, #at do
			local gap = (first[2] - at[other][2]).Magnitude
			ok(`{first[1]} and {at[other][1]} are apart at {spot}`, gap > 2, gap)
		end
	end
end
local Spots = P.require("server", P.service("ReplicatedStorage").Shared.Utilities.Spots)
for _, spot in { "MotherBed", "ReemBed", "ClinicPatient", "FahdBed" } do
	local center = Spots.Get(spot).Position
	local under = P.space.raycast(center + Vector3.new(0, 1, 0), Vector3.new(0, -6, 0), function(part)
		return part.CanCollide and part.Transparency < 1
	end)
	ok(
		`{spot} is on a bed`,
		under and (under.Name == "Mattress" or under.Name == "ClinicBed"),
		under and under.Name
	)
end

local heaviest, name = 0, nil
for id, count in triangles do
	if count > heaviest then
		heaviest, name = count, id
	end
end
print(`meshes: {R.meshes.made} built, heaviest set {name} with {heaviest} triangles`)
Check.finish()
