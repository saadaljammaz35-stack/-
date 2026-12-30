--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
local Theme = require(script.Parent.Parent.Theme)
-- الرسائل مجمعة حسب المرسل، والجديد أول.
return function(page: Instance, ctx: any)
	local messages = ctx.Profile().phone.messages
	if #messages == 0 then
		Rows.empty(page, "ما عندك رسائل")
		return
	end
	for order, message in messages do
		local card = Rows.item(
			page,
			order,
			message.from,
			message.text,
			Format.arabicDigits(`يوم {message.day}`),
			if message.read then Theme.Muted else Theme.Green
		)
		Kit.text(Format.clock(message.clock), 12, {
			TextColor3 = Theme.Muted,
			LayoutOrder = 3,
			TextXAlignment = Enum.TextXAlignment.Left,
			Parent = card,
		})
		if not message.read then
			Kit.stroke(Theme.Green, 1).Parent = card
		end
	end
	for _, message in messages do
		if not message.read then
			ctx.Action("messages_read")
			break
		end
	end
end
