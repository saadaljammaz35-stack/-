--!strict
-- أربع درجات. GraphicsController يطبقها، وAUTO يختار حسب الجهاز ثم يخفض إذا نزل الإطار.

export type Level = {
	detailDistance: number, smallPropDistance: number, maxStreetLights: number, particleRate: number,
	trafficCars: number, trafficDistance: number, npcDistance: number, npcDetail: number,
	shadows: boolean, lampShadows: boolean, bloom: boolean, sunRays: boolean, depthOfField: boolean, colorGrading: boolean,
	rainRate: number, skyTrails: number, reflections: boolean,
}

local levels: { [string]: Level } = {
	LOW = { detailDistance = 110, smallPropDistance = 60, maxStreetLights = 6, particleRate = 0.25, trafficCars = 8, trafficDistance = 260, npcDistance = 90, npcDetail = 0, shadows = false, lampShadows = false, bloom = false, sunRays = false, depthOfField = false, colorGrading = true, rainRate = 0.3, skyTrails = 0.4, reflections = false },
	MEDIUM = { detailDistance = 220, smallPropDistance = 130, maxStreetLights = 14, particleRate = 0.55, trafficCars = 14, trafficDistance = 420, npcDistance = 160, npcDetail = 1, shadows = true, lampShadows = false, bloom = true, sunRays = false, depthOfField = false, colorGrading = true, rainRate = 0.6, skyTrails = 0.7, reflections = true },
	HIGH = { detailDistance = 380, smallPropDistance = 240, maxStreetLights = 26, particleRate = 0.85, trafficCars = 20, trafficDistance = 620, npcDistance = 260, npcDetail = 2, shadows = true, lampShadows = false, bloom = true, sunRays = true, depthOfField = false, colorGrading = true, rainRate = 0.85, skyTrails = 1, reflections = true },
	ULTRA = { detailDistance = 700, smallPropDistance = 420, maxStreetLights = 44, particleRate = 1, trafficCars = 26, trafficDistance = 900, npcDistance = 380, npcDetail = 2, shadows = true, lampShadows = true, bloom = true, sunRays = true, depthOfField = true, colorGrading = true, rainRate = 1, skyTrails = 1.3, reflections = true },
}

return { Levels = levels, Order = { "LOW", "MEDIUM", "HIGH", "ULTRA" }, AutoDowngradeFps = 28, AutoCheckSeconds = 6 }
