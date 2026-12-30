--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
local Theme = require(script.Parent.Parent.Theme)
local Conditions = require(ReplicatedStorage.Shared.Utilities.Conditions)
local SideMissionsConfig = require(ReplicatedStorage.Shared.Config.SideMissionsConfig)

return function(page: Instance, ctx: any)
	local profile = ctx.Profile()
	local story, side = ctx.UI.Objectives.story, ctx.UI.Objectives.side
	Rows.heading(page, 1, "القصة")
	if story then
		Rows.item(page, 2, story.text, story.hint)
	else
		Rows.item(
			page,
			2,
			if profile.story.finished then "أكملت القصة" else "ما فيه هدف الحين",
			"الحي مفتوح لك"
		)
	end
	Rows.heading(page, 3, "المهام الجانبية")
	if side then
		local card = Rows.item(page, 4, side.text, side.hint, "شغالة", Theme.Blue)
		Kit.button("إلغاء المهمة", {
			Size = UDim2.new(1, 0, 0, 36),
			LayoutOrder = 3,
			BackgroundColor3 = Color3.fromRGB(96, 34, 30),
			Parent = card,
		}, function()
			ctx.Action("mission_cancel")
		end)
	end
	local order = 5
	for _, mission in SideMissionsConfig :: { any } do
		local done = (profile.missions.completed[mission.id] or 0) :: any
		done = if type(done) == "number" then done elseif done then 1 else 0
		local available = Conditions.check(mission.when, profile) and (mission.repeatable or done == 0)
		if available or done > 0 then
			order += 1
			local card = Rows.item(
				page,
				order,
				mission.title,
				`{mission.giver}: {mission.description}`,
				if mission.reward.money
					then Format.money(mission.reward.money)
					elseif done > 0 then "تمت"
					else nil,
				if done > 0 then Theme.Green else Theme.Sand
			)
			if available and not side then
				Kit.button("ابدأ", {
					Size = UDim2.new(1, 0, 0, 36),
					LayoutOrder = 3,
					BackgroundColor3 = Color3.fromRGB(84, 62, 140),
					Parent = card,
				}, function()
					ctx.Close()
					ctx.Action("mission_start", mission.id)
				end)
			end
		end
	end
	if order == 5 then
		Rows.item(page, 6, "ما فيه مهام للحين", "تفتح لك بعد التخرج")
	end
end
