--!strict
-- يلبّس الشخصيات أشكالها الواقعية على جهاز اللاعب: رأس، يدان، ملابس، وغطاء رأس فوق نفس العظام.
-- الخادم يعلن الشكل بخصائص على النموذج (Outfit وSkin وFace...) والقطع المبنية تبقى بديلًا إذا ما توفرت الشبكات.
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local BodyRig = require(ReplicatedStorage.Shared.Config.BodyRig)
local MeshLibrary = require(script.Parent.MeshLibrary)

local PersonVisual = {}
local M = Enum.Material
local rgb = Color3.fromRGB
local BLACK, WHITE, GOLD = rgb(0, 0, 0), rgb(255, 255, 255), rgb(212, 172, 84)

type Paint = { Color3 | Enum.Material | number }
type Look = {
	outfit: string,
	body: string, -- m رجل، f امرأة، c طفل
	face: string,
	skin: Color3,
	hair: Color3,
	beard: string,
	glasses: boolean,
	bare: boolean,
	accent: Color3?,
	chevrons: number,
}
type Plan = { mesh: string, hat: string?, paint: { [string]: Paint } }

local SOLE: Paint = { rgb(34, 27, 22), M.Rubber }
local SANDAL: Paint = { rgb(86, 58, 36), M.Leather }

local function thobe(look: Look, cloth: Color3): Plan
	local child = look.body == "c"
	return {
		mesh = if child then "thobe_c" else "thobe_m",
		hat = if child then "taqiyah" else "shemagh",
		paint = {
			Main = { cloth, M.Fabric },
			Trim = { cloth:Lerp(BLACK, 0.12), M.SmoothPlastic },
			Leather = SANDAL,
			Sole = SOLE,
			Cloth = { rgb(242, 240, 234), M.Fabric },
			Check = { rgb(176, 28, 34), M.Fabric },
			Cord = { rgb(16, 16, 17), M.Fabric },
		},
	}
end

local function military(look: Look): Plan
	local paint: { [string]: Paint } = {
		Main = { rgb(170, 154, 116), M.Fabric },
		Dark = { rgb(108, 90, 62), M.Fabric },
		Mid = { rgb(144, 126, 88), M.Fabric },
		Belt = { rgb(48, 44, 33), M.Fabric },
		Metal = { GOLD, M.Metal },
		Leather = { rgb(94, 73, 50), M.Leather },
		Lace = { rgb(41, 33, 26), M.Fabric },
		Sole = SOLE,
		Beret = { rgb(62, 66, 42), M.Fabric },
	}
	for rank = 1, math.min(look.chevrons, 4) do
		paint["Rank" .. rank] = { GOLD, M.Metal }
	end
	return { mesh = "military", hat = "beret", paint = paint }
end

local function sport(look: Look): Plan
	return {
		mesh = if look.body == "c" then "sport_c" else "sport_m",
		paint = {
			Main = { look.accent or rgb(34, 84, 64), M.Fabric },
			Pants = { rgb(34, 36, 42), M.Fabric },
			Trim = { rgb(236, 236, 234), M.Fabric },
			Shoe = { rgb(236, 236, 236), M.SmoothPlastic },
			Sole = { rgb(222, 222, 220), M.Rubber },
		},
	}
end

local function home(look: Look): Plan
	local dress = look.accent or rgb(116, 86, 110)
	return {
		mesh = "home",
		hat = "scarf",
		paint = {
			Main = { dress, M.Fabric },
			Trim = { dress:Lerp(WHITE, 0.55), M.Fabric },
			Metal = { GOLD, M.Metal },
			Scarf = { dress:Lerp(rgb(240, 232, 220), 0.55), M.Fabric },
			Leather = SANDAL,
			Sole = SOLE,
		},
	}
end

