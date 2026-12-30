-- محمّل بسيط: يحاكي شجرة Rojo من الملفات ويشغل وحدات src داخل Lune بكائنات Roblox حقيقية (بدون فيزياء).
local fs = require("@lune/fs")
local luau = require("@lune/luau")
local roblox = require("@lune/roblox")

local Loader = {}

local function node(name, parent, path)
	local self = { Name = name, _children = {}, _path = path, _parent = parent }
	function self:GetChildren()
		local list = {}
		for _, child in self._children do
			table.insert(list, child)
		end
		table.sort(list, function(a, b)
			return a.Name < b.Name
		end)
		return list
	end
	function self:FindFirstChild(key)
		return self._children[key]
	end
	function self:WaitForChild(key)
		return self._children[key]
	end
	function self:IsA(class)
		return class == "ModuleScript" and self._path ~= nil
	end
	return setmetatable(self, {
		__index = function(_, key)
			if key == "Parent" then
				return parent
			end
			local child = rawget(self, "_children")[key]
			if child then
				return child
			end
			error(`{name} has no child {key}`, 2)
		end,
	})
end

local function scan(name, parent, dir)
	local folder = node(name, parent)
	for _, entry in fs.readDir(dir) do
		local full = `{dir}/{entry}`
		if fs.isDir(full) then
			folder._children[entry] = scan(entry, folder, full)
		elseif
			entry:match("%.luau$")
			and not entry:match("%.server%.luau$")
			and not entry:match("%.client%.luau$")
			and not entry:match("%.spec%.luau$")
		then
			local module = entry:gsub("%.luau$", "")
			folder._children[module] = node(module, folder, full)
		end
	end
	return folder
end

function Loader.new(root)
	local storage = node("ReplicatedStorage", nil)
	storage._children.Shared = scan("Shared", storage, root .. "/src/shared")
	storage._children.WorldGen = scan("WorldGen", storage, root .. "/src/world")
	local server = node("ServerStorage", nil)
	server._children.WorldData = scan("WorldData", server, root .. "/src/worlddata")
	local cache = {}
	local env
	local function requireNode(target)
		assert(type(target) == "table" and rawget(target, "_path"), "require expects a module node")
		if cache[target] == nil then
			local source = fs.readFile(target._path)
			local scoped = setmetatable({ script = target }, { __index = env })
			local chunk = luau.load(source, {
				debugName = target._path,
				environment = scoped,
				injectGlobals = false,
				codegenEnabled = true,
			})
			cache[target] = chunk()
		end
		return cache[target]
	end
	local services = { ReplicatedStorage = storage, ServerStorage = server }
	env = setmetatable({
		require = requireNode,
		game = {
			GetService = function(_, name)
				return assert(services[name], name)
			end,
		},
		task = require("@lune/task"),
		Random = nil,
	}, {
		__index = function(_, key)
			return roblox[key] or getfenv()[key]
		end,
	})
	-- Lune's roblox library has no Random; Luau's own math.random is seeded globally, so use a small PCG.
	env.Random = Loader.Random
	return {
		require = requireNode,
		shared = storage._children.Shared,
		world = storage._children.WorldGen,
		data = server._children.WorldData,
		env = env,
	}
end

local PCG = {}
PCG.__index = PCG
function PCG.new(seed)
	local state = (math.floor(seed or os.clock() * 1e6) * 1103515245 + 12345) % 4294967296
	local self = setmetatable({ s = state }, PCG)
	for _ = 1, 3 do
		self:_next()
	end
	return self
end
function PCG:_next()
	-- 32-bit LCG split to stay inside double precision
	local lo = (self.s % 65536) * 1664525
	local hi = (math.floor(self.s / 65536) * 1664525) % 65536
	self.s = (hi * 65536 + lo + 1013904223) % 4294967296
	return math.floor(self.s / 256) / 16777216
end
function PCG:NextNumber(a, b)
	local u = self:_next()
	return if a then a + (b - a) * u else u
end
function PCG:NextInteger(a, b)
	return a + math.floor(self:_next() * (b - a + 1))
end
function PCG:NextUnitVector()
	local z, t = self:NextNumber(-1, 1), self:NextNumber(0, 2 * math.pi)
	local r = math.sqrt(1 - z * z)
	return roblox.Vector3.new(r * math.cos(t), r * math.sin(t), z)
end
Loader.Random = PCG

return Loader
