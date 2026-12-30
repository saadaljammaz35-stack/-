--!strict
-- الحالات والانتقالات المسموحة وصعوبة مهمة الدفاع. كل شيء خيالي ومبني على ألغاز.

return {
	Transitions = {
		NORMAL = { "ALERT" },
		ALERT = { "EMERGENCY", "ALL_CLEAR" },
		EMERGENCY = { "BLACKOUT", "CRITICAL", "RECOVERY", "ALL_CLEAR" },
		BLACKOUT = { "EMERGENCY", "CRITICAL", "RECOVERY", "ALL_CLEAR" },
		CRITICAL = { "BLACKOUT", "RECOVERY", "ALL_CLEAR" },
		RECOVERY = { "ALL_CLEAR", "NORMAL" },
		ALL_CLEAR = { "NORMAL" },
	},

	-- القيم التي تقرأها الأنظمة الأخرى عند كل حالة.
	Profile = {
		NORMAL = {
			siren = false,
			power = 1,
			traffic = 1,
			npcReact = false,
			skyShow = 0,
			screen = "الوضع طبيعي",
			color = Color3.fromRGB(90, 200, 120),
		},
		ALERT = {
			siren = false,
			power = 1,
			traffic = 0.6,
			npcReact = true,
			skyShow = 0,
			screen = "رفع الجاهزية",
			color = Color3.fromRGB(240, 190, 60),
		},
		EMERGENCY = {
			siren = true,
			power = 1,
			traffic = 0.25,
			npcReact = true,
			skyShow = 1,
			screen = "حالة طوارئ",
			color = Color3.fromRGB(230, 70, 50),
		},
		BLACKOUT = {
			siren = true,
			power = 0,
			traffic = 0.1,
			npcReact = true,
			skyShow = 1,
			screen = "انقطاع الكهرباء",
			color = Color3.fromRGB(200, 50, 40),
		},
		CRITICAL = {
			siren = true,
			power = 0.25,
			traffic = 0,
			npcReact = true,
			skyShow = 2,
			screen = "وضع حرج",
			color = Color3.fromRGB(255, 30, 30),
		},
		RECOVERY = {
			siren = false,
			power = 0.5,
			traffic = 0.3,
			npcReact = true,
			skyShow = 0,
			screen = "استعادة الخدمات",
			color = Color3.fromRGB(70, 150, 230),
		},
		ALL_CLEAR = {
			siren = false,
			power = 1,
			traffic = 0.7,
			npcReact = false,
			skyShow = 0,
			screen = "زوال الخطر",
			color = Color3.fromRGB(60, 220, 120),
		},
	},

	AllClearHoldSeconds = 14,
	PowerRestoreSeconds = 8,

	-- أنواع أحداث السماء (مؤثرات بصرية مسبقة التصميم).
	SkyEvents = {
		{ id = "ember_rain", count = 7, height = 520, duration = 5.5, color = Color3.fromRGB(255, 140, 60) },
		{
			id = "falling_stars",
			count = 12,
			height = 640,
			duration = 4,
			color = Color3.fromRGB(255, 220, 160),
		},
		{ id = "red_arcs", count = 5, height = 460, duration = 7, color = Color3.fromRGB(255, 60, 40) },
		{ id = "violet_storm", count = 9, height = 580, duration = 5, color = Color3.fromRGB(190, 90, 255) },
	},

	Defense = {
		StartIntegrity = 100,
		CorrectHeal = 4,
		WrongDamage = 14,
		TimeoutDamage = 18,
		GradeThresholds = {
			{ "ممتاز", 0.9 },
			{ "جيد جدًا", 0.75 },
			{ "جيد", 0.55 },
			{ "مقبول", 0 },
		},
		Symbols = { "نخلة", "صقر", "هلال", "نجمة", "سيف", "دلة", "شمس", "موجة" },
		Difficulty = {
			drill = { rounds = 4, seconds = 16, codeLength = 3, sequence = 3, integrity = 100 },
			easy = { rounds = 5, seconds = 14, codeLength = 3, sequence = 4, integrity = 90 },
			normal = { rounds = 7, seconds = 12, codeLength = 4, sequence = 4, integrity = 80 },
			hard = { rounds = 9, seconds = 10, codeLength = 4, sequence = 5, integrity = 70 },
			finale = { rounds = 12, seconds = 9, codeLength = 5, sequence = 6, integrity = 70 },
		},
	},
}
