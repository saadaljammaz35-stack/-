--!strict
-- أهل الحي: سطرين ثلاثة تعطي المكان روح.
local S = require(script.Parent.Parent.DialogueScript)

local function lines(speaker: string, list: { any }): any
	local main = {}
	for _, item in list do
		table.insert(
			main,
			if type(item) == "string" then { speaker, item } else { speaker, item[1], when = item[2] }
		)
	end
	return S.compile({ main = main })
end

return {
	ambient_cook = lines("الشيف قاسم", {
		"الكبسة توها نازلة من النار.",
		"اطلب من الكاونتر، والموية علينا.",
	}),
	ambient_station = lines(
		"سليم",
		{ "تعبي كم؟ واحد وتسعين؟", "قف جنب المضخة واضغط عليها." }
	),
	ambient_wash = lines(
		"راجو",
		{
			"سيارة وصخ واجد! دخل دخل.",
			"خمس وعشرين ريال، ويصير جديد.",
		}
	),
	ambient_dealer = lines("مشعل", {
		"نورت المعرض! جرّب المقود قبل السعر.",
		"والسعر يتفاهم... بعد القهوة. كل السيارات بالكتالوج على المكتب.",
	}),
	ambient_imam = lines("الشيخ عبدالله", {
		"حياك الله يا فهد.",
		{ "الناس ما نست وقفتك ذيك الليلة.", { flag = "ending" } },
		"الله يحفظ البلاد وأهلها.",
	}),
	ambient_teacher = lines("الأستاذ ناصر", {
		"فهد سالم! كنت أشاغب طالب عندي.",
		"والحين العيال يكتبون عنك بالتعبير.",
	}),
	ambient_kid = lines("أحد عيال الحي", {
		"أنت العسكري؟ عطنا كلمة!",
		"إذا كبرت بصير مثلك... ولا لاعب. ما قررت.",
	}),
	ambient_neighbor = lines("من أهل الحي", {
		"السلام عليكم.",
		{ "الحمد لله على سلامة الحي.", { flag = "ending" } },
		"سلّم على الوالدة.",
	}),
	ambient_electric = lines("المهندس وليد", {
		"المحولات اليوم ممتازة.",
		"إذا طفت لوحة، تبي فتحة ثم رفعة القاطع. لا تستعجل عليها.",
	}),
	ambient_guard = lines(
		"حارس البوابة",
		{ "تفضل، الحاجز ينفتح لك.", "خفف السرعة داخل القاعدة." }
	),
}
