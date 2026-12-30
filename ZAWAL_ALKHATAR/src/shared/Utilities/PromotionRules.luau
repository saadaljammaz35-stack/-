--!strict
-- قواعد الترقية: دالة نقية تعيد الشروط الناقصة حتى يعرف اللاعب ما ينقصه.

local RanksConfig = require(script.Parent.Parent.Config.RanksConfig)

local PromotionRules = {}

export type Requirement = { key: string, name: string, current: number, needed: number, met: boolean }

function PromotionRules.next(rank: number): any
	return RanksConfig[rank + 1]
end

function PromotionRules.evaluate(profile: any): (boolean, { Requirement })
	local target = RanksConfig[profile.rank + 1]
	if not target or profile.service.retired then
		return false, {}
	end
	local list: { Requirement } = {}
	local ready = true
	local function check(key: string, name: string, current: number, needed: number)
		local met = current >= needed
		ready = ready and met
		table.insert(list, { key = key, name = name, current = current, needed = needed, met = met })
	end
	check("xp", "الخبرة", profile.xp, target.requirements.xp)
	check("discipline", "الانضباط", profile.discipline, target.requirements.discipline)
	check("reputation", "السمعة", profile.reputation, target.requirements.reputation)
	check("shifts", "المناوبات", profile.service.shifts, target.requirements.shifts)
	return ready, list
end

return PromotionRules
