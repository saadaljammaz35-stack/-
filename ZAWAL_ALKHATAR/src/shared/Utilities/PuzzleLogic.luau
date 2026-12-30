--!strict
-- مهمة الدفاع الخيالية: توليد الألغاز وتصحيحها على الخادم.
-- أربعة أنواع: مطابقة رموز، تسلسل، تنسيق الفريق، والتوقيت. لا علاقة لها بأي إجراء حقيقي.

local EmergencyConfig = require(script.Parent.Parent.Config.EmergencyConfig)
local TableUtil = require(script.Parent.TableUtil)

export type Round = {
	index: number,
	kind: string,
	seconds: number,
	public: any, -- ما يراه اللاعب
	secret: any, -- الجواب يبقى على الخادم
}

local PuzzleLogic = {}
PuzzleLogic.Kinds = { "match", "sequence", "team", "timing" }

local function pick(rng: Random, count: number): { number }
	local pool = {}
	for index = 1, #EmergencyConfig.Defense.Symbols do
		table.insert(pool, index)
	end
	TableUtil.shuffle(pool, rng)
	local result = {}
	for index = 1, count do
		table.insert(result, pool[(index - 1) % #pool + 1])
	end
	return result
end

local function sameList(a: any, b: { number }): boolean
	if type(a) ~= "table" or #a ~= #b then
		return false
	end
	for index, value in b do
		if a[index] ~= value then
			return false
		end
	end
	return true
end

function PuzzleLogic.makeRound(index: number, difficulty: any, rng: Random): Round
	local kind = PuzzleLogic.Kinds[(index - 1) % #PuzzleLogic.Kinds + 1]
	local seconds = difficulty.seconds
	if kind == "match" then
		local code = pick(rng, difficulty.codeLength)
		local options = { code }
		-- Decoys differ from the code by a swap or one symbol, so the player must actually read it.
		while #options < 6 do
			local decoy = table.clone(code)
			if rng:NextNumber() < 0.5 and #decoy > 1 then
				local a = rng:NextInteger(1, #decoy)
				local b = a % #decoy + 1
				decoy[a], decoy[b] = decoy[b], decoy[a]
			else
				decoy[rng:NextInteger(1, #decoy)] = rng:NextInteger(1, #EmergencyConfig.Defense.Symbols)
			end
			local duplicate = false
			for _, existing in options do
				if sameList(existing, decoy) then
					duplicate = true
				end
			end
			if not duplicate then
				table.insert(options, decoy)
			end
		end
		TableUtil.shuffle(options, rng)
		local answer = 0
		for optionIndex, option in options do
			if sameList(option, code) then
				answer = optionIndex
			end
		end
		return {
			index = index,
			kind = kind,
			seconds = seconds,
			public = { code = code, options = options },
			secret = answer,
		}
	elseif kind == "sequence" then
		local order = {}
		for _ = 1, difficulty.sequence do
			table.insert(order, rng:NextInteger(1, 4))
		end
		return {
			index = index,
			kind = kind,
			seconds = seconds + difficulty.sequence,
			public = { order = order, pads = 4 },
			secret = order,
		}
	elseif kind == "team" then
		-- كل فرد في الفريق له تخصص، وكل قطاع يطلب تخصصًا.
		local skills = pick(rng, 3)
		local needs = table.clone(skills)
		TableUtil.shuffle(needs, rng)
		local answer = {}
		for sector, need in needs do
			answer[sector] = table.find(skills, need) :: number
		end
		return {
			index = index,
			kind = kind,
			seconds = seconds,
			public = { skills = skills, needs = needs },
			secret = answer,
		}
	end
	local center = rng:NextNumber(0.25, 0.85)
	local width = math.clamp(0.2 - index * 0.007, 0.1, 0.2)
	return {
		index = index,
		kind = "timing",
		seconds = seconds,
		public = { center = center, width = width, period = math.max(1.1, 2.1 - index * 0.08) },
		secret = { center = center, width = width },
	}
end

function PuzzleLogic.check(round: Round, answer: any): boolean
	if round.kind == "match" then
		return answer == round.secret
	elseif round.kind == "sequence" or round.kind == "team" then
		return sameList(answer, round.secret)
	elseif round.kind == "timing" then
		return type(answer) == "number"
			and answer == answer
			and math.abs(answer - round.secret.center) <= round.secret.width / 2 + 0.02
	end
	return false
end

-- الجواب الصحيح لأغراض الاختبار الآلي فقط (الخادم لا يرسله أبدًا).
function PuzzleLogic.solve(round: Round): any
	return if round.kind == "timing" then round.secret.center else round.secret
end

function PuzzleLogic.grade(correct: number, total: number, speed: number): (string, number)
	local score = if total == 0 then 0 else (correct / total) * 0.8 + math.clamp(speed, 0, 1) * 0.2
	for _, entry in EmergencyConfig.Defense.GradeThresholds do
		if score >= (entry[2] :: number) then
			return entry[1] :: string, score
		end
	end
	return "مقبول", score
end

return PuzzleLogic
