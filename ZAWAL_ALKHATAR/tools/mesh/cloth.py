"""خياطة الملابس على الجسم: تنعيم، انسدال، ثنيات، قص، حواف سميكة، ثم تقسيم على أطراف R15 بمفاصل كروية."""

import numpy as np
from scipy.sparse import coo_matrix

import meshlib as ml
from figure import unit


class Cloth:
    """شبكة مع أوزان مناطق الجسم لكل رأس (الجذع، الرأس، الذراعان، الساقان)."""

    def __init__(self, v, f, w):
        self.v, self.f, self.w = np.asarray(v, float), np.asarray(f, int), np.asarray(w, float)

    def copy(self):
        return Cloth(self.v.copy(), self.f.copy(), self.w.copy())

    def compact(self):
        used, inverse = np.unique(self.f, return_inverse=True)
        return Cloth(self.v[used], inverse.reshape(-1, 3), self.w[used])

    def normals(self):
        n = np.zeros_like(self.v)
        t = self.v[self.f]
        raw = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
        np.add.at(n, self.f.reshape(-1), np.repeat(raw, 3, 0))
        return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)

    def average(self):
        """مصفوفة متوسط الجيران."""
        n = len(self.v)
        e = np.concatenate([self.f[:, [0, 1]], self.f[:, [1, 2]], self.f[:, [2, 0]]])
        e = np.unique(np.sort(e, 1), axis=0)
        a, b = np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]]
        m = coo_matrix((np.ones(len(a)), (a, b)), (n, n)).tocsr()
        degree = np.maximum(np.asarray(m.sum(1)).reshape(-1), 1)
        return m.multiply(1 / degree[:, None]).tocsr()

    def smooth(self, times, amount=0.6, where=None):
        m = self.average()
        k = amount * (np.ones(len(self.v)) if where is None else where)[:, None]
        for _ in range(times):
            self.v = self.v + k * (m @ self.v - self.v)
        return self

    def soften(self, values, times=6):
        m = self.average()
        for _ in range(times):
            values = 0.4 * values + 0.6 * (m @ values)
        return values

    def loose(self, ease, times=12):
        """قماش فوق الجلد: يمسح التفاصيل ثم يبعد عن الجسم مقدار الراحة."""
        skin, skin_n = self.v.copy(), self.normals()
        self.smooth(times)
        ease = np.broadcast_to(np.asarray(ease, float), (len(self.v),))
        for _ in range(3):
            gap = np.einsum("nc,nc->n", self.v - skin, skin_n)
            push = self.soften(np.maximum(ease - gap, 0), 3)
            self.v = self.v + push[:, None] * skin_n
        return self.smooth(2, 0.5)

    def subdivide(self):
        e = np.concatenate([self.f[:, [0, 1]], self.f[:, [1, 2]], self.f[:, [2, 0]]])
        edge, inverse = np.unique(np.sort(e, 1), axis=0, return_inverse=True)
        n, k = len(self.v), len(self.f)
        middle = n + inverse.reshape(-1)
        a, b, c = middle[:k], middle[k : 2 * k], middle[2 * k :]
        f = self.f
        faces = np.concatenate(
            [np.c_[f[:, 0], a, c], np.c_[a, f[:, 1], b], np.c_[c, b, f[:, 2]], np.c_[a, b, c]]
        )
        self.v = np.concatenate([self.v, self.v[edge].mean(1)])
        self.w = np.concatenate([self.w, self.w[edge].mean(1)])
        self.f = faces
        return self

    def clip(self, field, both=False):
        """يقص القماش على خط الصفر ويبقي الجهة الموجبة (أو الجهتين مع نقاط على الخط)."""
        field = np.where(np.abs(field) < 1e-7, 0.0, field)
        # نقطة على الخط تمامًا تتبع أي جهة
        sign = np.sign(field)[self.f]
        crossing = (sign.max(1) > 0) & (sign.min(1) < 0)
        whole = ~crossing if both else (~crossing & (sign.max(1) > 0))
        faces = [self.f[whole]]
        cut = self.f[crossing]
        if len(cut):
            e = np.concatenate([cut[:, [0, 1]], cut[:, [1, 2]], cut[:, [2, 0]]])
            e = np.sort(e, 1)
            e = np.unique(e[np.sign(field[e[:, 0]]) * np.sign(field[e[:, 1]]) < 0], axis=0)
            t = (field[e[:, 0]] / (field[e[:, 0]] - field[e[:, 1]]))[:, None]
            index = {(int(i), int(j)): len(self.v) + k for k, (i, j) in enumerate(e)}
            at = lambda i, j: index.get((min(i, j), max(i, j)))  # noqa: E731
            v = np.concatenate([self.v, self.v[e[:, 0]] + t * (self.v[e[:, 1]] - self.v[e[:, 0]])])
            w = np.concatenate([self.w, self.w[e[:, 0]] + t * (self.w[e[:, 1]] - self.w[e[:, 0]])])
            new = []
            for face in cut.tolist():
                loops = {1: [], -1: []}
                for k in range(3):
                    i, j = face[k], face[(k + 1) % 3]
                    si = np.sign(field[i])
                    for side in (1, -1):
                        if si == side or si == 0:
                            loops[side].append(i)
                    middle = at(i, j)
                    if middle is not None:
                        loops[1].append(middle)
                        loops[-1].append(middle)
                for side in (1, -1) if both else (1,):
                    loop = loops[side]
                    new += [[loop[0], loop[k], loop[k + 1]] for k in range(1, len(loop) - 1)]
            faces.append(np.array(new, int).reshape(-1, 3))
        else:
            v, w = self.v, self.w
        return Cloth(v, np.concatenate(faces), w).compact()

    def border(self):
        """أضلاع الحواف المفتوحة باتجاه المثلثات."""
        e = np.concatenate([self.f[:, [0, 1]], self.f[:, [1, 2]], self.f[:, [2, 0]]])
        key = np.sort(e, 1)
        _, inverse, count = np.unique(key, axis=0, return_inverse=True, return_counts=True)
        return e[count[inverse.reshape(-1)] == 1]

    def hem(self, thick=0.025, fold=0.07, where=None):
        """يقلب الحافة للداخل فتبان سماكة القماش."""
        edges = self.border()
        if where is not None:
            edges = edges[where(self.v[edges].mean(1))]
        if not len(edges):
            return self
        n, m = self.normals(), self.average()
        ring = np.unique(edges)
        back = np.full(len(self.v), -1)
        inner = unit((m @ self.v - self.v)[ring] + 1e-9)
        inner -= np.einsum("nc,nc->n", inner, n[ring])[:, None] * n[ring]
        first = self.v[ring] - n[ring] * thick
        second = first + unit(inner + 1e-9) * fold - n[ring] * thick * 0.4
        size, k = len(self.v), len(ring)
        back[ring] = np.arange(k)
        a, b = edges[:, 0], edges[:, 1]
        a1, b1 = size + back[a], size + back[b]
        a2, b2 = a1 + k, b1 + k
        faces = np.concatenate([np.c_[b, a, a1], np.c_[b, a1, b1], np.c_[b1, a1, a2], np.c_[b1, a2, b2]])
        self.v = np.concatenate([self.v, first, second])
        self.w = np.concatenate([self.w, self.w[ring], self.w[ring]])
        self.f = np.concatenate([self.f, faces])
        return self

    def patch(self, field, height=0.02, bevel=0.03):
        """قطعة مخيطة فوق القماش (جيب، شارة، حزام): جزء من السطح مرفوع بحواف مائلة."""
        keep = field > -0.12
        faces = self.f[keep[self.f].any(1)]
        used, inverse = np.unique(faces, return_inverse=True)
        part = Cloth(self.v[used], inverse.reshape(-1, 3), self.w[used])
        normal, field = self.normals()[used], field[used]
        # نرفع قبل القص عشان تبقى الحافة نظيفة
        merged = Cloth(part.v, part.f, np.c_[part.w, normal, field])
        cut = merged.clip(field)
        n, inside = unit(cut.w[:, -4:-1]), cut.w[:, -1]
        cut.w = cut.w[:, :-4]
        lift = height * np.clip(inside / bevel, 0, 1) ** 0.6
        flat = cut.v.copy()
        cut.v = cut.v + n * (lift + 0.003)[:, None]
        edges = cut.border()
        ring = np.unique(edges)
        back = np.full(len(cut.v), -1)
        back[ring] = np.arange(len(ring))
        size = len(cut.v)
        cut.v = np.concatenate([cut.v, flat[ring] - n[ring] * 0.02])
        cut.w = np.concatenate([cut.w, cut.w[ring]])
        a, b = edges[:, 0], edges[:, 1]
        cut.f = np.concatenate([cut.f, np.c_[b, a, size + back[a]], np.c_[b, size + back[a], size + back[b]]])
        return cut

    @staticmethod
    def join(items):
        items = [i for i in items if i is not None and len(i.f)]
        v, f = ml.join([(i.v, i.f) for i in items])
        return Cloth(v, f, np.concatenate([i.w for i in items]))


