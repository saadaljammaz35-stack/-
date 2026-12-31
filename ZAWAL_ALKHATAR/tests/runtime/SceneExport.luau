-- يصدّر ما تراه الكاميرا من العالم (قطع ولافتات) إلى JSON لمعاينة اللقطات خارج Roblox.
local fs = require("@lune/fs")
local serde = require("@lune/serde")
local function r(x)
	return math.floor(x * 1000 + 0.5) / 1000
end
return function(R, path, frame, fov, radius)
	local eye, look = frame.Position, frame.LookVector
	local list, signs, inside = {}, {}, nil
	local meshes, known = {}, {}
	-- الشبكات تنكتب مرة وحدة، والقطع تشير لها برقمها (من 100).
	local function shapeOf(mesh)
		if known[mesh] then
			return known[mesh]
		end
		local position, normal, color = {}, {}, nil
		local lo, hi = mesh.Vertex[1], mesh.Vertex[1]
		for _, v in mesh.Vertex do
			lo, hi = lo:Min(v), hi:Max(v)
		end
		local size = hi - lo
		if #mesh.Color > 0 then
			color = {}
		end
		for _, face in mesh.Face do
			for corner = 1, 3 do
				local v, n = mesh.Vertex[face.v[corner]], mesh.Normal[face.Normal[corner]]
				table.insert(position, r(v.X / math.max(size.X, 1e-4)))
				table.insert(position, r(v.Y / math.max(size.Y, 1e-4)))
				table.insert(position, r(v.Z / math.max(size.Z, 1e-4)))
				-- المصفوفة في المعاينة فيها تكبير، فنعوض عنه في النواظم.
				table.insert(normal, r(n.X * size.X))
				table.insert(normal, r(n.Y * size.Y))
				table.insert(normal, r(n.Z * size.Z))
				if color then
					local c = mesh.Color[face.Color[corner]]
					table.insert(color, r(c.R))
					table.insert(color, r(c.G))
					table.insert(color, r(c.B))
				end
			end
		end
		table.insert(meshes, { p = position, n = normal, c = color })
		known[mesh] = 99 + #meshes
		return known[mesh]
	end
	for _, d in R.workspace:GetDescendants() do
		if
			d:IsA("BasePart")
			and d.ClassName ~= "Terrain"
			and d.Name ~= "ShieldDome"
			and d.Transparency < 1
		then
			local cf, s = d.CFrame, d.Size
			local offset = cf.Position - eye
			local reach = s.Magnitude / 2
			local distance = offset.Magnitude - reach
			if distance < radius and offset:Dot(look) > -reach then
				local shape = 0
				if rawget(d, "_shape") then
					shape = shapeOf(rawget(d, "_shape"))
				elseif d.ClassName == "WedgePart" then
					shape = 1
				elseif d.ClassName == "Part" then
					local kind = string.match(tostring(d.Shape), "(%w+)$")
					if kind == "Ball" or d:FindFirstChildWhichIsA("SpecialMesh") then
						shape = 2
					elseif kind == "Cylinder" then
						shape = 3
					end
				end
				local c = { cf:GetComponents() }
				local row = { shape, r(s.X), r(s.Y), r(s.Z) }
				for i = 1, 12 do
					table.insert(row, r(c[i]))
				end
				local material = string.match(tostring(d.Material), "(%w+)$")
				if d.Reflectance > 0.03 and material ~= "Neon" then
					material = `R{math.floor(d.Reflectance * 20 + 0.5) / 20}`
				end
				for _, value in { r(d.Color.R), r(d.Color.G), r(d.Color.B), r(d.Transparency), material } do
					table.insert(row, value)
				end
				table.insert(list, row)
				local gui = d:FindFirstChildWhichIsA("SurfaceGui")
				local label = gui and gui:FindFirstChildWhichIsA("TextLabel")
				if label then
					table.insert(signs, {
						text = label.Text,
						face = string.match(tostring(gui.Face), "(%w+)$"),
						size = { r(s.X), r(s.Y), r(s.Z) },
						cf = c,
						color = { label.TextColor3.R, label.TextColor3.G, label.TextColor3.B },
					})
				end
				local localEye = cf:PointToObjectSpace(eye)
				if
					math.abs(localEye.X) < s.X / 2
					and math.abs(localEye.Y) < s.Y / 2
					and math.abs(localEye.Z) < s.Z / 2
				then
					inside = d:GetFullName()
				end
			end
		end
	end
	fs.writeFile(
		path,
		serde.encode("json", {
			parts = list,
			signs = signs,
			meshes = meshes,
			eye = { eye.X, eye.Y, eye.Z },
			at = { eye.X + look.X * 10, eye.Y + look.Y * 10, eye.Z + look.Z * 10 },
			fov = fov,
			hour = R.workspace:GetAttribute("Clock") or 12,
		})
	)
	return inside
end
