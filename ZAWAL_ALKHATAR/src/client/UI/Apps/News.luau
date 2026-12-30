--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Rows = require(script.Parent.Parent.Rows)
local Theme = require(script.Parent.Parent.Theme)
return function(page: Instance, ctx: any)
	local news = ctx.Profile().phone.news
	if #news == 0 then
		Rows.empty(page, "ما فيه أخبار جديدة اليوم")
		return
	end
	for order, item in news do
		Rows.item(page, order, item.title, item.body, Format.arabicDigits(`يوم {item.day}`), Theme.Muted)
	end
end
