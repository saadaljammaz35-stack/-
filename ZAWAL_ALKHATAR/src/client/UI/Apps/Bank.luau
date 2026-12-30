--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
local Theme = require(script.Parent.Parent.Theme)
local RanksConfig = require(ReplicatedStorage.Shared.Config.RanksConfig)

return function(page: Instance, ctx: any)
	local profile = ctx.Profile()
	local card = Rows.card(page, 1, Color3.fromRGB(14, 88, 74))
	Kit.text("الرصيد المتاح", 14, { LayoutOrder = 1, Parent = card })
	Kit.text(Format.money(profile.money), 30, { FontFace = Theme.Heavy, LayoutOrder = 2, Parent = card })
	local salary = RanksConfig[profile.rank].salary
	Kit.text(
		`الراتب: {Format.money(if profile.service.retired then salary * 0.6 else salary)} كل ثلاثة أيام`,
		14,
		{ TextColor3 = Theme.Text, LayoutOrder = 3, Parent = card }
	)
	Rows.heading(page, 2, "آخر العمليات")
	if #profile.transactions == 0 then
		Rows.empty(page, "ما فيه عمليات للحين", 3)
	end
	for order, entry in profile.transactions do
		Rows.item(
			page,
			order + 2,
			entry.title,
			Format.arabicDigits(`يوم {entry.day}`) .. ` · الرصيد {Format.money(entry.balance)}`,
			`{if entry.amount > 0 then "+" else "−"} {Format.number(math.abs(entry.amount))}`,
			if entry.amount > 0 then Theme.Green else Theme.Red
		)
	end
end
