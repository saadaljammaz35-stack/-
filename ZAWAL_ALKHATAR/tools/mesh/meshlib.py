"""أدوات مشتركة لتجهيز النماذج: تبسيط، نواعم الأسطح، وضغط إلى ملفات Luau.

الوحدات بعد التجهيز بالـ stud، والمحاور محاور Roblox: ‎+X يمين، ‎+Y فوق، الأمام ‎-Z.
"""

import base64
import ctypes
import os
import struct

import meshoptimizer
import numpy as np
from meshoptimizer.simplifier import lib as _native

# الحزمة ما تعرّف أنواع معاملات هذه الدالة، فنعرّفها
_u, _f, _n = ctypes.POINTER(ctypes.c_uint), ctypes.POINTER(ctypes.c_float), ctypes.c_size_t
_native.meshopt_simplifyWithAttributes.restype = _n
_native.meshopt_simplifyWithAttributes.argtypes = [
    _u, _u, _n, _f, _n, _n, _f, _n, _f, _n, ctypes.POINTER(ctypes.c_ubyte), _n, ctypes.c_float, ctypes.c_uint, _f,
]  # fmt: skip

LIMIT = 170_000  # حد طول النص داخل كل ModuleScript


def weld(v, f, digits=3):
    """يدمج الرؤوس المتطابقة ويحذف المثلثات الفاسدة."""
    if not len(f):
        return np.zeros((0, 3)), np.zeros((0, 3), int)
    key = np.round(v, digits)
    _, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    f = inverse.reshape(-1)[f]
    v = v[first]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    _, keep = np.unique(np.sort(f, 1), axis=0, return_index=True)
    f = f[np.sort(keep)]
    return compact(v, f)


def compact(v, f):
    used, inverse = np.unique(f, return_inverse=True)
    return v[used], inverse.reshape(-1, 3)


def join(pieces):
    vs, fs, n = [], [], 0
    for v, f in pieces:
        vs.append(v)
        fs.append(f + n)
        n += len(v)
    if not vs:
        return np.zeros((0, 3)), np.zeros((0, 3), int)
    return np.concatenate(vs), np.concatenate(fs)


def face_normals(v, f):
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def components(v, f):
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    n = len(v)
    a = np.concatenate([f[:, 0], f[:, 1]])
    b = np.concatenate([f[:, 1], f[:, 2]])
    _, label = connected_components(coo_matrix((np.ones(len(a)), (a, b)), (n, n)), directed=False)
    face = label[f[:, 0]]
    order = np.argsort(face, kind="stable")
    return np.split(order, np.flatnonzero(np.diff(face[order])) + 1)


def corner_normals(v, f, crease=38):
    """ناظم لكل زاوية مثلث: ناعم داخل السطح وحاد عند الحواف."""
    raw = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    fn = raw / np.maximum(np.linalg.norm(raw, axis=1, keepdims=True), 1e-12)
    corners = f.reshape(-1)
    owner = np.repeat(np.arange(len(f)), 3)
    order = np.argsort(corners, kind="stable")
    c, o = corners[order], owner[order]
    start = np.flatnonzero(np.r_[True, np.diff(c) > 0])
    count = np.diff(np.r_[start, len(c)])
    out = np.zeros((len(corners), 3))
    limit = np.cos(np.radians(crease))
    for size in np.unique(count):
        rows = start[count == size]
        idx = o[rows[:, None] + np.arange(size)]  # (g, size)
        n = fn[idx]
        dot = np.einsum("gik,gjk->gij", n, n) >= limit
        total = np.einsum("gij,gjk->gik", dot.astype(float), raw[idx])
        out[order[rows[:, None] + np.arange(size)].reshape(-1)] = total.reshape(-1, 3)
    out /= np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)
    bad = np.linalg.norm(out, axis=1) < 0.5
    out[bad] = fn[owner[bad]]
    return out.reshape(-1, 3, 3)


