--!strict
-- حسابات السيارة النقية: النوابض، منحنى العزم، ناقل الحركة، الوقود، والتوجيه.

local VehicleMath = {}

VehicleMath.KMH_PER_STUD = 0.28 * 3.6 -- studs/s -> km/h

-- صلابة النابض ليهبط الجسم مسافة sag تحت وزنه، والتخميد كنسبة من الحرج.
function VehicleMath.suspension(
	massPerWheel: number,
	gravity: number,
	sag: number,
	dampingRatio: number
): (number, number)
	local stiffness = massPerWheel * gravity / sag
	local damping = 2 * dampingRatio * math.sqrt(stiffness * massPerWheel)
	return stiffness, damping
end

-- منحنى عزم مبسط: يرتفع حتى ثلثي مدى الدوران ثم ينزل قرب الخط الأحمر.
function VehicleMath.torqueCurve(rpm: number, idle: number, redline: number): number
	local x = math.clamp((rpm - idle) / (redline - idle), 0, 1.1)
	if x > 1 then
		return 0
	end
	return 0.62 + 1.14 * x - 0.86 * x * x
end

-- أقصى قوة دفع مطلوبة لتحقيق زمن 0-100 المحدد عند الكتلة الفعلية.
function VehicleMath.peakForce(mass: number, zeroToHundred: number): number
	local target = 100 / VehicleMath.KMH_PER_STUD
	return mass * (target / zeroToHundred) * 1.7
end

function VehicleMath.wheelRPM(speed: number, radius: number): number
	return speed / (2 * math.pi * radius) * 60
end

function VehicleMath.topGearRatio(spec: any): number
	return spec.gears[#spec.gears]
end

-- النسبة النهائية الفعلية: تُعاير بحيث تبلغ السيارة سرعتها القصوى قرب الخط الأحمر في آخر غيار.
function VehicleMath.effectiveFinal(spec: any): number
	local topSpeed = spec.topSpeedKmh / VehicleMath.KMH_PER_STUD
	return spec.redlineRPM
		* 0.93
		/ (VehicleMath.wheelRPM(topSpeed, spec.wheelRadius) * VehicleMath.topGearRatio(spec))
end

function VehicleMath.engineRPM(spec: any, speed: number, gear: number): number
	local rpm = VehicleMath.wheelRPM(math.abs(speed), spec.wheelRadius)
		* spec.gears[gear]
		* VehicleMath.effectiveFinal(spec)
	return math.clamp(rpm, spec.idleRPM, spec.redlineRPM * 1.05)
end

function VehicleMath.nextGear(spec: any, speed: number, gear: number, throttle: number): number
	local rpm = VehicleMath.engineRPM(spec, speed, gear)
	local upshift = spec.redlineRPM * (0.55 + 0.35 * throttle)
	if rpm > upshift and gear < #spec.gears then
		return gear + 1
	end
	if gear > 1 then
		local lower = VehicleMath.engineRPM(spec, speed, gear - 1)
		-- Hysteresis: only drop a gear if the lower gear would not immediately shift back up.
		if lower < upshift * 0.72 then
			return gear - 1
		end
	end
	return gear
end

function VehicleMath.driveForce(
	spec: any,
	mass: number,
	speed: number,
	gear: number,
	throttle: number
): number
	local rpm = VehicleMath.engineRPM(spec, speed, gear)
	local gearRelative = spec.gears[gear] / spec.gears[1]
	local force = VehicleMath.peakForce(mass, spec.zeroToHundred) * gearRelative ^ 0.55
	local limit = spec.topSpeedKmh / VehicleMath.KMH_PER_STUD
	if speed >= limit then
		return 0
	end
	return force * VehicleMath.torqueCurve(rpm, spec.idleRPM, spec.redlineRPM) * throttle
end

-- مقاومة الهواء: توازن قوة المحرك تقريبًا عند السرعة القصوى.
function VehicleMath.dragCoefficient(spec: any, mass: number): number
	local top = spec.topSpeedKmh / VehicleMath.KMH_PER_STUD
	local force = VehicleMath.driveForce(spec, mass, top * 0.97, #spec.gears, 1)
	return force / (top * top)
end

function VehicleMath.steerLimit(spec: any, speed: number): number
	local kmh = math.abs(speed) * VehicleMath.KMH_PER_STUD
	return spec.maxSteer / (1 + (kmh / 55) ^ 1.35)
end

function VehicleMath.fuelUsed(spec: any, distance: number, throttle: number, dt: number): number
	local idle = 0.002 * dt
	return idle + spec.consumption * distance / 1000 * (0.55 + throttle * 0.9)
end

return VehicleMath
