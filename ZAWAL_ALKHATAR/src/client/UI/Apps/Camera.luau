--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
local Theme = require(script.Parent.Parent.Theme)
return function(page: Instance, ctx: any)
	Rows.empty(
		page,
		"الكاميرا تصور اللي قدامك وتحفظ المكان والوقت. تقدر ترجع للّقطة من تطبيق الصور."
	)
	Kit.button(
		"افتح الكاميرا",
		{ BackgroundColor3 = Theme.Sand, TextColor3 = Theme.Background, LayoutOrder = 2, Parent = page },
		function()
			ctx.Phone:OpenViewfinder()
		end
	)
	Kit.text(
		Format.arabicDigits(`عدد الصور: {#ctx.Profile().phone.photos}`),
		14,
		{ LayoutOrder = 3, TextXAlignment = Enum.TextXAlignment.Center, Parent = page }
	)
end
