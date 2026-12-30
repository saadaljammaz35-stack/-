--!strict
-- تجميع الكائنات لإعادة الاستخدام بدل الإنشاء والحذف المستمر.

export type Pool<T> = {
	Get: (self: Pool<T>) -> T,
	Release: (self: Pool<T>, item: T) -> (),
	Destroy: (self: Pool<T>) -> (),
	Size: (self: Pool<T>) -> (number, number),
}

local ObjectPool = {}
ObjectPool.__index = ObjectPool

function ObjectPool.new(
	create: () -> any,
	reset: ((any) -> ())?,
	dispose: ((any) -> ())?,
	limit: number?
): any
	return setmetatable({
		_create = create,
		_reset = reset,
		_dispose = dispose,
		_limit = limit or 64,
		_free = {},
		_used = {},
		_usedCount = 0,
	}, ObjectPool)
end

function ObjectPool.Get(self: any): any
	local item = table.remove(self._free)
	if item == nil then
		item = self._create()
	end
	self._used[item] = true
	self._usedCount += 1
	return item
end

function ObjectPool.Release(self: any, item: any)
	if not self._used[item] then
		return
	end
	self._used[item] = nil
	self._usedCount -= 1
	local reset: any, dispose: any = self._reset, self._dispose
	if reset then
		reset(item)
	end
	if #self._free < self._limit then
		table.insert(self._free, item)
	elseif dispose then
		dispose(item)
	end
end

function ObjectPool.Size(self: any): (number, number)
	return self._usedCount, #self._free
end

function ObjectPool.Destroy(self: any)
	local dispose: any = self._dispose
	if dispose then
		for item in self._used do
			dispose(item)
		end
		for _, item in self._free do
			dispose(item)
		end
	end
	self._used, self._free, self._usedCount = {}, {}, 0
end

return ObjectPool
