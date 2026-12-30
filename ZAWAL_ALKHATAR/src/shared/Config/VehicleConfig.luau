--!strict
-- مواصفات السيارات. الأسماء والعلامات خيالية بالكامل.
-- Forces are derived from the real assembly mass when the car is built, so these are human units.

export type VehicleSpec = {
	id: string,
	name: string,
	class: string,
	price: number,
	forSale: boolean,
	size: Vector3, -- body envelope in studs (width, height, length)
	wheelRadius: number,
	wheelBase: number,
	track: number,
	groundClearance: number,
	color: Color3,
	topSpeedKmh: number,
	zeroToHundred: number, -- seconds
	brakeDeceleration: number, -- studs/s^2
	drive: "FWD" | "RWD" | "AWD",
	tireGrip: number,
	maxSteer: number, -- degrees at standstill
	gears: { number },
	finalDrive: number,
	idleRPM: number,
	redlineRPM: number,
	tank: number,
	consumption: number, -- units per 1000 studs at cruise
	suspensionSag: number, -- static deflection in studs
	suspensionDamping: number, -- fraction of critical damping
	seats: number,
}

local function spec(t: VehicleSpec): VehicleSpec
	return t
end

local vehicles: { [string]: VehicleSpec } = {
	naseem = spec({
		id = "naseem", name = "نسيم ٢٠٠٩", class = "سيدان", price = 21000, forSale = true,
		size = Vector3.new(6.7, 5.6, 17.4), wheelRadius = 1.2, wheelBase = 10, track = 5.7, groundClearance = 0.75,
		color = Color3.fromRGB(196, 184, 160), topSpeedKmh = 175, zeroToHundred = 9.5, brakeDeceleration = 62, drive = "FWD",
		tireGrip = 1.9, maxSteer = 34, gears = { 3.4, 2.05, 1.36, 1, 0.76 }, finalDrive = 3.7, idleRPM = 800, redlineRPM = 6200,
		tank = 55, consumption = 0.55, suspensionSag = 0.32, suspensionDamping = 0.45, seats = 4,
	}),
	saqr = spec({
		id = "saqr", name = "صقر GX", class = "عائلية دفع رباعي", price = 148000, forSale = true,
		size = Vector3.new(7.3, 7, 18.2), wheelRadius = 1.45, wheelBase = 10.6, track = 6.1, groundClearance = 1.15,
		color = Color3.fromRGB(236, 236, 232), topSpeedKmh = 190, zeroToHundred = 8.4, brakeDeceleration = 60, drive = "AWD",
		tireGrip = 2, maxSteer = 33, gears = { 3.6, 2.2, 1.45, 1, 0.78, 0.64 }, finalDrive = 3.9, idleRPM = 700, redlineRPM = 5600,
		tank = 90, consumption = 0.85, suspensionSag = 0.42, suspensionDamping = 0.42, seats = 4,
	}),
	wanet = spec({
		id = "wanet", name = "وانيت الدار", class = "وانيت", price = 64000, forSale = true,
		size = Vector3.new(7, 6.6, 19), wheelRadius = 1.4, wheelBase = 11.4, track = 5.9, groundClearance = 1.1,
		color = Color3.fromRGB(226, 220, 204), topSpeedKmh = 160, zeroToHundred = 11, brakeDeceleration = 56, drive = "RWD",
		tireGrip = 1.8, maxSteer = 34, gears = { 3.9, 2.25, 1.42, 1, 0.8 }, finalDrive = 4.1, idleRPM = 750, redlineRPM = 5000,
		tank = 76, consumption = 0.7, suspensionSag = 0.4, suspensionDamping = 0.42, seats = 2,
	}),
	barq = spec({
		id = "barq", name = "برق S", class = "رياضية", price = 265000, forSale = true,
		size = Vector3.new(7.1, 5, 16.6), wheelRadius = 1.25, wheelBase = 9.8, track = 6.2, groundClearance = 0.6,
		color = Color3.fromRGB(150, 24, 28), topSpeedKmh = 260, zeroToHundred = 4.6, brakeDeceleration = 78, drive = "RWD",
		tireGrip = 2.4, maxSteer = 31, gears = { 3.1, 2.1, 1.6, 1.25, 1, 0.82 }, finalDrive = 3.5, idleRPM = 900, redlineRPM = 7800,
		tank = 62, consumption = 0.95, suspensionSag = 0.22, suspensionDamping = 0.6, seats = 2,
	}),
	dir3 = spec({
		id = "dir3", name = "درع - مركبة خدمة", class = "عسكرية خيالية", price = 0, forSale = false,
		size = Vector3.new(7.9, 7.7, 18.4), wheelRadius = 1.65, wheelBase = 11.2, track = 6.6, groundClearance = 1.4,
		color = Color3.fromRGB(150, 134, 98), topSpeedKmh = 140, zeroToHundred = 12, brakeDeceleration = 54, drive = "AWD",
		tireGrip = 2.1, maxSteer = 32, gears = { 4, 2.4, 1.5, 1 }, finalDrive = 4.2, idleRPM = 700, redlineRPM = 4600,
		tank = 100, consumption = 1.1, suspensionSag = 0.45, suspensionDamping = 0.42, seats = 4,
	}),
}

return vehicles
