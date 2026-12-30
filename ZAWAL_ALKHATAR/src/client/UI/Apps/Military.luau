--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
local Theme = require(script.Parent.Parent.Theme)
local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)
local MedalsConfig = require(ReplicatedStorage.Shared.Config.MedalsConfig)
local PromotionRules = require(ReplicatedStorage.Shared.Utilities.PromotionRules)
local RanksConfig = require(ReplicatedStorage.Shared.Config.RanksConfig)

-- منصة درع: جهة عسكرية خيالية. الرتبة والمناوبات والإجازات والتقاعد.
return function(page: Instance, ctx: any)
	local profile = ctx.Profile()
	if not profile.story.flags.graduated then
		Rows.empty(page, "الحساب يتفعل بعد التخرج")
		return
	end
	local service = profile.service
	local card = Rows.card(page, 1, Color3.fromRGB(70, 74, 48))
	Kit.text(
		if service.retired then "متقاعد" else RanksConfig[profile.rank].name,
		26,
		{ FontFace = Theme.Heavy, LayoutOrder = 1, Parent = card }
	)
	Kit.text(
		Format.arabicDigits(
			`المناوبات {service.shifts} · تصدٍ ناجح {service.wins} · خسائر {service.losses}`
		),
		14,
		{ LayoutOrder = 2, Parent = card }
	)
	Kit.text(
		Format.arabicDigits(
			`الانضباط {math.floor(profile.discipline)} · السمعة {math.floor(profile.reputation)}`
		),
		14,
		{ LayoutOrder = 3, Parent = card }
	)
	for order, medal in profile.medals do
		Kit.text(
			`🎖 {MedalsConfig[medal] or medal}`,
			14,
			{ TextColor3 = Theme.Sand, LayoutOrder = 3 + order, Parent = card }
		)
	end
	if service.retired then
		return
	end
	local ready, requirements = PromotionRules.evaluate(profile)
	if #requirements > 0 then
		local box = Rows.card(page, 2)
		Kit.text(
			`الترقية الجاية: {RanksConfig[profile.rank + 1].name}`,
			16,
			{ FontFace = Theme.Bold, LayoutOrder = 1, Parent = box }
		)
		for order, requirement in requirements do
			Kit.text(
				Format.arabicDigits(
					`{if requirement.met then "✓" else "○"} {requirement.name}: {math.floor(
						requirement.current
					)} من {requirement.needed}`
				),
				14,
				{
					TextColor3 = if requirement.met then Theme.Green else Theme.Muted,
					LayoutOrder = order + 1,
					Parent = box,
				}
			)
		end
		if ready then
			Kit.button(
				"احضر حفل الترقية",
				{
					BackgroundColor3 = Theme.Sand,
					TextColor3 = Theme.Background,
					LayoutOrder = 9,
					Parent = box,
				},
				function()
					ctx.Close()
					ctx.Action("promotion_attend")
				end
			)
		end
	end
	Kit.button(
		"ابدأ مناوبة (داخل القاعدة)",
		{ LayoutOrder = 3, Parent = page },
		function()
			ctx.Close()
			ctx.Action("shift_start")
		end
	)
	Rows.heading(page, 4, Format.arabicDigits(`الإجازات: الرصيد {service.leaveBalance} يوم`))
	for order, leave in EconomyConfig.Leave do
		Kit.button(
			Format.arabicDigits(`{leave.name} ({leave.days})`),
			{ LayoutOrder = 4 + order, Parent = page },
			function()
				ctx.Action("leave_request", leave.id)
			end
		)
	end
	local retirement = EconomyConfig.Retirement
	local eligible = profile.rank >= retirement.MinimumRank and service.shifts >= retirement.MinimumShifts
	Rows.item(
		page,
		9,
		"التقاعد",
		Format.arabicDigits(
			`يحتاج رتبة {RanksConfig[retirement.MinimumRank].name} و{retirement.MinimumShifts} مناوبة`
		),
		if eligible then "متاح" else "باقي",
		if eligible then Theme.Green else Theme.Muted
	)
	if eligible then
		ctx.Confirm(page, 10, "اطلب التقاعد", "متأكد؟ ما فيه رجعة", function()
			ctx.Close()
			ctx.Action("retire")
		end)
	end
end