def solid(v, f, w):
    """قطعة صلبة بوزن منطقة واحد."""
    return Cloth(v, f, np.repeat(np.asarray(w, float)[None], len(v), 0))


def waves(p, seed, wavelength, stretch=(1, 1, 1), count=5):
    """ضجيج ناعم من موجات عشوائية. stretch يطيل الثنية على محور."""
    rng = np.random.default_rng(seed)
    out = np.zeros(len(p))
    for _ in range(count):
        k = unit(rng.normal(size=3)) / np.asarray(stretch, float)
        out += np.sin(p @ k * (2 * np.pi / (wavelength * rng.uniform(0.7, 1.4))) + rng.uniform(0, 2 * np.pi))
    return out / np.sqrt(count)


def tube(rings, w, closed=True, flip=False):
    """يربط حلقات نقاط (m × n × 3) بسطح واحد."""
    rings = np.asarray(rings, float)
    m, n = rings.shape[:2]
    i, j = np.meshgrid(np.arange(m - 1), np.arange(n if closed else n - 1), indexing="ij")
    a = i * n + j
    b = i * n + (j + 1) % n
    c, d = a + n, b + n
    f = np.concatenate([np.stack([a, c, d], -1).reshape(-1, 3), np.stack([a, d, b], -1).reshape(-1, 3)])
    return solid(rings.reshape(-1, 3), f[:, ::-1] if flip else f, w)


