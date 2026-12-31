--!strict
-- لوحات المحلات في بقية الحي. الرمز يأتي من تصنيف المكان الحقيقي في الخريطة، والأسماء عامة وليست علامات تجارية.
local rgb = Color3.fromRGB
export type Sign = { names: { string }, color: Color3 }

local signs: { [string]: Sign } = {
	r = {
		names = {
			"مطعم",
			"مطعم مشويات",
			"شاورما",
			"بخاري ومندي",
			"بيتزا وفطائر",
		},
		color = rgb(156, 34, 30),
	},
	c = { names = { "قهوة مختصة", "كوفي", "شاي وقهوة" }, color = rgb(66, 46, 34) },
	p = { names = { "صيدلية" }, color = rgb(24, 110, 84) },
	h = { names = { "مجمع عيادات", "عيادة أسنان" }, color = rgb(28, 96, 140) },
	g = {
		names = { "سوبرماركت", "تموينات", "مواد غذائية" },
		color = rgb(196, 90, 24),
	},
	a = { names = { "خدمة سيارات", "زيوت وإطارات" }, color = rgb(36, 60, 116) },
	b = { names = { "حلاق رجالي", "مركز عناية" }, color = rgb(44, 44, 48) },
	k = { names = { "صراف آلي" }, color = rgb(20, 88, 72) },
	s = { names = { "نادي رياضي", "أدوات رياضية" }, color = rgb(30, 34, 40) },
	e = { names = { "قاعة مناسبات", "استراحة" }, color = rgb(110, 74, 30) },
	t = { names = { "جوالات", "إلكترونيات", "عطور" }, color = rgb(74, 40, 110) },
	d = { names = { "دهانات وديكور", "كهرباء وسباكة" }, color = rgb(24, 78, 130) },
	o = { names = { "مكتب عقار", "مكتب خدمات" }, color = rgb(120, 92, 40) },
	-- بلا تصنيف في المصدر
	x = {
		names = {
			"تموينات",
			"حلاق",
			"مغسلة ملابس",
			"خياط رجالي",
			"مكتبة",
			"عطارة",
			"أثاث",
			"قطع غيار",
			"كهرباء وسباكة",
			"تمور وعسل",
			"جوالات",
			"مكتب عقار",
		},
		color = rgb(60, 60, 64),
	},
}

local COLORS = {
	rgb(150, 36, 32),
	rgb(26, 92, 70),
	rgb(28, 64, 120),
	rgb(188, 118, 28),
	rgb(70, 50, 90),
	rgb(46, 46, 50),
}

local ShopSigns = { Signs = signs }

-- لوحة الوحدة رقم unit في مبنى له رموز tags.
function ShopSigns.For(tags: string?, unit: number, seed: number): (string, Color3)
	local code = if tags and unit <= #tags then string.sub(tags, unit, unit) else "x"
	local sign = signs[code] or signs.x
	local name = sign.names[(seed + unit * 5) % #sign.names + 1]
	return name, if code == "x" then COLORS[(seed + unit) % #COLORS + 1] else sign.color
end

return ShopSigns
