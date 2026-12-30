--!strict
-- إشارة خفيفة بلا Instances. Lightweight signal; listeners run in their own thread.

export type Connection = { Connected: boolean, Disconnect: (self: Connection) -> () }
export type Signal<T...> = {
	Connect: (self: Signal<T...>, fn: (T...) -> ()) -> Connection,
	Once: (self: Signal<T...>, fn: (T...) -> ()) -> Connection,
	Wait: (self: Signal<T...>) -> T...,
	Fire: (self: Signal<T...>, T...) -> (),
	DisconnectAll: (self: Signal<T...>) -> (),
}

local Signal = {}
Signal.__index = Signal

function Signal.new(): any
	return setmetatable({ _listeners = {} }, Signal)
end

function Signal.Connect(self: any, fn: any): Connection
	local connection: any = { Connected = true, _fn = fn }
	connection.Disconnect = function(c: any)
		if not c.Connected then
			return
		end
		c.Connected = false
		local index = table.find(self._listeners, c)
		if index then
			-- Copy on write, so a disconnect in the middle of Fire never skips a listener.
			local copy = table.clone(self._listeners)
			table.remove(copy, index)
			self._listeners = copy
		end
	end
	local copy = table.clone(self._listeners)
	table.insert(copy, connection)
	self._listeners = copy
	return connection
end

function Signal.Once(self: any, fn: any): Connection
	local connection: Connection
	connection = self:Connect(function(...)
		connection:Disconnect()
		fn(...)
	end)
	return connection
end

function Signal.Wait(self: any): ...any
	local thread = coroutine.running()
	self:Once(function(...)
		task.spawn(thread, ...)
	end)
	return coroutine.yield()
end

function Signal.Fire(self: any, ...: any)
	for _, connection in self._listeners do
		if connection.Connected then
			task.spawn(connection._fn, ...)
		end
	end
end

function Signal.DisconnectAll(self: any)
	for _, connection in self._listeners do
		connection.Connected = false
	end
	self._listeners = {}
end

return Signal
