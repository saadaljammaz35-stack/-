--!strict
-- إعادة المحاولة بتأخير متزايد. Exponential backoff with a bounded number of attempts.

local Retry = {}

export type Options = {
	attempts: number,
	baseDelay: number,
	maxDelay: number?,
	onError: ((any, number) -> ())?,
}

function Retry.run<T>(options: Options, fn: () -> T): (boolean, T | string)
	local lastError: any = "no attempts"
	for attempt = 1, options.attempts do
		local ok, result = pcall(fn)
		if ok then
			return true, result
		end
		lastError = result
		if options.onError then
			options.onError(result, attempt)
		end
		if attempt < options.attempts then
			local delayTime = options.baseDelay * 2 ^ (attempt - 1)
			task.wait(math.min(delayTime, options.maxDelay or 30))
		end
	end
	return false, tostring(lastError)
end

return Retry
