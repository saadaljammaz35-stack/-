--!strict
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Format = require(ReplicatedStorage.Shared.Utilities.Format)
local Kit = require(script.Parent.Parent.Kit)
local Rows = require(script.Parent.Parent.Rows)
local Theme = require(script.Parent.Parent.Theme)
local NPCConfig = require(ReplicatedStorage.Shared.Config.NPCConfig)

-- جهات الاتصال مع قوة العلاقة، واتصال صادر.
return function(page: Instance, ctx: any)
	local profile = ctx.Profile()
	local people = {}
	for id, person in NPCConfig.People do
		if person.dialogue and not person.story and not string.find(person.dialogue, "ambient") then
			table.insert(
				people,
				{ id = id, person = person, score = profile.relationships[id] or person.relationship }
			)
		end
	end
	table.sort(people, function(a: any, b: any)
		return if a.score == b.score then a.id < b.id else a.score > b.score
	end)
	for order, entry in people do
		local mood = if entry.score >= 80
			then "قريب منك"
			elseif entry.score >= 55 then "علاقة طيبة"
			elseif entry.score >= 30 then "معرفة"
			else "زعلان منك"
		local card = Rows.item(
			page,
			order,
			entry.person.name,
			`{entry.person.job} · {mood}`,
			Format.arabicDigits(`{math.floor(entry.score)}`),
			if entry.score >= 55 then Theme.Green else Theme.Amber
		)
		Kit.button("اتصل", {
			Size = UDim2.new(1, 0, 0, 36),
			LayoutOrder = 3,
			BackgroundColor3 = Color3.fromRGB(34, 110, 62),
			Parent = card,
		}, function()
			ctx.Close()
			ctx.Action("call_out", entry.id)
		end)
	end
end
