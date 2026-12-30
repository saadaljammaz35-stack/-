--!strict
-- صيغة مختصرة لكتابة الحوار: أقسام فيها أسطر متتابعة، تُحوّل إلى عقد مرتبطة.
-- السطر: { المتكلم، النص، options = { { نص، قسم، آثار، شرط } }, effects = {}, when = شرط }
-- القسم: قائمة أسطر، و go = اسم القسم التالي (اختياري).
local DialogueScript = {}

function DialogueScript.compile(source: { [string]: any }): any
	local nodes = {}
	for name, section in source do
		for index, line in section do
			if type(index) ~= "number" then
				continue
			end
			local following: string? = nil
			if section[index + 1] then
				following = `{name}{index + 1}`
			elseif section.go then
				assert(source[section.go], `missing section {section.go}`)
				following = `{section.go}1`
			end
			local options = nil
			if line.options then
				options = {}
				for _, option in line.options do
					assert(option[2] == nil or source[option[2]], `missing section {option[2]}`)
					table.insert(options, {
						text = option[1],
						next = if option[2] then `{option[2]}1` else following,
						effects = option[3],
						condition = option[4],
					})
				end
			end
			nodes[`{name}{index}`] = {
				speaker = line[1],
				text = line[2],
				next = following,
				options = options,
				effects = line.effects,
				when = line.when,
				otherwise = following,
			}
		end
	end
	assert(nodes.main1, "dialogue needs a main section")
	return { start = "main1", nodes = nodes }
end

-- آثار شائعة.
function DialogueScript.flag(key: string, value: any?): any
	return { flag = key, value = value }
end

function DialogueScript.add(key: string, amount: number): any
	return { flag = key, add = amount }
end

function DialogueScript.relation(npc: string, delta: number, memory: string?): any
	return { relation = npc, delta = delta, memory = memory }
end

return DialogueScript
