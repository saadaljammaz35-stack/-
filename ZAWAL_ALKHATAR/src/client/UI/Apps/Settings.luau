--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Rows = require(script.Parent.Parent.Rows)
local Credits = require(ReplicatedStorage.Shared.Config.Credits)
local MapData = require(ReplicatedStorage.Shared.Config.MapData)
local Net = require(ReplicatedStorage.Shared.Network.Net)

return function(page: Instance, ctx: any)
	local s = ctx.Profile().settings
	local function set(key: string): (any) -> ()
		return function(value)
			ctx.Settings:Set(key, value)
		end
	end
	Rows.heading(page, 1, "العرض")
	Rows.choice(page, 2, "الجرافيكس", {
		{ "AUTO", "تلقائي" },
		{ "LOW", "منخفض" },
		{ "MEDIUM", "متوسط" },
		{ "HIGH", "عالي" },
		{ "ULTRA", "فائق" },
	}, s.graphics, set("graphics"))
	Rows.toggle(page, 3, "اهتزاز الكاميرا مع الخطوات", s.headBob, set("headBob"))
	Rows.toggle(page, 4, "ميلان الكاميرا مع الحركة", s.motion, set("motion"))
	Rows.heading(page, 5, "الصوت والترجمة")
	Rows.slider(page, 6, "الموسيقى", 0, 1, s.music, set("music"))
	Rows.slider(page, 7, "المؤثرات", 0, 1, s.effects, set("effects"))
	Rows.slider(page, 8, "أصوات المكان", 0, 1, s.ambience, set("ambience"))
	Rows.toggle(page, 9, "الترجمة المكتوبة", s.subtitles, set("subtitles"))
	Rows.slider(page, 10, "حجم الترجمة", 0.7, 1.6, s.subtitleSize, set("subtitleSize"))
	Rows.heading(page, 11, "التحكم")
	Rows.slider(page, 12, "حساسية النظر", 0.2, 3, s.sensitivity, set("sensitivity"))
	Rows.toggle(page, 13, "عكس المحور العمودي", s.invertY, set("invertY"))
	Rows.heading(page, 14, "القصة")
	local commands = {
		{ "checkpoint", "ارجع لآخر نقطة حفظ", "أكد الرجوع" },
		{ "restart_chapter", "أعد الفصل من بدايته", "أكد إعادة الفصل" },
		{ "reset_story", "ابدأ القصة من الصفر", "أكد: تبدأ القصة من جديد" },
	}
	for order, command in commands do
		ctx.Confirm(page, 14 + order, command[2], command[3], function()
			ctx.Close()
			Net.Event("StoryCommand"):FireServer(command[1])
		end)
	end
	Rows.heading(page, 20, "عن اللعبة")
	Rows.item(
		page,
		21,
		"بيانات الشوارع والمباني",
		`الشوارع {MapData.Credit}\n{MapData.BuildingsCredit}\nopenstreetmap.org/copyright · overturemaps.org`
	)
	Rows.item(page, 22, "مجسمات السيارات", Credits.Cars)
	Rows.item(page, 23, "مجسمات الشخصيات", Credits.People)
	Rows.item(
		page,
		24,
		"تنبيه",
		"أماكن المباني وأشكالها من بيانات مفتوحة، أما واجهاتها والمحلات والقاعدة والشخصيات والأحداث فخيالية ولا تمثل جهات حقيقية."
	)
end
