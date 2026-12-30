-- أداة صغيرة للاختبارات: تعد النجاح والفشل وتطبع ملخصًا ورمز خروج صحيحًا.
local process = require("@lune/process")
return function(name)
	local Check = { passed = 0, failed = {} }
	local began = os.clock()
	function Check.ok(label, condition, detail)
		if condition then
			Check.passed += 1
		else
			table.insert(Check.failed, `{label}{if detail ~= nil then ` ({detail})` else ""}`)
		end
		return condition
	end
	function Check.throws(label, fn, text)
		local ok, message = pcall(fn)
		Check.ok(
			label,
			not ok and (text == nil or string.find(tostring(message), text, 1, true) ~= nil),
			tostring(message)
		)
	end
	function Check.finish()
		print(
			`{name}: {Check.passed} passed, {#Check.failed} failed (real {string.format(
				"%.1f",
				os.clock() - began
			)}s)`
		)
		for index, text in Check.failed do
			if index <= 30 then
				print(`  FAIL {string.sub(text, 1, 700)}`)
			end
		end
		process.exit(if #Check.failed == 0 then 0 else 1)
	end
	return Check
end
