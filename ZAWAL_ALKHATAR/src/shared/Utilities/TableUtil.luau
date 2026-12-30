--!strict

local TableUtil = {}

function TableUtil.deepCopy<T>(value: T): T
	if type(value) ~= "table" then
		return value :: any
	end
	local copy = {}
	for key, item in value :: any do
		copy[key] = TableUtil.deepCopy(item)
	end
	return copy :: any
end

-- يضيف المفاتيح الناقصة فقط ولا يمس ما حُفظ. Fills missing keys; never overwrites saved data.
function TableUtil.reconcile(target: any, template: any): any
	for key, default in template do
		local current = target[key]
		if current == nil then
			target[key] = TableUtil.deepCopy(default)
		elseif type(current) == "table" and type(default) == "table" and #default == 0 then
			TableUtil.reconcile(current, default)
		end
	end
	return target
end

function TableUtil.count(map: { [any]: any }): number
	local total = 0
	for _ in map do
		total += 1
	end
	return total
end

function TableUtil.keys(map: { [any]: any }): { any }
	local list = {}
	for key in map do
		table.insert(list, key)
	end
	return list
end

function TableUtil.shuffle(list: { any }, rng: Random): { any }
	for index = #list, 2, -1 do
		local other = rng:NextInteger(1, index)
		list[index], list[other] = list[other], list[index]
	end
	return list
end

return TableUtil
