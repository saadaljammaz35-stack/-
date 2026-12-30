-- زمن افتراضي ومجدول خيوط: دقيقة من اللعب تُحاكى في أجزاء من الثانية، وكل خيط يعرف جهته (خادم/عميل).
local Scheduler = {}
Scheduler.__index = Scheduler

function Scheduler.new()
	return setmetatable({
		now = 0,
		side = "server",
		errors = {},
		_heap = {},
		_seq = 0,
		_sides = setmetatable({}, { __mode = "k" }),
		_cancelled = setmetatable({}, { __mode = "k" }),
		_deferred = {},
		_source = setmetatable({}, { __mode = "k" }),
		cpu = { server = 0, client = 0 },
	}, Scheduler)
end

local function less(a, b)
	return if a.at == b.at then a.seq < b.seq else a.at < b.at
end

function Scheduler:_push(item)
	local heap = self._heap
	self._seq += 1
	item.seq = self._seq
	local i = #heap + 1
	heap[i] = item
	while i > 1 do
		local p = i // 2
		if not less(heap[i], heap[p]) then
			break
		end
		heap[i], heap[p] = heap[p], heap[i]
		i = p
	end
end

function Scheduler:_pop()
	local heap = self._heap
	local top, last = heap[1], table.remove(heap)
	if #heap > 0 then
		heap[1] = last
		local i = 1
		while true do
			local s = i
			for c = i * 2, i * 2 + 1 do
				if heap[c] and less(heap[c], heap[s]) then
					s = c
				end
			end
			if s == i then
				break
			end
			heap[i], heap[s] = heap[s], heap[i]
			i = s
		end
	end
	return top
end

function Scheduler:resume(thread, ...)
	if self._cancelled[thread] or coroutine.status(thread) == "dead" then
		return
	end
	local previous = self.side
	self.side = self._sides[thread] or previous
	local side = self.side
	local ok, message = coroutine.resume(thread, ...)
	self.side = previous
	if not ok then
		table.insert(self.errors, {
			side = side,
			at = self.now,
			message = tostring(message),
			trace = debug.traceback(thread),
		})
	end
end

function Scheduler:thread(fn, side)
	if type(fn) == "thread" then
		return fn
	end
	assert(type(fn) == "function", "task expects a function or thread")
	local thread = coroutine.create(fn)
	self._sides[thread] = side or self.side
	self._source[thread] = fn
	return thread
end

function Scheduler:spawn(fn, ...)
	local thread = self:thread(fn)
	self:resume(thread, ...)
	return thread
end

function Scheduler:spawnAs(side, fn, ...)
	local thread = self:thread(fn, side)
	self:resume(thread, ...)
	return thread
end

function Scheduler:defer(fn, ...)
	local thread = self:thread(fn)
	table.insert(self._deferred, { thread = thread, args = table.pack(...) })
	return thread
end

function Scheduler:delay(seconds, fn, ...)
	local thread = self:thread(fn)
	self:_push({ at = self.now + math.max(seconds or 0, 1 / 60), thread = thread, args = table.pack(...) })
	return thread
end

function Scheduler:wait(seconds)
	local thread = coroutine.running()
	local started = self.now
	self:_push({ at = self.now + math.max(seconds or 0, 1 / 60), thread = thread, args = { n = 0 } })
	coroutine.yield()
	return self.now - started
end

function Scheduler:cancel(thread)
	if coroutine.status(thread) == "running" or coroutine.status(thread) == "normal" then
		error("cannot cancel thread", 2)
	end
	self._cancelled[thread] = true
end

function Scheduler:flush()
	local guard = 0
	while #self._deferred > 0 do
		local batch = self._deferred
		self._deferred = {}
		for _, item in batch do
			self:resume(item.thread, table.unpack(item.args, 1, item.args.n))
		end
		guard += 1
		if guard > 200 then
			error("deferred event loop does not settle (re-entrancy limit)")
		end
	end
end

-- يشغل كل ما حان وقته حتى الزمن المطلوب.
function Scheduler:advance(to)
	self:flush()
	while self._heap[1] and self._heap[1].at <= to do
		local item = self:_pop()
		self.now = math.max(self.now, item.at)
		local began = os.clock()
		local side = self._sides[item.thread] or "server"
		self:resume(item.thread, table.unpack(item.args, 1, item.args.n))
		self:flush()
		self.cpu[side] = (self.cpu[side] or 0) + os.clock() - began
		if self.onThread then
			self.onThread(self._source[item.thread], began)
		end
	end
	self.now = to
end

return Scheduler
