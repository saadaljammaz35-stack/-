--!strict
-- واجهة واحدة للحفظ: DataStore الحقيقي في اللعبة المنشورة، وذاكرة محلية داخل Studio إذا كان وصول الـAPI مقفلًا.
local DataStoreService = game:GetService("DataStoreService")
local RunService = game:GetService("RunService")

local TableUtil = require(game:GetService("ReplicatedStorage").Shared.Utilities.TableUtil)

local DataStoreAdapter = {}

export type Adapter = { Mode: "live" | "memory", Update: (key: string, transform: (any) -> any) -> any }

function DataStoreAdapter.memory(initial: { [string]: any }?): Adapter
	local records: { [string]: any } = initial or {}
	return {
		Mode = "memory",
		Update = function(key, transform)
			local result = transform(TableUtil.deepCopy(records[key]))
			if result ~= nil then
				records[key] = TableUtil.deepCopy(result)
			end
			return result
		end,
	}
end

function DataStoreAdapter.open(name: string, scope: string): Adapter
	local ok, store = pcall(function()
		return DataStoreService:GetDataStore(name, scope)
	end)
	if RunService:IsStudio() then
		-- Studio without "Enable Studio Access to API Services" throws on the first request.
		local reachable = ok and pcall(function()
			(store :: any):GetAsync("__probe")
		end)
		if not reachable then
			return DataStoreAdapter.memory()
		end
	elseif not ok then
		-- في اللعبة الحقيقية لا ننتقل للذاكرة بصمت: الخطأ يظهر عند التحميل ولا يضيع حفظ أحد.
		return {
			Mode = "live",
			Update = function()
				error(`datastore unavailable: {store}`)
			end,
		}
	end
	return {
		Mode = "live",
		Update = function(key, transform)
			return (store :: any):UpdateAsync(key, transform)
		end,
	}
end

return DataStoreAdapter
