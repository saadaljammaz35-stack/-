--!strict
-- محمّل الخدمات: يرتب حسب التبعيات ثم Init ثم Start، ويعزل أعطال الخدمات غير الحرجة.
-- Used by both bootstraps (server services and client controllers).

local Log = require(script.Parent.Log)

export type Module = {
	Name: string,
	Dependencies: { string }?,
	Critical: boolean?,
	Init: ((self: any, context: any) -> ())?,
	Start: ((self: any) -> ())?,
}

export type Report = { order: { string }, failed: { [string]: string }, started: { string } }

local ServiceLoader = {}

-- Topological order. Reports missing dependencies and cycles by name instead of hanging.
function ServiceLoader.order(modules: { [string]: Module }): { string }
	local ordered: { string } = {}
	local marks: { [string]: string } = {}
	local names = {}
	for name in modules do
		table.insert(names, name)
	end
	table.sort(names)

	local function visit(name: string, trail: { string })
		if marks[name] == "done" then
			return
		end
		if marks[name] == "open" then
			error(`dependency cycle: {table.concat(trail, " -> ")} -> {name}`, 0)
		end
		marks[name] = "open"
		table.insert(trail, name)
		for _, dependency in modules[name].Dependencies or {} do
			if not modules[dependency] then
				error(`{name} depends on missing module {dependency}`, 0)
			end
			visit(dependency, trail)
		end
		table.remove(trail)
		marks[name] = "done"
		table.insert(ordered, name)
	end

	for _, name in names do
		visit(name, {})
	end
	return ordered
end

function ServiceLoader.load(folder: Instance, scope: string): { [string]: Module }
	local modules: { [string]: Module } = {}
	for _, child in folder:GetChildren() do
		if child:IsA("ModuleScript") then
			local ok, result = pcall(require, child)
			if not ok then
				error(`{scope}: failed to require {child.Name}: {result}`, 0)
			end
			local module = result :: any
			assert(
				type(module) == "table" and module.Name == child.Name,
				`{child.Name} must export a table with matching Name`
			)
			modules[child.Name] = module
		end
	end
	return modules
end

function ServiceLoader.run(modules: { [string]: Module }, context: any, scope: string): Report
	local order = ServiceLoader.order(modules)
	local report: Report = { order = order, failed = {}, started = {} }

	local function guard(name: string, phase: string, fn: () -> ())
		if report.failed[name] then
			return
		end
		for _, dependency in modules[name].Dependencies or {} do
			if report.failed[dependency] then
				report.failed[name] = `skipped: dependency {dependency} failed`
				Log.warn(scope, `{name} {report.failed[name]}`)
				return
			end
		end
		local ok, message = (xpcall :: any)(fn, function(err)
			return `{err}\n{debug.traceback(nil, 2)}`
		end)
		if not ok then
			report.failed[name] = `{phase}: {message}`
			Log.warn(scope, `{name} failed in {phase}: {message}`)
			if modules[name].Critical then
				error(`critical module {name} failed in {phase}: {message}`, 0)
			end
		end
	end

	for _, name in order do
		guard(name, "Init", function()
			if modules[name].Init then
				(modules[name].Init :: any)(modules[name], context)
			end
		end)
	end
	for _, name in order do
		guard(name, "Start", function()
			if modules[name].Start then
				(modules[name].Start :: any)(modules[name])
			end
		end)
		if not report.failed[name] then
			table.insert(report.started, name)
		end
	end
	return report
end

return ServiceLoader
