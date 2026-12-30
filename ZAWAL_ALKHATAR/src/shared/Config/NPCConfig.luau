--!strict
-- الشخصيات: الاسم، الشكل، الوظيفة، البيت، والجدول اليومي. كل الشخصيات خيالية.
-- schedule: { الساعة، نقطة، حالة }. الشخصية تمشي بين النقاط إذا كان اللاعب قريبًا، وتنتقل مباشرة إذا كان بعيدًا.

local rgb = Color3.fromRGB

export type Slot = { number | string }
export type Person = {
	name: string, job: string, look: any, home: string, schedule: { Slot },
	relationship: number, dialogue: string?, soldier: boolean?, story: boolean?,
}

local TAN, BROWN, LIGHT, DARK = rgb(196, 150, 112), rgb(164, 116, 82), rgb(222, 180, 144), rgb(118, 80, 56)

local people: { [string]: Person } = {
	mother = { name = "أمي نورة", job = "ربة بيت", look = { skin = LIGHT, female = true, outfit = "home" }, home = "MotherBed", relationship = 85, dialogue = "mother_daily", schedule = { { 4.8, "MotherRoom", "Idle" }, { 6, "KitchenStove", "Working" }, { 9, "LivingSofa", "Sitting" }, { 12, "KitchenStove", "Working" }, { 14, "MotherRoom", "Idle" }, { 16.5, "HomeYard", "Idle" }, { 18.5, "KitchenStove", "Working" }, { 20, "LivingSofa", "Sitting" }, { 23, "MotherBed", "Sleeping" } } },
	reem = { name = "ريم", job = "طالبة جامعة", look = { skin = LIGHT, female = true, outfit = "home", accent = rgb(80, 120, 138), scale = 0.94 }, home = "ReemRoom", relationship = 70, dialogue = "reem_daily", schedule = { { 6.5, "ReemRoom", "Idle" }, { 8, "LivingCenter", "Idle" }, { 10, "ReemRoom", "Working" }, { 17, "HomeYard", "Idle" }, { 19, "ReemRoom", "Working" }, { 23.5, "ReemRoom", "Sleeping" } } },
	father = { name = "أبوي سالم", job = "عسكري", look = { skin = TAN, beard = "full", outfit = "military" }, home = "", relationship = 100, story = true, schedule = {} },
	fahd_child = { name = "فهد الصغير", job = "طفل", look = { skin = TAN, beard = "none", outfit = "child", scale = 0.64 }, home = "", relationship = 100, story = true, schedule = {} },
	turki = { name = "تركي", job = "زميل الدفعة", look = { skin = BROWN, beard = "short", outfit = "military" }, home = "Barracks", relationship = 55, dialogue = "turki_daily", soldier = true, schedule = { { 6, "OpsTeamA", "Working" }, { 14, "BaseParking", "Idle" }, { 17, "PitchCenter", "Idle" }, { 21, "Barracks", "Sleeping" } } },
	majid = { name = "الرائد ماجد", job = "قائد المناوبة", look = { skin = TAN, beard = "gray", outfit = "military" }, home = "Barracks", relationship = 45, dialogue = "majid_daily", soldier = true, schedule = { { 5, "OpsCommander", "Working" }, { 16, "CommandFront", "Idle" }, { 18, "OpsCommander", "Working" }, { 23, "Barracks", "Sleeping" } } },
	saud = { name = "سعود", job = "فني أنظمة", look = { skin = DARK, beard = "short", outfit = "military", glasses = true }, home = "Barracks", relationship = 50, dialogue = "saud_daily", soldier = true, schedule = { { 6, "OpsTeamB", "Working" }, { 15, "Hangar", "Working" }, { 22, "Barracks", "Sleeping" } } },
	bandar = { name = "بندر", job = "سواق المركبات", look = { skin = BROWN, beard = "full", outfit = "military" }, home = "Barracks", relationship = 50, dialogue = "bandar_daily", soldier = true, schedule = { { 6, "Hangar", "Working" }, { 13, "BaseParking", "Idle" }, { 21, "Barracks", "Sleeping" } } },
	hind = { name = "د. هند", job = "طبيبة المستوصف", look = { skin = LIGHT, female = true, outfit = "doctor" }, home = "ClinicInside", relationship = 45, dialogue = "hind_daily", schedule = { { 7, "ClinicDoctor", "Working" }, { 13, "ClinicFront", "Idle" }, { 15, "ClinicDoctor", "Working" }, { 22, "ClinicInside", "Sleeping" } } },
	abu_khaled = { name = "أبو خالد", job = "جار متقاعد", look = { skin = TAN, beard = "gray", outfit = "thobe" }, home = "NeighborDoor", relationship = 60, dialogue = "abu_khaled_daily", schedule = { { 4.6, "MosqueFront", "Walking" }, { 7, "NeighborDoor", "Sitting" }, { 11.5, "MosqueFront", "Walking" }, { 13, "NeighborDoor", "Idle" }, { 16, "ParkBench", "Sitting" }, { 18, "MosqueInside", "Idle" }, { 20, "NeighborDoor", "Idle" }, { 22, "NeighborDoor", "Sleeping" } } },
	abdulrahman = { name = "عبدالرحمن", job = "صاحب البقالة", look = { skin = BROWN, beard = "short", outfit = "thobe", accent = rgb(214, 206, 188) }, home = "GroceryClerk", relationship = 50, dialogue = "abdulrahman_daily", schedule = { { 6, "GroceryClerk", "Working" }, { 23, "GroceryClerk", "Sleeping" } } },

	-- سكان الحي
	cook = { name = "الشيف قاسم", job = "طباخ", look = { skin = BROWN, beard = "short", outfit = "worker" }, home = "RestaurantCounter", relationship = 40, dialogue = "ambient_cook", schedule = { { 10, "RestaurantCounter", "Working" }, { 23.5, "RestaurantCounter", "Sleeping" } } },
	pumpman = { name = "سليم", job = "عامل المحطة", look = { skin = DARK, beard = "none", outfit = "worker" }, home = "StationPump", relationship = 40, dialogue = "ambient_station", schedule = { { 0, "StationPump", "Working" } } },
	washer = { name = "راجو", job = "عامل المغسلة", look = { skin = DARK, beard = "none", outfit = "worker" }, home = "CarWashFront", relationship = 40, dialogue = "ambient_wash", schedule = { { 7, "CarWashFront", "Working" }, { 22, "CarWashFront", "Sleeping" } } },
	salesman = { name = "مشعل", job = "بائع سيارات", look = { skin = LIGHT, beard = "short", outfit = "thobe" }, home = "DealerDesk", relationship = 40, dialogue = "ambient_dealer", schedule = { { 9, "DealerDesk", "Working" }, { 21, "DealerDesk", "Sleeping" } } },
	imam = { name = "الشيخ عبدالله", job = "إمام الجامع", look = { skin = TAN, beard = "gray", outfit = "thobe" }, home = "MosqueInside", relationship = 55, dialogue = "ambient_imam", schedule = { { 4, "MosqueInside", "Idle" }, { 8, "MosqueFront", "Idle" }, { 11.5, "MosqueInside", "Idle" }, { 21.5, "MosqueInside", "Sleeping" } } },
	teacher = { name = "الأستاذ ناصر", job = "معلم", look = { skin = LIGHT, beard = "short", outfit = "thobe", glasses = true }, home = "SchoolFront", relationship = 45, dialogue = "ambient_teacher", schedule = { { 6.5, "SchoolFront", "Idle" }, { 7.5, "SchoolYard", "Working" }, { 13.5, "ShopsFront", "Walking" }, { 17, "ParkCenter", "Walking" }, { 21, "SchoolFront", "Sleeping" } } },
	kid1 = { name = "سلمان", job = "طالب", look = { skin = LIGHT, beard = "none", outfit = "child", scale = 0.66 }, home = "ParkPlay", relationship = 50, dialogue = "ambient_kid", schedule = { { 7, "SchoolYard", "Idle" }, { 13, "ParkPlay", "Idle" }, { 18.5, "ParkPlay", "Sleeping" } } },
	kid2 = { name = "نايف", job = "طالب", look = { skin = BROWN, beard = "none", outfit = "sport", scale = 0.7, accent = rgb(40, 110, 170) }, home = "PitchCenter", relationship = 50, dialogue = "ambient_kid", schedule = { { 7, "SchoolYard", "Idle" }, { 15, "PitchCenter", "Idle" }, { 19, "PitchCenter", "Sleeping" } } },
	walker1 = { name = "أبو سعد", job = "موظف", look = { skin = TAN, beard = "full", outfit = "thobe" }, home = "ShopsFront", relationship = 40, dialogue = "ambient_neighbor", schedule = { { 6, "ParkCenter", "Walking" }, { 9, "ShopsFront", "Walking" }, { 12, "MosqueFront", "Walking" }, { 16, "ShopsInside", "Idle" }, { 20, "RestaurantTable", "Sitting" }, { 23, "ShopsFront", "Sleeping" } } },
	walker2 = { name = "أم تركي", job = "ربة بيت", look = { skin = LIGHT, female = true, outfit = "abaya" }, home = "HomeSidewalk", relationship = 45, dialogue = "ambient_neighbor", schedule = { { 7, "HomeSidewalk", "Walking" }, { 9, "GroceryFront", "Walking" }, { 11, "HomeSidewalk", "Walking" }, { 17, "ParkCenter", "Walking" }, { 21, "HomeSidewalk", "Sleeping" } } },
	walker3 = { name = "عمر", job = "رياضي الحي", look = { skin = DARK, beard = "none", outfit = "sport" }, home = "ParkCenter", relationship = 40, dialogue = "ambient_neighbor", schedule = { { 5, "ParkCenter", "Walking" }, { 7, "HomeSidewalk", "Walking" }, { 9, "PitchCenter", "Idle" }, { 17, "ParkCenter", "Walking" }, { 19, "ShopsFront", "Walking" }, { 22, "ParkCenter", "Sleeping" } } },
	electrician = { name = "المهندس وليد", job = "شركة الكهرباء", look = { skin = TAN, beard = "short", outfit = "worker" }, home = "SubstationFront", relationship = 40, dialogue = "ambient_electric", schedule = { { 7, "SubstationFront", "Working" }, { 17, "ShopsFront", "Walking" }, { 21, "SubstationFront", "Sleeping" } } },
	guard = { name = "حارس البوابة", job = "حراسة القاعدة", look = { skin = BROWN, beard = "short", outfit = "military" }, home = "BaseGateGuard", relationship = 40, dialogue = "ambient_guard", soldier = true, schedule = { { 0, "BaseGateGuard", "Working" } } },
	soldier = { name = "عسكري", job = "طابور", look = { skin = TAN, beard = "none", outfit = "military" }, home = "", relationship = 40, story = true, soldier = true, schedule = {} },
}

return {
	People = people,
	ThinkSeconds = 1.5, -- تحديث منطقي لكل الشخصيات القريبة
	WalkSpeed = 8,
	RunSpeed = 15,
	NearDistance = 260, -- أبعد من هذا: تنقل فوري بلا حركة
	SpawnDistance = 420, -- أبعد من هذا: بيانات فقط بلا نموذج
}
