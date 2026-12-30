--!strict
-- الأصوات. القيمة الفارغة تعني "لم يُرفع الملف بعد" ويتجاوزها AudioController بهدوء.
-- الملفات الجاهزة للرفع موجودة في assets/Audio، وبعد رفعها ضع رقم كل أصل هنا.
-- لا توجد أرقام أصول وهمية: rbxasset:// أصوات مدمجة مع Roblox نفسه.

return {
	Sounds = {
		ui_click = { id = "rbxasset://sounds/clickfast.wav", volume = 0.35, file = nil },
		ui_notify = { id = "rbxasset://sounds/electronicpingshort.wav", volume = 0.4, file = nil },
		light_switch = { id = "rbxasset://sounds/SWITCH3.wav", volume = 0.5, file = nil },
		alarm_phone = { id = "", volume = 0.5, looped = true, file = "alarm_phone.ogg" },
		ringtone = { id = "", volume = 0.5, looped = true, file = "ringtone.ogg" },
		siren = { id = "", volume = 0.75, looped = true, file = "siren.ogg" },
		all_clear = { id = "", volume = 0.7, file = "all_clear.ogg" },
		door = { id = "", volume = 0.5, file = "door.ogg" },
		garage = { id = "", volume = 0.6, file = "garage.ogg" },
		engine_loop = { id = "", volume = 0.45, looped = true, file = "engine_loop.ogg" },
		horn = { id = "", volume = 0.7, looped = true, file = "horn.ogg" },
		indicator = { id = "", volume = 0.4, file = "indicator.ogg" },
		wind_loop = { id = "", volume = 0.25, looped = true, file = "wind_loop.ogg" },
		rain_loop = { id = "", volume = 0.4, looped = true, file = "rain_loop.ogg" },
		thunder = { id = "", volume = 0.7, file = "thunder.ogg" },
		sky_burst = { id = "", volume = 0.6, file = "sky_burst.ogg" },
		shield_hum = { id = "", volume = 0.4, looped = true, file = "shield_hum.ogg" },
		footstep = { id = "", volume = 0.25, file = "footstep.ogg" },
		breath = { id = "", volume = 0.3, file = "breath.ogg" },
		puzzle_good = { id = "", volume = 0.5, file = "puzzle_good.ogg" },
		puzzle_bad = { id = "", volume = 0.5, file = "puzzle_bad.ogg" },
		parade = { id = "", volume = 0.6, file = "parade.ogg" },
		theme_calm = { id = "", volume = 0.3, looped = true, file = "theme_calm.ogg" },
	},
	-- الدبلجة اختيارية: ضع رقم الأصل بمفتاح سطر الحوار، والترجمة تعمل دائمًا.
	Voice = {} :: { [string]: string },
}
