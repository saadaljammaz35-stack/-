--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
local EconomyConfig = require(ReplicatedStorage.Shared.Config.EconomyConfig)
local NAMES = {
	car_keys = "مفاتيح السيارة",
	father_badge = "شارة أبوي",
	shield_part = "قطعة شبكة الدرع",
}

return function(page: Instance, ctx: any)
	local inventory = ctx.Profile().inventory
	local order = 0
	for _, item in EconomyConfig.Shop do
		local count = inventory[item.id] or 0
		if count > 0 then
			order += 1
			local card = Rows.item(
				page,
				order,
				item.name,
				if item.hunger + item.energy > 0
					then Format.arabicDigits(`الأكل +{item.hunger} · الطاقة +{item.energy}`)
					else "للإسعاف",
				Format.arabicDigits(`×{count}`)
			)
			if item.hunger + item.energy > 0 then
				Kit.button(
					"استخدم",
					{ Size = UDim2.new(1, 0, 0, 36), LayoutOrder = 3, Parent = card },
					function()
						ctx.Action("item_use", item.id)
					end
				)
			end
		end
	end
	for id, name in NAMES :: { [string]: string } do
		if (inventory[id] or 0) > 0 then
			order += 1
			Rows.item(page, order, name, "غرض مهم", Format.arabicDigits(`×{inventory[id]}`))
		end
	end
	if order == 0 then
		Rows.empty(page, "الشنطة فاضية. البقالة فيها كل اللي تحتاجه")
	end
end
