-- بديل EditableMesh وخدمة الأصول: يتحقق من الأرقام والحدود مثل المحرك، ويحفظ الشكل للمعاينة.
local Enum = require("@lune/roblox").Enum
local VERTICES, TRIANGLES = 60000, 20000

return function(R, I, S)
	local stats = { made = 0, triangles = 0, live = 0, peak = 0 }
	R.meshes = stats

	local Mesh = {}
	Mesh.__index = Mesh
	local BIT = { Vertex = 1, Normal = 2, UV = 3, Color = 4, Face = 5 }
	local EXPECT = { Vertex = "Vector3", Normal = "Vector3", UV = "Vector2", Color = "Color3" }
	-- الأرقام في المحرك ليست 1..n، فنزيحها حتى ينكشف أي كود يفترض ذلك.
	local function id(kind, index)
		return BIT[kind] * 2 ^ 32 + index
	end
	local function check(self, kind, value)
		local index = value - BIT[kind] * 2 ^ 32
		assert(index >= 1 and index <= #self[kind], `invalid {kind} id {value}`)
		return index
	end
	function Mesh:BatchAdd(attribute, data, alphas)
		assert(not self.dead, "mesh destroyed")
		local kind = attribute.Name
		local list, ids = self[kind], table.create(#data)
		for index, value in data do
			if kind == "Face" then
				assert(#value == 3, "face needs three vertices")
				local a, b, c =
					check(self, "Vertex", value[1]),
					check(self, "Vertex", value[2]),
					check(self, "Vertex", value[3])
				assert(a ~= b and b ~= c and a ~= c, "degenerate face")
				value = { v = { a, b, c } }
			else
				assert(I.typeof(value) == EXPECT[kind], `{kind} expects {EXPECT[kind]}`)
				assert(value == value, "NaN")
			end
			table.insert(list, value)
			ids[index] = id(kind, #list)
		end
		if kind == "Color" then
			assert(alphas == nil or #alphas == #data, "alphas length")
		end
		assert(#self.Vertex <= VERTICES, "too many vertices")
		assert(#self.Face <= TRIANGLES, "too many triangles")
		return ids
	end
	function Mesh:BatchSetFaceAttributes(faces, rows)
		assert(#faces == #rows, "rows length")
		for index, face in faces do
			local row = rows[index]
			assert(#row == 3, "three corners")
			local kind
			for name, bit in BIT do
				kind = if row[1] // 2 ^ 32 == bit then name else kind
			end
			assert(kind and kind ~= "Vertex" and kind ~= "Face", "bad attribute id")
			self.Face[check(self, "Face", face)][kind] =
				{ check(self, kind, row[1]), check(self, kind, row[2]), check(self, kind, row[3]) }
		end
	end
	function Mesh:Destroy()
		if not self.dead then
			self.dead = true
			stats.live -= #self.Face
		end
	end

	local methods = I.classInfo("AssetService").methods
	local function allowed()
		if R.options.meshes == false then
			error("EditableMesh is not enabled for this experience")
		end
	end
	function methods.CreateEditableMesh()
		allowed()
		return setmetatable(
			{ __kind = "EditableMesh", Vertex = {}, Normal = {}, UV = {}, Color = {}, Face = {} },
			Mesh
		)
	end
	function methods.CreateDataModelContentAsync(_, content)
		assert(content.__kind == "Content", "Content expected")
		S:wait(0)
		local shape = table.clone(content.mesh)
		return Enum.CreateContentResult.Success, { __kind = "Content", mesh = shape }
	end
	function methods.CreateMeshPartAsync(_, content, fidelity)
		assert(content.__kind == "Content" and content.mesh, "Content expected")
		assert(fidelity == nil or I.typeof(fidelity) == "table")
		S:wait(0)
		local part = I.new("MeshPart")
		local mesh = content.mesh
		local lo, hi = mesh.Vertex[1], mesh.Vertex[1]
		for _, v in mesh.Vertex do
			lo, hi = lo:Min(v), hi:Max(v)
		end
		-- المحرك يوسّط الشبكة على صندوقها.
		assert(((lo + hi) / 2).Magnitude < 0.02, "mesh is not centred")
		part.Size = hi - lo
		rawset(part, "_shape", mesh)
		stats.made += 1
		stats.triangles += #mesh.Face
		stats.live += #mesh.Face
		stats.peak = math.max(stats.peak, stats.live)
		return part
	end
	return {
		none = { __kind = "Content" },
		fromObject = function(object)
			return { __kind = "Content", mesh = object }
		end,
		fromUri = function(uri)
			return { __kind = "Content", uri = uri }
		end,
	}
end
