--!strict
-- نابض مخمّد لحركة الكاميرا واليدين. Semi-implicit damped spring, stable at low frame rates.

local Spring = {}
Spring.__index = Spring

function Spring.new(initial: any, frequency: number, damping: number): any
	return setmetatable({
		Position = initial,
		Velocity = initial * 0,
		Target = initial,
		Frequency = frequency,
		Damping = damping,
	}, Spring)
end

function Spring.Step(self: any, dt: number): any
	-- Sub-step so a frame spike cannot make the integration explode.
	local remaining = math.min(dt, 0.1)
	local omega = self.Frequency * 2 * math.pi
	while remaining > 0 do
		local step = math.min(remaining, 1 / 120)
		remaining -= step
		local acceleration = (self.Target - self.Position) * (omega * omega)
			- self.Velocity * (2 * self.Damping * omega)
		self.Velocity += acceleration * step
		self.Position += self.Velocity * step
	end
	return self.Position
end

function Spring.Impulse(self: any, velocity: any)
	self.Velocity += velocity
end

return Spring