def simplify(v, f, n, target, worst, bend=0.12, lock=False):
    """تبسيط يحسب حساب الناظم، فيبقى لمعان السطح على الأصل. يرجع مواضع ومثلثات ونواظم الزوايا.

    worst أكبر انحراف مسموح بوحدة النموذج: إذا ما كفى للوصول للميزانية نزيد المثلثات ولا نخرب الشكل.
    bend كم يساوي انحراف الناظم الكامل من مسافة.
    """
    points = v.astype(np.float32)
    flat = face_normals(v, f)
    smooth = np.zeros_like(v)
    np.add.at(smooth, f.reshape(-1), n.reshape(-1, 3))
    smooth /= np.maximum(np.linalg.norm(smooth, axis=1, keepdims=True), 1e-9)
    normals = smooth.astype(np.float32)
    source = f.reshape(-1).astype(np.uint32)
    extent = float(np.ptp(points, axis=0).max())

    def attempt(error):
        out = np.zeros_like(source)
        count = meshoptimizer.simplify_with_attributes(
            out,
            source,
            points,
            normals,
            np.full(3, bend / extent, np.float32),
            target_index_count=0,
            target_error=error / extent,
            options=meshoptimizer.SIMPLIFY_LOCK_BORDER if lock else meshoptimizer.SIMPLIFY_PRUNE,
        )
        return out[:count]

    low, high = 0.0, worst
    best = attempt(worst)
    if len(best) < target * 3:
        for _ in range(9):
            middle = (low + high) / 2
            result = attempt(middle)
            if len(result) <= target * 3:
                best, high = result, middle
            else:
                low = middle
    kept = best.astype(int).reshape(-1, 3)
    kept = kept[np.linalg.norm(np.cross(v[kept[:, 1]] - v[kept[:, 0]], v[kept[:, 2]] - v[kept[:, 0]]), axis=1) > 1e-9]
    # النقاط الباقية من نقاط الأصل، فناخذ ناظم كل زاوية من مثلثات الأصل حولها اللي تواجه نفس الجهة
    order = np.argsort(f.reshape(-1), kind="stable")
    start = np.searchsorted(f.reshape(-1)[order], np.arange(len(v) + 1))
    corner = kept.reshape(-1)
    facing = np.repeat(face_normals(v, kept), 3, 0)
    chosen = np.zeros((len(corner), 3))
    count = start[corner + 1] - start[corner]
    for k in range(int(count.max())):
        live = k < count
        origin = order[start[corner[live]] + k]
        agree = np.einsum("nc,nc->n", flat[origin // 3], facing[live])
        chosen[live] += (np.maximum(agree, 0) ** 12)[:, None] * n.reshape(-1, 3)[origin]
    length = np.linalg.norm(chosen, axis=1, keepdims=True)
    chosen = np.where(length > 0.02, chosen / np.maximum(length, 1e-9), facing)
    sv, sf = compact(v, kept)
    return sv, sf, chosen.reshape(-1, 3, 3)


def without_crumbs(v, f, size):
    """يحذف القطع المنفصلة الأصغر من حجم معين (للنسخة البعيدة)."""
    v, f = weld(v, f)
    keep = [g for g in components(v, f) if np.linalg.norm(np.ptp(v[f[g]].reshape(-1, 3), axis=0)) > size]
    return compact(v, f[np.concatenate(keep)]) if keep else (v, f)


class Shape:
    """شبكة جاهزة: مواضع وناظم لكل زاوية، ومعها لون أو إحداثي صورة عند الحاجة."""

    def __init__(self, v, f, n=None, color=None, uv=None, crease=38):
        self.v, self.f = np.asarray(v, float), np.asarray(f, int)
        self.n = corner_normals(self.v, self.f, crease) if n is None else n
        self.color, self.uv = color, uv  # لكل رأس

    @staticmethod
    def reduced(v, f, target, crease=38, worst=0.05, bend=0.12, n=None):
        if n is None:
            v, f = weld(v, f)
            n = corner_normals(v, f, crease)
        if len(f) <= target:
            return Shape(v, f, n)
        return Shape(*simplify(v, f, n, target, worst, bend))

    def transformed(self, matrix, offset=(0, 0, 0)):
        m = np.asarray(matrix, float)
        inv = np.linalg.inv(m).T
        n = self.n @ inv.T
        n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-12)
        f = self.f if np.linalg.det(m) > 0 else self.f[:, ::-1]
        n = n if np.linalg.det(m) > 0 else n[:, ::-1]
        return Shape(self.v @ m.T + np.asarray(offset), f, n, self.color, self.uv)

    @staticmethod
    def merge(shapes):
        shapes = [s for s in shapes if len(s.f)]
        v, f = join([(s.v, s.f) for s in shapes])
        n = np.concatenate([s.n for s in shapes])
        color = np.concatenate([s.color for s in shapes]) if all(s.color is not None for s in shapes) else None
        uv = np.concatenate([s.uv for s in shapes]) if all(s.uv is not None for s in shapes) else None
        return Shape(v, f, n, color, uv)

    @property
    def bounds(self):
        return self.v.min(0), self.v.max(0)

    def pack(self):
        """رأس الملف 40 بايت، ثم المواضع u16×3، ثم النواظم i8×3، ثم الألوان/الصور، ثم المثلثات."""
        lo, hi = self.bounds
        center, size = (lo + hi) / 2, np.maximum(hi - lo, 1e-4)
        q = np.round((self.v - lo) / size * 65535).astype(np.uint16)
        normal = np.clip(np.round(self.n.reshape(-1, 3) * 127), -127, 127).astype(np.int8)
        corner = self.f.reshape(-1)
        columns = [q[corner].astype(np.int32), normal.astype(np.int32)]
        if self.color is not None:
            columns.append(np.round(np.clip(self.color[corner], 0, 1) * 255).astype(np.int32))
        if self.uv is not None:
            columns.append(np.round(np.clip(self.uv[corner], 0, 1) * 65535).astype(np.int32))
        row = np.concatenate(columns, 1)
        unique, inverse = np.unique(row, axis=0, return_inverse=True)
        faces = inverse.reshape(-1, 3)
        # الوجه الظاهر عكس عقارب الساعة، وناظم الزوايا هو المرجع
        wrong = np.einsum("nc,nc->n", face_normals(self.v, self.f), self.n.sum(1)) < 0
        faces[wrong] = faces[wrong][:, ::-1]
        faces = faces[(faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])]
        assert len(unique) < 60_000 and len(faces) < 20_000, (len(unique), len(faces))
        flags = (1 if self.color is not None else 0) + (2 if self.uv is not None else 0)
        head = struct.pack("<IIII6f", 1, flags, len(unique), len(faces), *center, *size)
        body = unique[:, :3].astype("<u2").tobytes() + unique[:, 3:6].astype("i1").tobytes()
        at = 6
        if flags & 1:
            body += unique[:, at : at + 3].astype("u1").tobytes()
            at += 3
        if flags & 2:
            body += unique[:, at : at + 2].astype("<u2").tobytes()
        body += faces.astype("<u2").tobytes()
        return head + body