local WARDROBE: { [string]: (Look) -> Plan } = {
	thobe = function(look)
		return thobe(look, look.accent or rgb(246, 246, 242))
	end,
	child = function(look)
		return thobe(look, rgb(240, 240, 236))
	end,
	military = military,
	sport = sport,
	sleep = function(look)
		if look.body == "c" then
			return sport(look)
		end
		return {
			mesh = "sleep",
			paint = {
				Main = { look.accent or rgb(120, 132, 146), M.Fabric },
				Pants = { rgb(74, 80, 92), M.Fabric },
				Trim = { rgb(226, 226, 220), M.SmoothPlastic },
				Leather = SANDAL,
				Sole = SOLE,
			},
		}
	end,
	worker = function()
		return {
			mesh = "worker",
			hat = "cap",
			paint = {
				Main = { rgb(44, 96, 120), M.Fabric },
				Pants = { rgb(50, 54, 62), M.Fabric },
				Trim = { rgb(230, 200, 60), M.Fabric },
				Leather = { rgb(66, 48, 34), M.Leather },
				Sole = SOLE,
			},
		}
	end,
	abaya = function(look)
		return {
			mesh = "abaya",
			hat = "scarf",
			paint = {
				Main = { rgb(24, 23, 26), M.Fabric },
				Trim = { look.accent or rgb(120, 96, 60), M.Fabric },
				Scarf = { rgb(20, 19, 21), M.Fabric },
				Shoe = { rgb(26, 24, 24), M.Leather },
				Sole = SOLE,
			},
		}
	end,
	home = home,
	doctor = function()
		return {
			mesh = "doctor",
			hat = "hijab",
			paint = {
				Main = { rgb(244, 246, 246), M.Fabric },
				Trim = { rgb(206, 210, 210), M.SmoothPlastic },
				Pants = { rgb(40, 60, 74), M.Fabric },
				Badge = { rgb(80, 150, 170), M.SmoothPlastic },
				Scarf = { rgb(60, 90, 104), M.Fabric },
				Shoe = { rgb(230, 230, 230), M.SmoothPlastic },
				Sole = { rgb(200, 200, 200), M.Rubber },
			},
		}
	end,
}
local DRAPED = { shemagh = true, scarf = true, hijab = true }
local WOMEN = { home = true, abaya = true, doctor = true }

function PersonVisual.Read(model: Model): Look
	local function get(name: string, default: any): any
		local value = model:GetAttribute(name)
		return if value == nil then default else value
	end
	local face: string = get("Face", "man_a")
	return {
		outfit = get("Outfit", "thobe"),
		body = if face == "child" then "c" elseif get("Female", false) then "f" else "m",
		face = face,
		skin = get("Skin", rgb(196, 150, 112)),
		hair = get("Hair", rgb(28, 22, 18)),
		beard = get("Beard", "none"),
		glasses = get("Glasses", false),
		bare = get("Bareheaded", false),
		accent = model:GetAttribute("Accent") :: any,
		chevrons = get("Chevrons", 0),
	}
end

-- الملابس والألوان لشكل معين. الزي اللي ما له مقاس على الجسم يتحول لأقرب زي مناسب.
function PersonVisual.Plan(look: Look): Plan
	local outfit = look.outfit
	if look.body == "f" and not WOMEN[outfit] then
		outfit = "home"
	elseif look.body ~= "f" and WOMEN[outfit] then
		outfit = "sleep"
	end
	local plan = (WARDROBE[outfit] or WARDROBE.sport)(look)
	local paint = plan.paint
	if look.bare and look.body ~= "f" then
		plan.hat = nil
	end
	local gray = look.beard == "gray"
	local hair = if gray then rgb(112, 108, 104) else look.hair
	paint.Skin = { look.skin }
	paint.Lips = { look.skin:Lerp(rgb(172, 82, 76), if look.body == "f" then 0.6 else 0.42) }
	paint.Brow = { if gray then rgb(92, 88, 84) else hair }
	paint.White = { rgb(236, 232, 226) }
	paint.Iris = { rgb(62, 38, 22) }
	paint.Pupil = { rgb(8, 8, 8) }
	paint.Lash = { rgb(18, 14, 13) }
	paint.Frame = { rgb(20, 20, 22) }
	paint.Lens = { rgb(196, 208, 214), M.Glass, 0.8 }
	-- الشماغ والطرحة يغطون الشعر كله
	if plan.hat ~= "shemagh" and plan.hat ~= "scarf" and plan.hat ~= "hijab" then
		paint.Hair = { hair }
	end
	if look.body == "m" then
		if look.beard == "short" then
			paint.BeardShort = { hair:Lerp(look.skin, 0.22) }
		elseif look.beard == "full" then
			paint.BeardFull = { hair }
		elseif gray then
			paint.BeardFull = { rgb(186, 184, 180) }
		end
	end
	return plan
