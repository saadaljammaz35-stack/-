--!strict
-- يحوّل الشبكات المضغوطة داخل الملف إلى MeshPart عن طريق EditableMesh، مرة وحدة لكل نموذج.
-- إذا كانت الخاصية مقفلة في إعدادات اللعبة المنشورة أو الذاكرة ما تكفي، تبقى المجسمات المبنية بالقطع.
local AssetService = game:GetService("AssetService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local MeshPack = require(ReplicatedStorage.Shared.Meshes.MeshPack)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)

export type Template = { part: MeshPart, center: Vector3 }
export type Set = { [string]: Template }

local MeshLibrary = {
	Enabled = true,
	Reason = nil :: string?,
	Ready = Signal.new() :: any, -- (المفتاح)
	Stopped = Signal.new() :: any, -- (السبب)
}

local sets: { [string]: Set } = {}
local waiting: { [string]: boolean } = {}
local queue: { { any } } = {}
local working = false

local function build(shape: MeshPack.Shape): MeshPart
	local mesh = (AssetService :: any):CreateEditableMesh()
	assert(mesh, "ذاكرة الشبكات ممتلئة")
	local Attribute = (Enum :: any).MeshAttribute
	local vertices = mesh:BatchAdd(Attribute.Vertex, shape.vertices)
	local normals = mesh:BatchAdd(Attribute.Normal, shape.normals)
	local corners, bends = table.create(#shape.faces), table.create(#shape.faces)
	for index, face in shape.faces do
		corners[index] = { vertices[face[1]], vertices[face[2]], vertices[face[3]] }
		bends[index] = { normals[face[1]], normals[face[2]], normals[face[3]] }
	end
	local faces = mesh:BatchAdd(Attribute.Face, corners)
	mesh:BatchSetFaceAttributes(faces, bends)
	if shape.colors then
		local alphas = table.create(#shape.colors, 1)
		local colors = mesh:BatchAdd(Attribute.Color, shape.colors, alphas)
		local rows = table.create(#shape.faces)
		for index, face in shape.faces do
			rows[index] = { colors[face[1]], colors[face[2]], colors[face[3]] }
		end
		mesh:BatchSetFaceAttributes(faces, rows)
	end
	if shape.uvs then
		local uvs = mesh:BatchAdd(Attribute.UV, shape.uvs)
		local rows = table.create(#shape.faces)
		for index, face in shape.faces do
			rows[index] = { uvs[face[1]], uvs[face[2]], uvs[face[3]] }
		end
		mesh:BatchSetFaceAttributes(faces, rows)
	end
	-- selene: allow(undefined_variable)
	local Contents = Content :: any
	local content = Contents.fromObject(mesh)
	-- المحتوى الثابت يحرر ميزانية التعديل؛ وإذا رفضه المحرك نبقي الشبكة نفسها.
	local ok, result, fixed = pcall(function()
		return (AssetService :: any):CreateDataModelContentAsync(content)
	end)
	if ok and result == (Enum :: any).CreateContentResult.Success and fixed then
		content = fixed
	end
	local part = (AssetService :: any):CreateMeshPartAsync(content, {
		CollisionFidelity = Enum.CollisionFidelity.Box,
		RenderFidelity = Enum.RenderFidelity.Automatic,
	})
	if content == fixed then
		mesh:Destroy()
	end
	part.Size = shape.size
	part.Anchored = false
	part.CanCollide = false
	part.CanTouch = false
	part.CanQuery = false
	part.Massless = true
	part.Material = Enum.Material.SmoothPlastic
	return part
end

-- الجهة اليسرى نسخة معكوسة من اليمنى.
local function mirror(shape: MeshPack.Shape): MeshPack.Shape
	local function flip(list: { Vector3 }): { Vector3 }
		local out: { Vector3 } = {}
		for index, v in list do
			out[index] = Vector3.new(-v.X, v.Y, v.Z)
		end
		return out
	end
	local faces: { { number } } = {}
	for index, face in shape.faces do
		faces[index] = { face[1], face[3], face[2] }
	end
	local copy = table.clone(shape)
	copy.vertices, copy.normals, copy.faces = flip(shape.vertices), flip(shape.normals), faces
	copy.center = shape.center * Vector3.new(-1, 1, 1)
	return copy
end

local FRAME_BUDGET = 0.006 -- ثانية من كل إطار

local function convert(group: string, name: string): Set
	local folder = (ReplicatedStorage.Shared.Meshes :: any)[group]
	local order, texts = MeshPack.Gather(folder, name)
	assert(#order > 0, `لا توجد شبكة باسم {name}`)
	local set: Set = {}
	local began = os.clock()
	local function add(key: string, shape: MeshPack.Shape)
		local part = build(shape)
		part.Name = key
		set[key] = { part = part, center = shape.center }
		if os.clock() - began > FRAME_BUDGET then
			task.wait()
			began = os.clock()
		end
	end
	for _, key in order do
		local shape = MeshPack.Decode(texts[key])
		add(key, shape)
		if group == "People" and string.sub(key, 1, 5) == "Right" then
			add("Left" .. string.sub(key, 6), mirror(shape))
		end
	end
	return set
end

local function work()
	if working then
		return
	end
	working = true
	task.spawn(function()
		while #queue > 0 and MeshLibrary.Enabled do
			local job = table.remove(queue, 1) :: any
			local ok, result = pcall(convert, job[1], job[2])
			if ok then
				sets[job[3]] = result
				MeshLibrary.Ready:Fire(job[3])
			else
				MeshLibrary.Enabled = false
				MeshLibrary.Reason = tostring(result)
				warn(
					"[ZAWAL] الأشكال الناعمة غير مفعلة، واللعبة تكمل بالمجسمات المبنية: "
						.. tostring(result)
				)
				MeshLibrary.Stopped:Fire(MeshLibrary.Reason)
			end
		end
		working = false
	end)
end

-- يرجع القطع فورًا إذا كانت جاهزة، وإلا يضعها في الطابور ويرجع nil.
function MeshLibrary.Get(group: string, name: string): Set?
	local key = `{group}/{name}`
	if sets[key] then
		return sets[key]
	end
	if MeshLibrary.Enabled and not waiting[key] then
		waiting[key] = true
		table.insert(queue, { group, name, key })
		work()
	end
	return nil
end

-- ينفذ العمل الآن أو أول ما تجهز الشبكة.
function MeshLibrary.When(group: string, name: string, callback: (Set) -> ())
	local set = MeshLibrary.Get(group, name)
	if set then
		callback(set)
		return
	end
	local key = `{group}/{name}`
	local connection: any
	connection = MeshLibrary.Ready:Connect(function(ready: string)
		if ready == key then
			connection:Disconnect()
			callback(sets[key])
		end
	end)
end

-- نسخة ملحومة في قطعة. frame موضع أصل النموذج، وscale تكبير على محاوره.
function MeshLibrary.Attach(
	template: Template,
	base: BasePart,
	frame: CFrame,
	scale: Vector3?,
	parent: Instance
): MeshPart
	local part = template.part:Clone()
	local stretch = scale or Vector3.one
	part.Size = template.part.Size * stretch
	local place = frame * CFrame.new(template.center * stretch)
	part.CFrame = place
	local weld = Instance.new("Weld")
	weld.Name = "MeshWeld"
	weld.Part0, weld.Part1 = base, part
	weld.C0 = base.CFrame:ToObjectSpace(place)
	weld.Parent = part
	part.Parent = parent
	return part
end

return MeshLibrary
