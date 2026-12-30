--!strict
-- مفاتيح دورة اليوم. LightingController يمزج بين كل مفتاحين متتاليين باستمرار.

local rgb = Color3.fromRGB

export type Key = {
	clock: number, name: string, brightness: number, exposure: number,
	ambient: Color3, outdoor: Color3, shiftTop: Color3,
	tint: Color3, contrast: number, saturation: number,
	atmosphereDensity: number, atmosphereHaze: number, atmosphereGlare: number, atmosphereColor: Color3, atmosphereDecay: Color3,
	cloudColor: Color3, bloom: number, sunRays: number, shadowSoftness: number,
}

local keys: { Key } = {
	{ clock = 0, name = "الليل", brightness = 0.7, exposure = 0.1, ambient = rgb(26, 28, 40), outdoor = rgb(44, 50, 72), shiftTop = rgb(30, 34, 54), tint = rgb(222, 228, 255), contrast = 0.08, saturation = -0.05, atmosphereDensity = 0.3, atmosphereHaze = 0.6, atmosphereGlare = 0, atmosphereColor = rgb(60, 66, 92), atmosphereDecay = rgb(22, 24, 38), cloudColor = rgb(70, 74, 96), bloom = 0.7, sunRays = 0, shadowSoftness = 0.5 },
	{ clock = 4.6, name = "الفجر", brightness = 0.9, exposure = 0.1, ambient = rgb(40, 42, 58), outdoor = rgb(74, 78, 104), shiftTop = rgb(60, 60, 90), tint = rgb(226, 226, 255), contrast = 0.06, saturation = -0.02, atmosphereDensity = 0.34, atmosphereHaze = 1.2, atmosphereGlare = 0.05, atmosphereColor = rgb(132, 126, 158), atmosphereDecay = rgb(72, 62, 92), cloudColor = rgb(150, 138, 164), bloom = 0.6, sunRays = 0.02, shadowSoftness = 0.6 },
	{ clock = 5.8, name = "الشروق", brightness = 1.7, exposure = 0.05, ambient = rgb(78, 66, 62), outdoor = rgb(134, 116, 106), shiftTop = rgb(255, 196, 140), tint = rgb(255, 238, 220), contrast = 0.07, saturation = 0.06, atmosphereDensity = 0.36, atmosphereHaze = 1.9, atmosphereGlare = 0.35, atmosphereColor = rgb(236, 196, 158), atmosphereDecay = rgb(190, 116, 80), cloudColor = rgb(255, 208, 176), bloom = 0.75, sunRays = 0.12, shadowSoftness = 0.45 },
	{ clock = 8, name = "الصباح", brightness = 2.5, exposure = 0, ambient = rgb(98, 92, 84), outdoor = rgb(154, 146, 134), shiftTop = rgb(255, 236, 206), tint = rgb(255, 250, 240), contrast = 0.06, saturation = 0.04, atmosphereDensity = 0.3, atmosphereHaze = 1.3, atmosphereGlare = 0.15, atmosphereColor = rgb(214, 208, 194), atmosphereDecay = rgb(172, 150, 122), cloudColor = rgb(255, 250, 242), bloom = 0.5, sunRays = 0.05, shadowSoftness = 0.25 },
	{ clock = 12, name = "الظهر", brightness = 3.1, exposure = -0.05, ambient = rgb(112, 106, 96), outdoor = rgb(172, 164, 150), shiftTop = rgb(255, 246, 226), tint = rgb(255, 252, 244), contrast = 0.08, saturation = 0, atmosphereDensity = 0.31, atmosphereHaze = 1.6, atmosphereGlare = 0.1, atmosphereColor = rgb(222, 214, 198), atmosphereDecay = rgb(184, 166, 138), cloudColor = rgb(255, 255, 255), bloom = 0.45, sunRays = 0.03, shadowSoftness = 0.15 },
	{ clock = 15.5, name = "العصر", brightness = 2.7, exposure = 0, ambient = rgb(106, 96, 84), outdoor = rgb(162, 148, 130), shiftTop = rgb(255, 226, 184), tint = rgb(255, 246, 230), contrast = 0.07, saturation = 0.05, atmosphereDensity = 0.32, atmosphereHaze = 1.7, atmosphereGlare = 0.2, atmosphereColor = rgb(228, 206, 176), atmosphereDecay = rgb(190, 150, 108), cloudColor = rgb(255, 242, 226), bloom = 0.5, sunRays = 0.07, shadowSoftness = 0.25 },
	{ clock = 17.9, name = "الغروب", brightness = 1.6, exposure = 0.05, ambient = rgb(84, 64, 62), outdoor = rgb(136, 104, 98), shiftTop = rgb(255, 160, 100), tint = rgb(255, 228, 206), contrast = 0.1, saturation = 0.1, atmosphereDensity = 0.38, atmosphereHaze = 2.3, atmosphereGlare = 0.45, atmosphereColor = rgb(238, 166, 122), atmosphereDecay = rgb(196, 88, 72), cloudColor = rgb(255, 176, 140), bloom = 0.85, sunRays = 0.14, shadowSoftness = 0.5 },
	{ clock = 19.2, name = "الليل", brightness = 0.8, exposure = 0.12, ambient = rgb(32, 32, 46), outdoor = rgb(54, 56, 82), shiftTop = rgb(44, 42, 66), tint = rgb(226, 228, 255), contrast = 0.08, saturation = -0.03, atmosphereDensity = 0.32, atmosphereHaze = 0.9, atmosphereGlare = 0, atmosphereColor = rgb(80, 78, 108), atmosphereDecay = rgb(40, 32, 52), cloudColor = rgb(92, 88, 116), bloom = 0.75, sunRays = 0, shadowSoftness = 0.6 },
}

return { Keys = keys, LampsOnAfter = 17.9, LampsOffBefore = 5.9, WindowsOnAfter = 18.3, WindowsOffBefore = 1.2 }
