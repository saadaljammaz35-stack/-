--!strict
-- حماية الخادم من إغراق الطلبات. Token bucket keyed by player.

local RateLimiter = {}
RateLimiter.__index = RateLimiter

function RateLimiter.new(perSecond: number, burst: number): any
	return setmetatable({ _rate = perSecond, _burst = burst, _buckets = {} }, RateLimiter)
end

function RateLimiter.Allow(self: any, key: any, now: number?): boolean
	local clock = now or os.clock()
	local bucket = self._buckets[key]
	if not bucket then
		bucket = { tokens = self._burst, at = clock }
		self._buckets[key] = bucket
	end
	bucket.tokens = math.min(self._burst, bucket.tokens + (clock - bucket.at) * self._rate)
	bucket.at = clock
	if bucket.tokens < 1 then
		return false
	end
	bucket.tokens -= 1
	return true
end

function RateLimiter.Forget(self: any, key: any)
	self._buckets[key] = nil
end

return RateLimiter
