--!strict
-- آلة حالات عامة تستخدمها الشخصيات والطوارئ والمرور.
-- Generic finite state machine. Illegal transitions are refused, never silently applied.

local Signal = require(script.Parent.Signal)

export type Definition = {
	initial: string,
	transitions: { [string]: { string } },
	onEnter: { [string]: (machine: any, previous: string, payload: any?) -> () }?,
	onExit: { [string]: (machine: any, nextState: string) -> () }?,
}

local StateMachine = {}
StateMachine.__index = StateMachine

function StateMachine.new(definition: Definition): any
	assert(definition.transitions[definition.initial], `unknown initial state {definition.initial}`)
	for from, targets in definition.transitions do
		for _, target in targets do
			assert(definition.transitions[target], `transition {from} -> {target} has no target state`)
		end
	end
	return setmetatable({
		State = definition.initial,
		Changed = Signal.new(),
		_definition = definition,
		_history = { definition.initial },
	}, StateMachine)
end

function StateMachine.Can(self: any, target: string): boolean
	return table.find(self._definition.transitions[self.State], target) ~= nil
end

function StateMachine.Go(self: any, target: string, payload: any?): (boolean, string?)
	if target == self.State then
		return false, "already in state"
	end
	if not self:Can(target) then
		return false, `illegal transition {self.State} -> {target}`
	end
	local previous = self.State
	local definition: Definition = self._definition
	if definition.onExit and definition.onExit[previous] then
		definition.onExit[previous](self, target)
	end
	self.State = target
	table.insert(self._history, target)
	if #self._history > 32 then
		table.remove(self._history, 1)
	end
	if definition.onEnter and definition.onEnter[target] then
		definition.onEnter[target](self, previous, payload)
	end
	self.Changed:Fire(target, previous, payload)
	return true, nil
end

function StateMachine.History(self: any): { string }
	return table.clone(self._history)
end

return StateMachine
