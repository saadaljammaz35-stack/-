--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
local Theme = require(script.Parent.Parent.Theme)
local PhoneConfig = require(ReplicatedStorage.Shared.Config.PhoneConfig)
local VehicleConfig = require(ReplicatedStorage.Shared.Config.VehicleConfig)

return function(page: Instance, ctx: any)
	local profile = ctx.Profile()
	Rows.heading(page, 1, "سياراتك")
	for order, vehicle in profile.vehicles do
		local spec: any = (VehicleConfig :: any)[vehicle.model]
		local active = profile.activeVehicle == vehicle.id
		local card = Rows.item(
			page,
			order + 1,
			spec.name,
			`{vehicle.plate} · بنزين {Format.percent(vehicle.fuel / spec.tank * 100)}`,
			if active then "المختارة" else nil,
			Theme.Green
		)
		if not active then
			Kit.button(
				"اختر",
				{ Size = UDim2.new(1, 0, 0, 36), LayoutOrder = 3, Parent = card },
				function()
					ctx.Action("car_select", vehicle.id)
				end
			)
		end
	end
	Kit.button(
		`أحضر السيارة لمكاني ({Format.money(PhoneConfig.SummonFee)})`,
		{ LayoutOrder = 10, BackgroundColor3 = Color3.fromRGB(40, 84, 134), Parent = page },
		function()
			ctx.Close()
			ctx.Action("car_summon")
		end
	)
	Kit.button("معرض السيارات", { LayoutOrder = 11, Parent = page }, function()
		ctx.Close()
		ctx.Panel("Dealer")
	end)
end