def write(folder, name, shapes, note):
    """يكتب مجموعة أشكال في ملفات Luau مرقمة: كل ملف قائمة {اسم الشكل، جزء النص}."""
    os.makedirs(folder, exist_ok=True)
    for old in os.listdir(folder):
        if old.rsplit("_", 1)[0] == name and old.endswith(".luau"):
            os.remove(os.path.join(folder, old))
    files, current, used = [], [], 0
    total = 0
    for key, shape in shapes.items():
        text = base64.b64encode(shape.pack()).decode()
        total += len(text)
        while text:
            room = LIMIT - used
            if room < 2000:
                files.append(current)
                current, used, room = [], 0, LIMIT
            room -= room % 4
            piece, text = text[:room], text[room:]
            current.append((key, piece))
            used += len(piece)
    files.append(current)
    for index, rows in enumerate(files, 1):
        with open(os.path.join(folder, f"{name}_{index}.luau"), "w") as out:
            out.write(f"-- {note}\n-- مولّد آليًا بأدوات tools/mesh، لا يعدّل باليد.\nreturn {{\n")
            for key, piece in rows:
                out.write(f'\t{{ "{key}", "{piece}" }},\n')
            out.write("}\n")
    return len(files), total


def glb(path, shapes, colors):
    """معاينة فقط."""
    import trimesh

    scene = trimesh.Scene()
    for key, s in shapes.items():
        v = s.v[s.f].reshape(-1, 3)
        color, metal, rough, alpha = colors(key)
        material = trimesh.visual.material.PBRMaterial(
            baseColorFactor=[*color, alpha],
            metallicFactor=metal,
            roughnessFactor=rough,
            alphaMode="BLEND" if alpha < 1 else "OPAQUE",
            name=key,
        )
        mesh = trimesh.Trimesh(
            v, np.arange(len(v)).reshape(-1, 3), vertex_normals=s.n.reshape(-1, 3), process=False
        )
        if s.color is not None:
            mesh.visual = trimesh.visual.ColorVisuals(
                mesh, vertex_colors=np.c_[s.color[s.f].reshape(-1, 3) * 255, np.full(len(v), 255)].astype(np.uint8)
            )
        else:
            mesh.visual = trimesh.visual.TextureVisuals(uv=np.zeros((len(v), 2)), material=material)
        scene.add_geometry(mesh, node_name=key, geom_name=key)
    scene.export(path)
