--!strict

export type Home = {
	id: string,
	name: string,
	price: number,
	spot: string,
	bill: number,
	description: string,
	forSale: boolean,
}

local homes: { Home } = {
	{
		id = "family_home",
		name = "بيت العائلة",
		price = 0,
		spot = "HomeFront",
		bill = 250,
		description = "البيت اللي كبرت فيه، غرفتك بالدور الثاني.",
		forSale = false,
	},
	{
		id = "apartment",
		name = "شقة - عمارة الحزم ٣",
		price = 145000,
		spot = "ApartmentFront",
		bill = 420,
		description = "غرفتين وصالة قريبة من الشارع العام.",
		forSale = true,
	},
	{
		id = "villa",
		name = "فيلا ١٢",
		price = 890000,
		spot = "VillaForSaleFront",
		bill = 900,
		description = "فيلا دورين وملحق على شارع هادي.",
		forSale = true,
	},
}

return homes
