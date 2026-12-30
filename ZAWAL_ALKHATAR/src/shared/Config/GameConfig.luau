--!strict
-- القيم العامة. كل رقم توازن في اللعبة موجود في مجلد Config وقابل للتعديل من هنا.

return {
	Version = "0.1.0",
	SaveVersion = 1,
	DataStoreName = "ZawalAlKhatar_Profiles",
	DataStoreScope = "v1",
	AutosaveSeconds = 120,
	SessionLockSeconds = 300,

	Start = {
		Money = 3500,
		Rank = 1,
		XP = 0,
		Discipline = 100,
		Reputation = 50,
		Energy = 100,
		Hunger = 80,
	},

	Limits = {
		Discipline = { 0, 100 },
		Reputation = { 0, 100 },
		Relationship = { 0, 100 },
		Energy = { 0, 100 },
		Hunger = { 0, 100 },
	},

	-- ساعة داخل اللعبة = 60 ثانية حقيقية. One in-game hour in real seconds.
	SecondsPerGameHour = 60,
	StartClock = 6.2,

	Needs = {
		HungerPerGameHour = 3.5,
		EnergyPerGameHour = 3,
		LowThreshold = 20,
	},

	Movement = {
		WalkSpeed = 11,
		SprintSpeed = 20,
		CrouchSpeed = 5.5,
		StaminaMax = 100,
		StaminaDrainPerSecond = 13,
		StaminaRegenPerSecond = 16,
		StaminaRegenDelay = 1.2,
		StaminaSprintMinimum = 12,
		CrouchHipHeightScale = 0.62,
	},

	Interaction = {
		Range = 9,
		ServerRangeSlack = 6,
		HoldSeconds = 0.35,
	},

	-- أدوات التطوير تعمل داخل Studio فقط.
	DevToolsInStudioOnly = true,
}
