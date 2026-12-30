--!strict

return {
	SalaryEveryGameDays = 3,
	TransactionHistory = 40,
	MaxMoney = 50_000_000,

	FuelPricePerUnit = 2.2,
	CarWashPrice = 25,
	TrafficFine = 150,

	Rewards = {
		ShiftBase = 180,
		DefenseBase = 600,
		RescuePerPerson = 150,
		RepairPerBox = 90,
	},

	XP = {
		Shift = 60,
		DefenseSuccess = 160,
		DefenseFailure = 50,
		Rescue = 30,
		Repair = 20,
		ChapterComplete = 120,
	},

	-- السكن: utility فاتورة تُخصم مع كل راتب.
	UtilityBill = { family_home = 250, apartment = 420, villa = 900 },

	Shop = {
		{ id = "water", name = "موية", price = 1, hunger = 4, energy = 2 },
		{ id = "tamr", name = "تمر سكري", price = 18, hunger = 22, energy = 10 },
		{ id = "gahwa", name = "قهوة سعودية", price = 12, hunger = 3, energy = 22 },
		{ id = "shawarma", name = "شاورما", price = 9, hunger = 32, energy = 4 },
		{ id = "kabsa", name = "كبسة لحم", price = 34, hunger = 62, energy = 6 },
		{ id = "medkit", name = "شنطة إسعاف", price = 60, hunger = 0, energy = 0 },
	},

	Furniture = {
		{ id = "tv_large", name = "تلفزيون ٦٥ بوصة", price = 2400, slot = "LivingTV" },
		{ id = "sofa_new", name = "كنب زاوية", price = 1850, slot = "LivingSofa" },
		{ id = "rug_sadu", name = "زولية سدو", price = 640, slot = "LivingRug" },
		{ id = "plants", name = "نباتات داخلية", price = 220, slot = "LivingPlant" },
		{ id = "coffee_corner", name = "ركن القهوة", price = 980, slot = "CoffeeCorner" },
	},

	Leave = {
		{ id = "short", name = "إجازة يومين", days = 2 },
		{ id = "annual", name = "إجازة سنوية", days = 7 },
	},
	LeaveDaysPerSalary = 1,

	Retirement = { MinimumRank = 5, MinimumShifts = 12, BonusMonths = 6, PensionShare = 0.6 },
}
