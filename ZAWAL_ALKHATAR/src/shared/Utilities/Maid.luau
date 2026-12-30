--!strict
-- تنظيف الاتصالات والكائنات. Owns connections/instances/callbacks and releases them together.

export type Maid = {
	Add: (self: Maid, task: any) -> any,
	Set: (self: Maid, key: string, task: any) -> (),
	Clean: (self: Maid) -> (),
}

local Maid = {}
Maid.__index = Maid

local function release(item: any)
	local kind = typeof(item)
	if kind == "function" then
		item()
	elseif kind == "thread" then
		pcall(task.cancel, item)
	elseif kind == "RBXScriptConnection" then
		item:Disconnect()
	elseif kind == "Instance" then
		item:Destroy()
	elseif kind == "table" then
		for _, method in { "Disconnect", "Clean", "Destroy" } do
			local fn: any = (item :: any)[method]
			if fn then
				fn(item)
				break
			end
		end
	end
end

function Maid.new(): Maid
	return (setmetatable({ _items = {}, _keyed = {} }, Maid) :: any) :: Maid
end

function Maid.Add(self: any, item: any): any
	table.insert(self._items, item)
	return item
end

function Maid.Set(self: any, key: string, item: any)
	local previous = self._keyed[key]
	self._keyed[key] = item
	if previous ~= nil then
		release(previous)
	end
end

function Maid.Clean(self: any)
	local items, keyed = self._items, self._keyed
	self._items, self._keyed = {}, {}
	for index = #items, 1, -1 do
		release(items[index])
	end
	for _, item in keyed do
		release(item)
	end
end

return Maid
