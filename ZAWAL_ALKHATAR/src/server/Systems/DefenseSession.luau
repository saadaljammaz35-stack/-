--!strict
-- جلسة مهمة الدفاع الخيالية: ألغاز متتابعة، سلامة الدرع، ودرجة أداء. التصحيح كله على الخادم.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local EmergencyConfig = require(ReplicatedStorage.Shared.Config.EmergencyConfig)
local PuzzleLogic = require(ReplicatedStorage.Shared.Utilities.PuzzleLogic)
local Signal = require(ReplicatedStorage.Shared.Utilities.Signal)

export type Result = {
	success: boolean,
	grade: string,
	score: number,
	correct: number,
	total: number,
	integrity: number,
	cancelled: boolean,
}

local DefenseSession = {}
DefenseSession.__index = DefenseSession

function DefenseSession.new(
	difficultyName: string,
	options: { seed: number?, bonusSeconds: number?, send: (any) -> () }
): any
	local difficulty = (EmergencyConfig.Defense.Difficulty :: any)[difficultyName]
	assert(difficulty, `unknown difficulty {difficultyName}`)
	return setmetatable({
		difficulty = difficulty,
		name = difficultyName,
		bonus = options.bonusSeconds or 0,
		send = options.send,
		rng = Random.new(options.seed or os.clock() * 1000),
		integrity = difficulty.integrity,
		round = nil,
		cancelled = false,
		_answer = Signal.new(),
	}, DefenseSession)
end

function DefenseSession.Answer(self: any, index: number, answer: any)
	if self.round and self.round.index == index then
		self._answer:Fire(answer, false)
	end
end

function DefenseSession.Cancel(self: any)
	self.cancelled = true
	self._answer:Fire(nil, true)
end

function DefenseSession.Run(self: any): Result
	local config = EmergencyConfig.Defense
	local total: number = self.difficulty.rounds
	local correct, speedTotal = 0, 0
	self.send({ kind = "start", total = total, integrity = self.integrity, symbols = config.Symbols })
	task.wait(2)
	for index = 1, total do
		if self.cancelled then
			break
		end
		local round = PuzzleLogic.makeRound(index, self.difficulty, self.rng)
		local seconds = round.seconds + self.bonus
		self.round = round
		self.send({
			kind = "round",
			index = index,
			total = total,
			type = round.kind,
			data = round.public,
			seconds = seconds,
			integrity = self.integrity,
		})
		local started = os.clock()
		local timer = task.delay(seconds + 1.2, function() -- سماح لتأخير الشبكة
			self._answer:Fire(nil, true)
		end)
		local answer, timeout = self._answer:Wait()
		pcall(task.cancel, timer)
		self.round = nil
		if self.cancelled then
			break
		end
		local ok = not timeout and PuzzleLogic.check(round, answer)
		if ok then
			correct += 1
			speedTotal += 1 - math.clamp((os.clock() - started) / seconds, 0, 1)
			self.integrity = math.min(100, self.integrity + config.CorrectHeal)
		else
			self.integrity =
				math.max(0, self.integrity - (if timeout then config.TimeoutDamage else config.WrongDamage))
		end
		self.send({ kind = "result", index = index, ok = ok, timeout = timeout, integrity = self.integrity })
		task.wait(1.1)
		if self.integrity <= 0 then
			break
		end
	end
	local success = not self.cancelled and self.integrity > 0 and correct >= math.ceil(total / 2)
	local grade, score = PuzzleLogic.grade(correct, total, if correct > 0 then speedTotal / correct else 0)
	local result: Result = {
		success = success,
		grade = if success then grade else "لم تنجح",
		score = score,
		correct = correct,
		total = total,
		integrity = self.integrity,
		cancelled = self.cancelled,
	}
	self.send({
		kind = "finish",
		success = success,
		grade = result.grade,
		correct = correct,
		total = total,
		integrity = self.integrity,
		cancelled = self.cancelled,
	})
	return result
end

return DefenseSession
