--!strict
-- الطقس. cloudCover وhaze وrain بين 0 و1.

return {
	TransitionSeconds = 12,
	Kinds = {
		clear = {
			name = "صحو",
			cloudCover = 0.18,
			cloudDensity = 0.35,
			haze = 0,
			dust = 0,
			rain = 0,
			wind = 4,
			lightning = false,
		},
		cloudy = {
			name = "غائم",
			cloudCover = 0.72,
			cloudDensity = 0.7,
			haze = 0.15,
			dust = 0,
			rain = 0,
			wind = 8,
			lightning = false,
		},
		rain = {
			name = "أمطار",
			cloudCover = 0.95,
			cloudDensity = 0.95,
			haze = 0.35,
			dust = 0,
			rain = 1,
			wind = 14,
			lightning = false,
		},
		storm = {
			name = "أمطار رعدية",
			cloudCover = 1,
			cloudDensity = 1,
			haze = 0.45,
			dust = 0,
			rain = 1,
			wind = 24,
			lightning = true,
		},
		dust = {
			name = "غبار",
			cloudCover = 0.5,
			cloudDensity = 0.5,
			haze = 1,
			dust = 1,
			rain = 0,
			wind = 30,
			lightning = false,
		},
	},
	-- أوزان الاختيار العشوائي كل بضع ساعات خارج أحداث القصة.
	Weights = { clear = 62, cloudy = 18, dust = 10, rain = 7, storm = 3 },
	ChangeEveryGameHours = { 5, 11 },
}
