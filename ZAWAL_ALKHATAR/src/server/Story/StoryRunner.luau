--!strict
-- مفسّر خطوات القصة. منطق نقي: لا يعرف شيئًا عن اللاعب أو العالم، والمعالجات تُمرر له.
-- state = { chapter, step, flags, completed, endings, finished, context }
-- كل خطوة لها type. الخطوات البنيوية (label, goto, branch, flag, checkpoint, ending) تُنفذ هنا.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Conditions = require(ReplicatedStorage.Shared.Utilities.Conditions)

local StoryRunner = {}
StoryRunner.__index = StoryRunner

export type Step = { type: string, [string]: any }
export type Chapter = { number: number, title: string, subtitle: string, steps: { Step } }

local STRUCTURAL =
	{ label = true, ["goto"] = true, branch = true, flag = true, checkpoint = true, ending = true }

-- يفحص الفصل قبل التشغيل: كل goto له label، وكل نوع خطوة معروف.
function StoryRunner.validate(chapter: Chapter, handlers: { [string]: any }): { string }
	local problems, labels = {}, {}
	for index, step in chapter.steps do
		if step.type == "label" then
			if labels[step.name] then
				table.insert(problems, `duplicate label {step.name}`)
			end
			labels[step.name] = index
		end
	end
	for index, step in chapter.steps do
		if not STRUCTURAL[step.type] and not handlers[step.type] then
			table.insert(problems, `step {index}: unknown type {step.type}`)
		end
		for _, target in
			{
				step.type == "goto" and step.to or false,
				step.type == "branch" and step.yes or false,
				step.type == "branch" and step.no or false,
			} :: { any }
		do
			if target and not labels[target] then
				table.insert(problems, `step {index}: missing label {target}`)
			end
		end
	end
	return problems
end

function StoryRunner.new(
	chapters: { Chapter },
	handlers: { [string]: any },
	profile: any,
	hooks: {
		checkpoint: (() -> ())?,
		chapterStart: ((Chapter) -> ())?,
		chapterEnd: ((Chapter) -> ())?,
		ending: ((string) -> ())?,
	}
): any
	return setmetatable({
		chapters = chapters,
		handlers = handlers,
		profile = profile,
		state = profile.story,
		hooks = hooks,
		running = false,
		cancelled = false,
		executed = 0,
	}, StoryRunner)
end

local function indexOfLabel(chapter: Chapter, name: string): number
	for index, step in chapter.steps do
		if step.type == "label" and step.name == name then
			return index
		end
	end
	error(`label {name} not found in chapter {chapter.number}`)
end

-- قيمة تبقى سارية بعد نقطة الحفظ (الملابس، الساعة، مكان الشخصيات...).
function StoryRunner.Remember(self: any, key: string, value: any)
	self.state.context[key] = value
end

function StoryRunner.Cancel(self: any)
	self.cancelled = true
end

-- يعيد السياق المحفوظ قبل متابعة القصة من نقطة الحفظ.
function StoryRunner.Resume(self: any)
	local order = { "clock", "outfit", "weather", "emergency", "npcs", "casts", "vehicle", "place" }
	for _, key in order do
		local value = self.state.context[key]
		if value ~= nil and self.handlers.restore[key] then
			self.handlers.restore[key](value, self)
		end
	end
end

function StoryRunner._checkpoint(self: any, nextStep: number)
	self.state.step = nextStep
	if self.hooks.checkpoint then
		self.hooks.checkpoint()
	end
end

-- ينفذ حتى نهاية القصة أو الإلغاء. يعيد true إذا اكتملت كل الفصول.
function StoryRunner.Run(self: any): boolean
	assert(not self.running, "runner already running")
	self.running = true
	local state = self.state
	while not self.cancelled do
		local chapter: Chapter? = self.chapters[state.chapter]
		if not chapter then
			state.finished = true
			break
		end
		local onStart: any = self.hooks.chapterStart
		if state.step <= 1 and onStart then
			onStart(chapter)
		end
		local index = math.max(1, state.step)
		while index <= #chapter.steps and not self.cancelled do
			local step: any = chapter.steps[index]
			self.executed += 1
			local nextIndex = index + 1
			if step.type == "goto" then
				nextIndex = indexOfLabel(chapter, step.to)
			elseif step.type == "branch" then
				local target = if Conditions.check(step.when, self.profile) then step.yes else step.no
				if target then
					nextIndex = indexOfLabel(chapter, target)
				end
			elseif step.type == "flag" then
				state.flags[step.key] = if step.add
					then (tonumber(state.flags[step.key]) or 0) + step.add
					elseif step.value == nil then true
					else step.value
			elseif step.type == "checkpoint" then
				self:_checkpoint(nextIndex)
			elseif step.type == "ending" then
				state.endings[step.id] = true
				state.flags.ending = step.id
				if self.hooks.ending then
					self.hooks.ending(step.id)
				end
			elseif step.type ~= "label" then
				local jump = self.handlers[step.type](step, self)
				if self.cancelled then
					break
				end
				if type(jump) == "string" then
					nextIndex = indexOfLabel(chapter, jump)
				end
				if step.type == "objective" or step.type == "defense" then
					-- كل هدف منجز نقطة حفظ تلقائية.
					self:_checkpoint(nextIndex)
				end
			end
			index = nextIndex
		end
		if self.cancelled then
			break
		end
		state.completed[`chapter{chapter.number}`] = true
		state.chapter += 1
		state.step = 1
		if self.hooks.chapterEnd then
			self.hooks.chapterEnd(chapter)
		end
		if self.hooks.checkpoint then
			self.hooks.checkpoint()
		end
	end
	self.running = false
	return state.finished == true
end

return StoryRunner
