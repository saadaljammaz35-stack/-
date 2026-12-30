--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
local Theme = require(script.Parent.Parent.Theme)
local PhoneConfig = require(ReplicatedStorage.Shared.Config.PhoneConfig)
local chosen = 5.5

return function(page: Instance, ctx: any)
	local alarms = ctx.Profile().phone.alarms
	for order, alarm in alarms do
		local card = Rows.item(
			page,
			order,
			Format.clock(alarm.hour),
			if alarm.enabled then "يرن كل يوم" else "موقف"
		)
		local row = Kit.clear(
			{ Size = UDim2.new(1, 0, 0, 36), LayoutOrder = 3, Parent = card },
			{ Kit.list(8, true) }
		)
		Kit.button(
			if alarm.enabled then "أوقفه" else "شغله",
			{ Size = UDim2.new(0.6, -4, 1, 0), LayoutOrder = 2, TextSize = 14, Parent = row },
			function()
				ctx.Action("alarm_toggle", order)
			end
		)
		Kit.button("حذف", {
			Size = UDim2.new(0.4, -4, 1, 0),
			LayoutOrder = 1,
			TextSize = 14,
			BackgroundColor3 = Color3.fromRGB(96, 34, 30),
			Parent = row,
		}, function()
			ctx.Action("alarm_remove", order)
		end)
	end
	if #alarms < PhoneConfig.MaxAlarms then
		local card = Rows.card(page, 20)
		local label = Kit.text(Format.clock(chosen), 28, {
			TextXAlignment = Enum.TextXAlignment.Center,
			FontFace = Theme.Heavy,
			LayoutOrder = 1,
			Parent = card,
		})
		local row = Kit.clear(
			{ Size = UDim2.new(1, 0, 0, 40), LayoutOrder = 2, Parent = card },
			{ Kit.list(8, true) }
		)
		for order, step in { -1, -0.25, 0.25, 1 } do
			Kit.button(
				({ "− ساعة", "− ١٥ د", "+ ١٥ د", "+ ساعة" })[order],
				{ Size = UDim2.new(0.25, -6, 1, 0), TextSize = 12, LayoutOrder = -order, Parent = row },
				function()
					chosen = (chosen + step) % 24
					label.Text = Format.clock(chosen)
				end
			)
		end
		Kit.button(
			"أضف منبه",
			{ LayoutOrder = 3, BackgroundColor3 = Theme.Sand, TextColor3 = Theme.Background, Parent = card },
			function()
				ctx.Action("alarm_add", chosen)
			end
		)
	end
end
