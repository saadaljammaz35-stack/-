--!strict
--!native
-- يفك الشبكات المضغوطة اللي تكتبها tools/mesh/meshlib.py (نفس ترتيب البايتات).
local MeshPack = {}

export type Shape = {
	vertices: { Vector3 },
	normals: { Vector3 },
	colors: { Color3 }?,
	uvs: { Vector2 }?,
	faces: { { number } }, -- أرقام النقاط من 1
	center: Vector3,
	size: Vector3,
}

local VERSION = 1
local HEADER = 40

local digits = buffer.create(256)
for index = 0, 255 do
	buffer.writeu8(digits, index, 255)
end
for index, char in string.split("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", "") do
	buffer.writeu8(digits, string.byte(char), index - 1)
end

function MeshPack.Bytes(text: string): buffer
	local source = buffer.fromstring(text)
	local length = buffer.len(source)
	while length > 0 and buffer.readu8(source, length - 1) == 61 do
		length -= 1
	end
	local out = buffer.create(length * 3 // 4)
	local at = 0
	for index = 0, length - 4, 4 do
		local word = buffer.readu8(digits, buffer.readu8(source, index)) * 262144
			+ buffer.readu8(digits, buffer.readu8(source, index + 1)) * 4096
			+ buffer.readu8(digits, buffer.readu8(source, index + 2)) * 64
			+ buffer.readu8(digits, buffer.readu8(source, index + 3))
		buffer.writeu8(out, at, word // 65536)
		buffer.writeu8(out, at + 1, word // 256 % 256)
		buffer.writeu8(out, at + 2, word % 256)
		at += 3
	end
	local rest = length % 4
	if rest >= 2 then
		local tail = length - rest
		local word = buffer.readu8(digits, buffer.readu8(source, tail)) * 262144
			+ buffer.readu8(digits, buffer.readu8(source, tail + 1)) * 4096
		if rest == 3 then
			word += buffer.readu8(digits, buffer.readu8(source, tail + 2)) * 64
		end
		buffer.writeu8(out, at, word // 65536)
		if rest == 3 then
			buffer.writeu8(out, at + 1, word // 256 % 256)
		end
	end
	return out
end

function MeshPack.Decode(text: string): Shape
	local data = MeshPack.Bytes(text)
	assert(buffer.readu32(data, 0) == VERSION, "نسخة شبكة غير معروفة")
	local flags, count, triangles = buffer.readu32(data, 4), buffer.readu32(data, 8), buffer.readu32(data, 12)
	local center = Vector3.new(buffer.readf32(data, 16), buffer.readf32(data, 20), buffer.readf32(data, 24))
	local size = Vector3.new(buffer.readf32(data, 28), buffer.readf32(data, 32), buffer.readf32(data, 36))
	local at = HEADER
	local vertices, normals = table.create(count) :: { Vector3 }, table.create(count) :: { Vector3 }
	for index = 1, count do
		vertices[index] = Vector3.new(
			(buffer.readu16(data, at) / 65535 - 0.5) * size.X,
			(buffer.readu16(data, at + 2) / 65535 - 0.5) * size.Y,
			(buffer.readu16(data, at + 4) / 65535 - 0.5) * size.Z
		)
		at += 6
	end
	for index = 1, count do
		local normal =
			Vector3.new(buffer.readi8(data, at), buffer.readi8(data, at + 1), buffer.readi8(data, at + 2))
		normals[index] = if normal.Magnitude > 0 then normal.Unit else Vector3.yAxis
		at += 3
	end
	local colors: { Color3 }? = nil
	if flags % 2 == 1 then
		local list = table.create(count) :: { Color3 }
		for index = 1, count do
			list[index] = Color3.fromRGB(
				buffer.readu8(data, at),
				buffer.readu8(data, at + 1),
				buffer.readu8(data, at + 2)
			)
			at += 3
		end
		colors = list
	end
	local uvs: { Vector2 }? = nil
	if flags // 2 % 2 == 1 then
		local list = table.create(count) :: { Vector2 }
		for index = 1, count do
			list[index] = Vector2.new(buffer.readu16(data, at) / 65535, buffer.readu16(data, at + 2) / 65535)
			at += 4
		end
		uvs = list
	end
	local faces = table.create(triangles) :: { { number } }
	for index = 1, triangles do
		faces[index] = {
			buffer.readu16(data, at) + 1,
			buffer.readu16(data, at + 2) + 1,
			buffer.readu16(data, at + 4) + 1,
		}
		at += 6
	end
	return {
		vertices = vertices,
		normals = normals,
		colors = colors,
		uvs = uvs,
		faces = faces,
		center = center,
		size = size,
	}
end

-- يجمع أجزاء نموذج واحد من ملفاته المرقمة: name_1 ثم name_2 ...
-- يرجع الأسماء بترتيبها والنص الكامل لكل شكل.
function MeshPack.Gather(folder: Instance, name: string): ({ string }, { [string]: string })
	local order: { string }, pieces: { [string]: { string } } = {}, {}
	local index = 1
	while true do
		local module = folder:FindFirstChild(`{name}_{index}`)
		if not module then
			break
		end
		for _, row in (require :: any)(module) do
			local key = row[1]
			if not pieces[key] then
				pieces[key] = {}
				table.insert(order, key)
			end
			table.insert(pieces[key], row[2])
		end
		index += 1
	end
	local texts = {}
	for key, list in pieces do
		texts[key] = table.concat(list)
	end
	return order, texts
end

return MeshPack
