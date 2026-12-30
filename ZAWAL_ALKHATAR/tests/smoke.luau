local Runtime = require("./runtime/Runtime")
local t = os.clock()
local R = Runtime.new({ place = "builds/ZawalAlKhatar.rbxl", echo = true, rate = 10 })
print("loaded", os.clock() - t)
R.startServer()
R.step(1)
print("server ready", R.workspace:GetAttribute("ServerReady"), os.clock() - t)
R.join("Tester", 1)
R.step(12)
for index, e in R.scheduler.errors do
	if index > 12 then
		break
	end
	print("ERR", e.side, string.format("%.1f", e.at), e.message, "\n", e.trace)
end
print(
	"errors",
	#R.scheduler.errors,
	"cpu",
	R.scheduler.cpu.server,
	R.scheduler.cpu.client,
	"real",
	os.clock() - t
)
local ready = R.workspace:GetAttribute("ServerReady") == true
require("@lune/process").exit(if ready and #R.scheduler.errors == 0 then 0 else 1)
