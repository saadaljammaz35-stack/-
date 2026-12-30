--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
local Theme = require(script.Parent.Parent.Theme)
local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)
local HousingConfig = require(ReplicatedStorage.Shared.Config.HousingConfig)

return function(page: Instance, ctx: any)
	local homes = ctx.Profile().homes
	Rows.heading(page, 1, "العقارات")
	for order, home in HousingConfig do
		local owned = table.find(homes.owned, home.id) ~= nil
		local current = homes.current == home.id
		local card = Rows.item(
			page,
			order + 1,
			home.name,
			`{home.description} الفاتورة {Format.money(home.bill)}`,
			if current then "سكنك" elseif owned then "ملكك" else Format.money(home.price),
			if owned then Theme.Green else Theme.Sand
		)
		if owned and not current then
			Kit.button(
				"اسكن هنا",
				{ Size = UDim2.new(1, 0, 0, 36), LayoutOrder = 3, Parent = card },
				function()
					ctx.Action("home_live", home.id)
				end
			)
		elseif not owned then
			ctx.Confirm(card, 3, "اشترِ", `أكد الدفع {Format.money(home.price)}`, function()
				ctx.Action("home_buy", home.id)
			end)
		end
	end
	Rows.heading(page, 20, "أثاث بيت العائلة")
	for order, item in EconomyConfig.Furniture do
		local has = homes.furniture[item.slot] == item.id
		local card = Rows.item(
			page,
			20 + order,
			item.name,
			nil,
			if has then "موجود" else Format.money(item.price),
			if has then Theme.Green else Theme.Sand
		)
		if not has then
			Kit.button(
				"اشترِ ووصّل",
				{ Size = UDim2.new(1, 0, 0, 36), LayoutOrder = 3, Parent = card },
				function()
					ctx.Action("furniture_buy", item.id)
				end
			)
		end
	end
end