end

local function bases(limb: string): { string }
	-- تنورة الثوب تتبع الساقين معًا
	return if limb == "UpperLeg" or limb == "LowerLeg" then { "Left" .. limb, "Right" .. limb } else { limb }
end

local turns = setmetatable({}, { __mode = "k" }) :: { [Model]: number }
local watched = setmetatable({}, { __mode = "k" }) :: { [Model]: boolean }

local function hide(part: Instance)
	if
		part:IsA("BasePart")
		and part:GetAttribute("Limb")
		and part.Parent
		and part.Parent.Name ~= "Figure"
	then
		part.Transparency = 1
	end
end

function PersonVisual._wear(model: Model, plan: Plan, names: { string })
	local scale: number = (model:GetAttribute("BodyScale") or 1) :: any
	local figure = Instance.new("Folder")
	figure.Name = "Figure"
	for _, name in names do
		-- قماش الرأس يرتفع قليلًا عن الكتف حتى لا يخترقه الكتف عند رفع الذراع.
		local ease = if DRAPED[name] then Vector3.new(1.06, 1.004, 1.06) else Vector3.one
		for slot, template in MeshLibrary.Get("People", name) :: MeshLibrary.Set do
			local pieces = string.split(slot, ".")
			local paint = plan.paint[pieces[2]] :: any
			if not paint then
				continue
			end
			for _, limb in bases(pieces[1]) do
				local bone = model:FindFirstChild(limb) :: BasePart?
				if bone then
					local copy =
						MeshLibrary.Attach(template, bone, BodyRig.Origin(bone, scale), ease * scale, figure)
					copy.Name = slot
					copy.Color = paint[1]
					copy.Material = paint[2] or M.SmoothPlastic
					copy.Transparency = paint[3] or 0
					copy.DoubleSided = true
					copy.CastShadow = pieces[1] ~= "Head" or paint[2] ~= nil
					copy:SetAttribute("Limb", limb)
				end
			end
		end
	end
	local old = model:FindFirstChild("Figure")
	if old then
		old:Destroy()
	end
	figure.Parent = model
	for _, part in model:GetDescendants() do
		hide(part)
	end
	if not watched[model] then
		watched[model] = true
		-- قطع زي جديد وصلت من الخادم: تبقى مخفية لين تجهز شبكاته.
		model.DescendantAdded:Connect(hide)
	end
end

-- يلبّس الشخصية حسب خصائصها الحالية. ينادى عند ظهورها وعند كل تغيير زي.
function PersonVisual.Dress(model: Model)
	local turn = (turns[model] or 0) + 1
	turns[model] = turn
	local look = PersonVisual.Read(model)
	local plan = PersonVisual.Plan(look)
	local names = { plan.mesh, look.face, "hands_" .. look.body }
	if plan.hat then
		table.insert(names, plan.hat)
	end
	if look.glasses then
		table.insert(names, "glasses")
	end
	local function step(index: number)
		if turns[model] ~= turn or not model.Parent then
			return
		elseif names[index] then
			MeshLibrary.When("People", names[index], function()
				step(index + 1)
			end)
		else
			PersonVisual._wear(model, plan, names)
		end
	end
	step(1)
end

return PersonVisual
