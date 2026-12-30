--!strict
-- الرتب وشروط الترقية. requirements هي شروط الانتقال إلى هذه الرتبة.

export type Rank = {
	id: string,
	name: string,
	salary: number,
	chevrons: number,
	requirements: { xp: number, discipline: number, reputation: number, shifts: number },
}

local ranks: { Rank } = {
	{
		id = "private",
		name = "جندي",
		salary = 7000,
		chevrons = 1,
		requirements = { xp = 0, discipline = 0, reputation = 0, shifts = 0 },
	},
	{
		id = "private_first",
		name = "جندي أول",
		salary = 7700,
		chevrons = 1,
		requirements = { xp = 250, discipline = 70, reputation = 45, shifts = 1 },
	},
	{
		id = "corporal",
		name = "عريف",
		salary = 8600,
		chevrons = 2,
		requirements = { xp = 600, discipline = 72, reputation = 50, shifts = 2 },
	},
	{
		id = "vice_sergeant",
		name = "وكيل رقيب",
		salary = 9600,
		chevrons = 3,
		requirements = { xp = 1100, discipline = 75, reputation = 55, shifts = 4 },
	},
	{
		id = "sergeant",
		name = "رقيب",
		salary = 10800,
		chevrons = 3,
		requirements = { xp = 1800, discipline = 78, reputation = 60, shifts = 6 },
	},
	{
		id = "first_sergeant",
		name = "رقيب أول",
		salary = 12200,
		chevrons = 4,
		requirements = { xp = 2700, discipline = 80, reputation = 65, shifts = 9 },
	},
	{
		id = "master_sergeant",
		name = "رئيس رقباء",
		salary = 14000,
		chevrons = 4,
		requirements = { xp = 3900, discipline = 85, reputation = 72, shifts = 13 },
	},
}

return ranks
