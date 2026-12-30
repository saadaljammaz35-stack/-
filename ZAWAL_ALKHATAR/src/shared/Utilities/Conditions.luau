--!strict
-- شروط القصة والحوار كبيانات: { flag = "x" }، { relation = { "mother", 70 } }، { all = {...} } ...
local Conditions = {}

function Conditions.check(condition: any, profile: any): boolean
	if condition == nil then
		return true
	end
	if condition.all then
		for _, item in condition.all do
			if not Conditions.check(item, profile) then
				return false
			end
		end
		return true
	end
	if condition.any then
		for _, item in condition.any do
			if Conditions.check(item, profile) then
				return true
			end
		end
		return false
	end
	if condition["not"] then
		return not Conditions.check(condition["not"], profile)
	end
	if condition.flag then
		local value = profile.story.flags[condition.flag]
		if condition.is ~= nil then
			return value == condition.is
		elseif condition.atLeast then
			return (tonumber(value) or 0) >= condition.atLeast
		end
		return value ~= nil and value ~= false
	end
	if condition.relation then
		return (profile.relationships[condition.relation[1]] or 0) >= condition.relation[2]
	end
	if condition.stat then
		return (profile[condition.stat[1]] or 0) >= condition.stat[2]
	end
	if condition.item then
		return (profile.inventory[condition.item] or 0) > 0
	end
	error("unknown condition")
end

return Conditions
