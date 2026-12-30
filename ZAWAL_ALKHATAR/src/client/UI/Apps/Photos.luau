--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
return function(page: Instance, ctx: any)
	local photos = ctx.Profile().phone.photos
	if #photos == 0 then
		Rows.empty(page, "ما صورت شي للحين")
		return
	end
	for order, photo in photos do
		local card = Rows.item(
			page,
			order,
			photo.place,
			Format.arabicDigits(`يوم {photo.day}`) .. ` · {Format.clock(photo.clock)}`
		)
		local row = Kit.clear(
			{ Size = UDim2.new(1, 0, 0, 38), LayoutOrder = 3, Parent = card },
			{ Kit.list(8, true) }
		)
		Kit.button(
			"شف اللقطة",
			{ Size = UDim2.new(0.62, -4, 1, 0), LayoutOrder = 2, TextSize = 14, Parent = row },
			function()
				ctx.Phone:ShowPhoto(photo)
			end
		)
		Kit.button("حذف", {
			Size = UDim2.new(0.38, -4, 1, 0),
			LayoutOrder = 1,
			TextSize = 14,
			BackgroundColor3 = Color3.fromRGB(96, 34, 30),
			Parent = row,
		}, function()
			ctx.Action("photo_remove", order)
		end)
	end
end