# ───────────────────────── التقسيم على الأطراف ─────────────────────────


class Cuts:
    """مستويات المفاصل. كل طرف ينتهي بنصف كرة حول المفصل، فالانثناء يبقى أملس بأي زاوية."""

    def __init__(self, rig):
        J = rig.points
        bone = lambda a, b: unit(J[b] - J[a])  # noqa: E731
        neck = unit([0, 1, -0.2])
        self.at = {
            "Neck": (J["Neck"], neck),
            "Waist": (J["Waist"], np.array([0, -1.0, 0])),
            "Shoulder": (J["Shoulder"] + [-0.06, 0.02, 0], unit([1, -0.12, 0])),
            "Elbow": (J["Elbow"], unit(bone("Shoulder", "Elbow") + bone("Elbow", "Wrist"))),
            "Wrist": (J["Wrist"], unit(bone("Elbow", "Wrist") + bone("Wrist", "HandEnd"))),
            "Hip": (J["Hip"], unit([0.55, -0.83, 0])),
            "Knee": (J["Knee"], unit(bone("Hip", "Knee") + bone("Knee", "Ankle"))),
            "Ankle": (J["Ankle"] + [0, 0.02, 0], np.array([0, -1.0, 0])),
            "HipLine": (np.array([0, J["Hip"][1], J["Hip"][2]]), np.array([0, -1.0, 0])),
            "KneeLine": (np.array([0, J["Knee"][1], J["Knee"][2]]), np.array([0, -1.0, 0])),
        }

    # الطرف: (منطقته، القطوعات بإشارتها). ‎+1 يعني الطرف بعد المفصل
    LIMBS = {
        "Head": ("Head", [("Neck", 1)]),
        "UpperTorso": ("Trunk", [("Neck", -1), ("Waist", -1), ("Shoulder", -1)]),
        "LowerTorso": ("Trunk", [("Waist", 1), ("Hip", -1)]),
        "RightUpperArm": ("Arm", [("Shoulder", 1), ("Elbow", -1)]),
        "RightLowerArm": ("Arm", [("Elbow", 1), ("Wrist", -1)]),
        "RightHand": ("Arm", [("Wrist", 1)]),
        "RightUpperLeg": ("Leg", [("Hip", 1), ("Knee", -1)]),
        "RightLowerLeg": ("Leg", [("Knee", 1), ("Ankle", -1)]),
        "RightFoot": ("Leg", [("Ankle", 1)]),
    }
    ROBE = {
        "LowerTorso": ("Trunk", [("Waist", 1), ("HipLine", -1)]),
        "UpperLeg": ("Trunk", [("HipLine", 1), ("KneeLine", -1)]),
        "LowerLeg": ("Trunk", [("KneeLine", 1)]),
    }
    # آخر قطعة قماش في الطرف (كم، طرف بنطال، أسفل قميص): مفتوحة وما تلتف على المفصل اللي بعدها
    END = {
        "LowerTorso": ("Trunk", [("Waist", 1)]),
        "RightLowerArm": ("Arm", [("Elbow", 1)]),
        "RightLowerLeg": ("Leg", [("Knee", 1)]),
    }
    DEPTH = {"Shoulder": 0.75, "Neck": 0.6, "Waist": 0.5}

    def beyond(self, name, sign, v, w, region):
        """كم تبعد النقاط عن المفصل خارج الطرف، ومعها مركز المفصل واتجاهه."""
        J, d = self.at[name]
        d = d * -sign
        p = v.copy()
        if region == "Trunk" and name in ("Shoulder", "Hip"):
            p[:, 0] = np.abs(p[:, 0])
        t = (p - J) @ d
        if name == "Shoulder" and region == "Trunk":
            t = np.where(np.where(v[:, 0] > 0, w[:, 3], w[:, 2]) > 0.04, t, np.minimum(t, -0.01))
        return J, d, p, t

    def split(self, cloth, limb, robe=False, crease=50):
        """جزء القماش التابع لطرف واحد مع نواظم زواياه، أو None إذا ما فيه شي ظاهر."""
        region, cuts = (self.END if robe == "end" else self.ROBE if robe else self.LIMBS)[limb]
        if region == "Leg":  # نصف البنطال من خط المنتصف بالضبط
            cloth = cloth.clip(cloth.v[:, 0], both=True)
        for name, sign in cuts:
            cloth = cloth.clip(self.beyond(name, sign, cloth.v, cloth.w, region)[3], both=True)
        v, f, w = cloth.v, cloth.f, cloth.w
        normal = ml.corner_normals(v, f, crease)
        keep = np.ones(len(f), bool)
        if region == "Arm":
            keep = (w[f, 3] > 0.04).all(1)
        elif region == "Leg":
            keep = (v[f][:, :, 0] > -1e-6).all(1) & (w[f, 3] < 0.5).all(1)
        elif region == "Head":
            keep = (w[f, 1] > 0.02).all(1)
        if not keep.any():
            return None
        used = np.zeros(len(v), bool)
        used[np.unique(f[keep])] = True
        out = v.copy()
        worst = np.full(len(v), -1e9)
        for name, sign in cuts:
            J, d, p, t = self.beyond(name, sign, v, w, region)
            flat = p - J - t[:, None] * d
            near = (np.abs(t) < 0.08) & used
            if name == "Shoulder":
                near &= np.maximum(w[:, 2], w[:, 3]) > 0.04
            if not near.any():
                worst = np.maximum(worst, np.where(t > 0, 9, -1))
                continue
            radius = np.median(np.linalg.norm(flat[near], axis=1))
            angle = np.clip(t / radius, 0, 1) * np.pi / 2
            shrink = np.cos(angle) if name not in ("Waist", "Neck") else 1 - 0.12 * np.sin(angle)
            # الطرف يدخل تحت جاره بمسافة بسيطة من أول الخط، فما تتداخل السطوح
            tuck = 0.035 * np.clip(t / 0.05, 0, 1) / np.maximum(np.linalg.norm(flat, axis=1), 0.05)
            shrink = np.maximum(shrink - tuck, 0)
            depth = self.DEPTH.get(name, 1.0)
            q = J + flat * shrink[:, None] + d * (radius * depth * np.sin(angle))[:, None]
            if region == "Trunk" and name in ("Shoulder", "Hip"):
                q[:, 0] *= np.where(v[:, 0] > 0, 1, -1)
            moved = t > 1e-6
            out[moved] = q[moved]
            far = (t > 0) & (np.linalg.norm(flat, axis=1) > radius * 1.8)
            worst = np.maximum(worst, np.where(far, 9, t / radius))
        keep &= (worst[f] < 1).any(1) & (worst[f] < 3).all(1)
        f, normal = f[keep], normal[keep]
        if not len(f) or not (worst[f] <= 1e-5).all(1).any():
            return None
        area = np.linalg.norm(np.cross(out[f[:, 1]] - out[f[:, 0]], out[f[:, 2]] - out[f[:, 0]]), axis=1)
        f, normal = f[area > 1e-7], normal[area > 1e-7]
        # داخل المفصل نحسب الناظم من الشكل الجديد، وخارجه يبقى ناظم القماش الكامل فما يبان خط
        fresh = ml.corner_normals(out, f, 80)
        inside = worst[f] > 1e-5
        normal = np.where(inside[..., None], fresh, normal)
        used, inverse = np.unique(f, return_inverse=True)
        piece = Cloth(out[used], inverse.reshape(-1, 3), w[used])
        piece.n = normal
        return piece
