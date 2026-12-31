"""الأزياء: كل زي قاموس من "الطرف.اللون" إلى قطع قماش. القياسات بالـ stud."""

import numpy as np
from scipy.spatial import cKDTree

import meshlib as ml
from cloth import Cloth, solid, tube, waves
from figure import unit

TRUNK, HEAD, ARM_L, ARM_R, LEG_L, LEG_R = range(6)
ONLY = np.eye(6)


def bump(x, center, width):
    return np.exp(-(((x - center) / width) ** 2))


def smoothstep(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


class Tailor:
    def __init__(self, base, posed, rig, cuts):
        self.base, self.p, self.rig, self.cuts = base, posed, rig, cuts
        self.w = base.region_weights
        self.J = rig.points
        faces = base.faces("body")
        self.body = Cloth(posed, faces, self.w)
        self.parts = {}

    # ───── جمع القطع ─────
    def add(self, slot, cloth, budget, limbs=None, robe=False, crease=50, worst=0.014, ends=()):
        """يقسم القماش ويحفظ كل جزء باسم الطرف واللون. ends الأطراف اللي ينتهي عندها القماش."""
        names = limbs or (list(self.cuts.ROBE) if robe else [n for n in self.cuts.LIMBS if n != "Head"])
        for limb in names:
            piece = self.cuts.split(cloth, limb, "end" if limb in ends else robe, crease)
            if piece is not None:
                want = budget.get(limb, 0) if isinstance(budget, dict) else budget
                shape = ml.Shape.reduced(piece.v, piece.f, want or 300, crease, worst=worst, bend=0.06, n=piece.n)
                self.parts.setdefault(f"{limb}.{slot}", []).append(shape)

    def fixed(self, limb, slot, cloth, budget=300, crease=50):
        """قطعة تتبع طرفًا واحدًا كاملة بدون تقسيم."""
        shape = ml.Shape.reduced(cloth.v, cloth.f, budget, crease, worst=0.008, bend=0.05)
        self.parts.setdefault(f"{limb}.{slot}", []).append(shape)

    def done(self):
        return {k: ml.Shape.merge(v) for k, v in self.parts.items()}

    # ───── مقاسات ─────
    def along(self, v, a, b):
        """موضع النقاط على طول عظمة: 0 عند بدايتها و1 عند نهايتها، لليمين واليسار."""
        q = v * [1, 1, 1]
        q = np.c_[np.abs(q[:, 0]), q[:, 1:]]
        d = self.J[b] - self.J[a]
        return (q - self.J[a]) @ d / (d @ d)

    def arm(self, w):
        return w[:, ARM_L] + w[:, ARM_R]

    def leg(self, w):
        return w[:, LEG_L] + w[:, LEG_R]

    # ───── قطع أساسية ─────
    def top(self, ease=0.045, sleeve=1.0, sleeve_ease=0.05, bottom=2.95, neck=0.1, folds=1.0, smooth=14, seed=1, hip=0.0):
        """قميص بأكمام. sleeve موضع نهاية الكم: 0.5 الكوع تقريبًا و1 الرسغ. neck ارتفاع فتحة الرقبة."""
        b = self.body
        arm = self.arm(b.w)
        elbow, wrist = self.along(b.v, "Shoulder", "Elbow"), self.along(b.v, "Elbow", "Wrist")
        down = np.where(elbow < 1, elbow * 0.5, 0.5 + 0.5 * wrist)  # على طول الذراع
        inside = (
            (b.w[:, HEAD] < 0.98) & ((self.leg(b.w) < 0.75) | (b.v[:, 1] > bottom - 0.15)) & ((arm < 0.5) | (down < sleeve + 0.2)) & (b.v[:, 1] > bottom - 0.4)
        )
        faces = b.f[inside[b.f].all(1)]
        c = Cloth(b.v, faces, np.c_[b.w, down]).compact()
        arm = self.arm(c.w)
        trunk = ease + 0.03 * bump(c.v[:, 1], 3.6, 0.5) + hip * smoothstep(c.v[:, 1], 3.75, 3.3)
        c.loose(c.soften(np.where(arm > 0.5, sleeve_ease, trunk), 8), smooth)
        c = c.clip(self.neckline(c.v, neck))
        c = c.clip(np.where(self.arm(c.w) > 0.5, (sleeve - c.w[:, 6]) * 1.6, 1))
        c = c.clip(np.where(self.arm(c.w) > 0.3, 1, c.v[:, 1] - bottom))
        self.wrinkle(c, folds, seed)
        c.w = c.w[:, :6]
        return c

    def neckline(self, v, height):
        J, d = self.J["Neck"], unit([0, 1, -0.42])
        return np.where(np.abs(v[:, 0]) < 0.45, height - (v - J) @ d, 1)

    def wrinkle(self, c, amount, seed):
        """ثنيات طبيعية: حلقات عند الكوع، وثنيات مائلة من الإبط والخصر."""
        n, arm = c.normals(), self.arm(c.w)
        side = np.where(arm > 0.5, 1.0, 0.0)
        t = self.along(c.v, "Shoulder", "Elbow")
        s = self.along(c.v, "Elbow", "Wrist")
        rings = waves(c.v, seed, 0.17, (1.6, 1, 1.6), 5)
        elbow = 0.02 * bump(t, 1.0, 0.32) + 0.014 * bump(s, 0.85, 0.22) + 0.009
        drape = waves(c.v, seed + 1, 0.33, (0.8, 2.2, 0.8), 6)
        y = c.v[:, 1]
        trunk = 0.012 * smoothstep(y, 4.7, 3.7) + 0.012 * bump(y, 3.3, 0.25) + 0.004
        move = np.where(side > 0.5, elbow * rings, trunk * drape)
        c.v = c.v + n * (c.soften(move, 1) * amount)[:, None]

    def trousers(self, ease=0.05, end=0.3, top=3.62, folds=1.0, smooth=10, seed=5, taper=0.0, tuck=False):
        b = self.body
        keep = (b.v[:, 1] < top + 0.3) & (b.v[:, 1] > end - 0.22) & (self.arm(b.w) < 0.3)
        c = Cloth(b.v, b.f[keep[b.f].all(1)], b.w).compact()
        y = c.v[:, 1]
        room = ease * (1 + 0.5 * bump(y, 2.6, 0.6) + (0.9 - taper) * smoothstep(y, 1.6, 0.5))
        c.loose(room, smooth)
        # الساق تنسدل من الركبة ولا تضيق مع الكاحل
        for side in (-1, 1):
            mine = (c.v[:, 0] * side > 0.01) & (c.v[:, 1] < 1.9)
            q = c.v[mine]
            axis = np.array([side * 0.41, 0, 0.03])
            rel = (q - axis) * [1, 0, 1]
            r = np.linalg.norm(rel, axis=1)
            want = 0.245 + ease * 0.8 - taper * 0.1 * smoothstep(q[:, 1], 1.2, 0.4)
            grow = np.maximum(want / np.maximum(r, 1e-6), 1)
            blend = smoothstep(q[:, 1], 1.7, 1.1)
            c.v[mine] = q + rel * ((grow - 1) * blend)[:, None]
        c = c.clip(c.v[:, 1] - end)
        c = c.clip(top - c.v[:, 1])
        n, y = c.normals(), c.v[:, 1]
        rings = waves(c.v, seed, 0.2, (1.7, 1, 1.7), 5)
        long = waves(c.v, seed + 1, 0.34, (0.8, 3, 0.8), 5)
        move = rings * (0.018 * bump(y, 1.75, 0.3) + 0.026 * bump(y, end + 0.22, 0.26) + 0.014 * bump(y, 3.0, 0.2)) + long * 0.007
        c.v = c.v + n * (c.soften(move, 1) * folds)[:, None]
        if tuck:  # طرف البنطال داخل الحذاء
            for side in (-1, 1):
                mine = c.v[:, 0] * side > 0
                axis = np.array([side * 0.415, 0, 0.03])
                pull = 1 - 0.42 * smoothstep(c.v[mine][:, 1], end + 0.17, end)
                c.v[mine] = axis + (c.v[mine] - axis) * np.c_[pull, np.ones(len(pull)), pull]
        return c

    def collar(self, height=0.17, gap=0.2, room=0.03, flare=0.0, drop=0.07):
        """ياقة واقفة حول الرقبة، مفتوحة من الأمام بمقدار gap."""
        J, d = self.J["Neck"] + [0, 0.0, 0.015], unit([0, 1, -0.3])
        x = np.array([1.0, 0, 0])
        z = np.cross(x, d)
        skin = self.p[np.unique(self.body.f)]
        skin = skin[(self.w[np.unique(self.body.f)][:, HEAD] > 0.15)]
        h = (skin - J) @ d
        ring = skin[(h > -0.02) & (h < height + 0.02)] - J
        a = np.arctan2(ring @ x, -(ring @ z) * -1)
        r = np.hypot(ring @ x, ring @ z)
        a, r = a[r < 0.25], r[r < 0.25]
        theta = np.linspace(-np.pi + gap, np.pi - gap, 41)
        radius = np.array([r[np.abs((a - t + np.pi) % (2 * np.pi) - np.pi) < 0.35].max(initial=0.18) for t in theta])
        radius = np.convolve(np.pad(radius, 3, mode="edge"), np.ones(7) / 7, "valid") + room
        rows = []
        profile = [(-drop, 0.03, 0), (0, 0.004, 0), (height * 0.6, flare * 0.6, 0), (height, flare, 0), (height + 0.012, flare - 0.012, 0),
                   (height, flare - 0.026, 0), (0, -0.026, 0)]  # fmt: skip
        for up, out, _ in profile:
            rr = (radius + out)[:, None]
            rows.append(J + d * up + rr * (np.sin(theta)[:, None] * x + np.cos(theta)[:, None] * z))
        c = tube(rows, ONLY[TRUNK], closed=False)
        t = c.v[c.f]
        normal = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])[: 40 * 2]
        away = t[: 40 * 2].mean(1) - J
        if np.einsum("nc,nc->", normal, away) < 0:
            c.f = c.f[:, ::-1]
        return c

    def cuff(self, sleeve_ease, at=0.93, width=0.13, extra=0.012):
        """طرف الكم."""
        out = []
        for side in (1, -1):
            a, b = self.J["Elbow"].copy(), self.J["Wrist"].copy()
            axis = unit(b - a)
            u = unit(np.cross(axis, [0, 0, 1]))
            z = np.cross(axis, u)
            center = a + (b - a) * at
            angle = np.linspace(0, 2 * np.pi, 20, endpoint=False)
            wrist = 0.12 + sleeve_ease * 0.5 + extra
            rows = []
            for h, r in ((-width / 2 + 0.02, -0.06), (-width / 2, -0.014), (-width / 2, 0.0), (width / 2, 0.004), (width / 2 + 0.01, -0.012), (width / 2 - 0.05, -0.035)):
                rows.append(center + axis * h + (wrist + r) * (np.cos(angle)[:, None] * u * 0.86 + np.sin(angle)[:, None] * z * 1.12))
            c = tube(rows, ONLY[ARM_R if side > 0 else ARM_L])
            c = outward(c, center)
            if side < 0:
                c.v = c.v * [-1, 1, 1]
                c.f = c.f[:, ::-1]
            out.append(c)
        return Cloth.join(out)

    # ───── الثوب والعباية ─────
    def drape(self, surface, ease, y_top, hem, flare, folds, seed):
        """أقصى امتداد للجسم حول المحور العمودي وهو ينسدل: لا يرجع للداخل إلا قليلًا."""
        bins = 96
        levels = np.arange(y_top, hem - 1e-6, -0.07)
        body = self.p[np.unique(self.body.f)]
        arms = self.arm(self.w[np.unique(self.body.f)]) > 0.2
        body = np.concatenate([body[~arms], surface])
        cz = 0.02
        angle = np.arctan2(body[:, 0], -(body[:, 2] - cz))
        radius = np.hypot(body[:, 0], body[:, 2] - cz)
        theta = np.linspace(-np.pi, np.pi, bins, endpoint=False)
        reach = np.zeros((len(levels), bins))
        for i, y in enumerate(levels):
            near = np.abs(body[:, 1] - y) < 0.09
            a, r = angle[near], radius[near]
            x, z = r * np.sin(a), r * np.cos(a)
            # امتداد المقطع في كل اتجاه (غلاف محدب)
            reach[i] = (x[:, None] * np.sin(theta) + z[:, None] * np.cos(theta)).max(0) + ease
        # القماش مشدود بين أبرز نقطتين: خط مستقيم من الصدر أو الورك إلى أبرز نقطة تحته
        order = np.arange(len(levels))
        for j in range(bins):
            r, hull = reach[:, j], []
            for i in order:
                while len(hull) > 1 and (r[hull[-1]] - r[hull[-2]]) * (i - hull[-2]) <= (r[i] - r[hull[-2]]) * (hull[-1] - hull[-2]):
                    hull.pop()
                hull.append(int(i))
            reach[:, j] = np.maximum.accumulate(np.interp(order, hull, r[hull]) * 0.7 + r.max() * 0.3)
        for _ in range(4):
            reach = 0.5 * reach + 0.25 * (np.roll(reach, 1, 1) + np.roll(reach, -1, 1))
        t = (y_top - levels) / (y_top - hem)
        reach += (flare * smoothstep(t, 0.35, 1.0))[:, None]
        rng = np.random.default_rng(seed)
        fold = np.zeros_like(reach)
        for k, size in ((4, 0.7), (7, 0.9), (11, 0.8), (17, 0.5)):
            phase, twist = rng.uniform(0, 2 * np.pi), rng.uniform(-0.8, 0.8)
            fold += size * np.sin(k * theta[None] + phase + twist * t[:, None])
        fold *= (0.55 + 0.45 * np.abs(np.sin(theta)))[None]
        reach = reach + folds * smoothstep(t, 0.3, 1.0)[:, None] * fold
        self.sheet = (levels, theta, reach, cz)
        return levels, theta, reach, cz

    def fall(self, c, hem, flare, folds, seed, start=4.42, under=None):
        """يخلي الصدر ينسدل من تحت مستوى start بدل ما يلتصق بالجسم."""
        flat = c.v[self.arm(c.w) < 0.25]
        if under is not None:
            flat = np.concatenate([flat, under])
        levels, theta, reach, cz = self.drape(flat, 0.012, start, hem, flare, folds, seed)
        r = np.hypot(c.v[:, 0], c.v[:, 2] - cz)
        blend = smoothstep(c.v[:, 1], start + 0.05, start - 0.45) * (self.arm(c.w) < 0.3)
        grow = 1 + blend * np.maximum(self.reach_at(c.v) / np.maximum(r, 1e-6) - 1, 0)
        c.v = np.c_[c.v[:, 0] * grow, c.v[:, 1], (c.v[:, 2] - cz) * grow + cz]
        return levels, theta, reach, cz

    def reach_at(self, v):
        levels, theta, reach, cz = self.sheet
        a = np.arctan2(v[:, 0], -(v[:, 2] - cz))
        j = (a + np.pi) / (2 * np.pi) * len(theta)
        i = np.clip((levels[0] - v[:, 1]) / 0.07, 0, len(levels) - 1.001)
        i0, j0 = i.astype(int), np.floor(j).astype(int)
        fi, fj = i - i0, j - j0
        g = lambda p, q: reach[np.clip(p, 0, len(levels) - 1), q % len(theta)]  # noqa: E731
        return (1 - fi) * ((1 - fj) * g(i0, j0) + fj * g(i0, j0 + 1)) + fi * ((1 - fj) * g(i0 + 1, j0) + fj * g(i0 + 1, j0 + 1))

    def robe(self, slot, ease, hem, flare, folds, sleeve_ease, sleeve=0.96, neck=0.06, seed=3, budgets=None, wide=0.0, start=4.42):
        """ثوب كامل: الصدر والأكمام من الجسم، والباقي ينسدل للأرض."""
        c = self.top(ease, sleeve, sleeve_ease, bottom=3.2, neck=neck, folds=0.8, seed=seed)
        if wide:  # أكمام واسعة تنزل من الساعد
            t = self.along(c.v, "Elbow", "Wrist")
            arm = self.arm(c.w) > 0.5
            low = np.where(arm, smoothstep(t, -0.4, 1.0), 0) * wide
            c.v[:, 1] -= low * np.clip(-c.normals()[:, 1] * 0.2 + 0.05, 0, 1)
            c.v += c.normals() * (low * 0.55)[:, None]
        levels, theta, reach, cz = self.fall(c, hem, flare, folds, seed, start=start)
        budgets = budgets or {}
        self.add(slot, c, budgets.get("top", {"UpperTorso": 1500, "RightUpperArm": 520, "RightLowerArm": 420}),
                 ["UpperTorso", "RightUpperArm", "RightLowerArm"], ends=("RightLowerArm",))  # fmt: skip
        rows = [
            np.c_[reach[i] * np.sin(theta), np.full(len(theta), y), cz - reach[i] * np.cos(theta)]
            for i, y in enumerate(levels)
            if y < 3.7
        ]
        last = rows[-1]
        center = np.array([0, last[0, 1], cz])
        rows.append(center + (last - center) * 0.965)
        rows.append(center + (last - center) * 0.95 + [0, 0.12, 0])
        skirt = outward(tube(rows, ONLY[TRUNK]), np.array([0, 2, cz]))
        self.add(slot, skirt, budgets.get("skirt", {"LowerTorso": 420, "UpperLeg": 900, "LowerLeg": 1000}), robe=True)
        self.torso = Cloth.join([c])
        self.skirt = skirt
        return c

    def coat(self, slot):
        """أسفل معطف قصير بعد fall: يتبع الحوض وحده."""
        levels, theta, reach, cz = self.sheet
        rows = [
            np.c_[reach[i] * np.sin(theta), np.full(len(theta), y), cz - reach[i] * np.cos(theta)]
            for i, y in enumerate(levels)
            if y < 3.7
        ]
        last = rows[-1]
        center = np.array([0, last[0, 1], cz])
        rows += [center + (last - center) * 0.965, center + (last - center) * 0.95 + [0, 0.12, 0]]
        skirt = outward(tube(rows, ONLY[TRUNK]), np.array([0, 2.6, cz]))
        above = self.cuts.split(skirt, "UpperTorso")
        if above is not None:
            self.parts.setdefault(f"UpperTorso.{slot}", []).append(ml.Shape.reduced(above.v, above.f, 200, 50, n=above.n))
        low = skirt.clip(self.J["Waist"][1] + 0.05 - skirt.v[:, 1])
        self.fixed("LowerTorso", slot, low, 900)

    # ───── القدمان ─────
    def foot(self, side=1):
        b = self.body
        ids = np.unique(b.f)
        ids = ids[(b.w[ids, LEG_R] > 0.5) & (b.v[ids, 1] < 0.62)]
        return b.v[ids]

    def shoe(self, slot, sole_slot, height=0.36, room=0.03, sole=0.075, top_room=0.035, budget=520, toe=0.05, shaft=None):
        """حذاء مغلق: يلف القدم بمقاطع محدبة ثم نعل."""
        p = self.foot()
        z0, z1 = p[:, 2].min() - toe, p[:, 2].max() + 0.035
        stations = z0 + (z1 - z0) * (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, 19)))
        angle = np.linspace(0, 2 * np.pi, 26, endpoint=False)
        rows = []
        center = np.array([np.median(p[:, 0]), 0.16])
        for z in stations:
            near = p[(np.abs(p[:, 2] - z) < 0.09) & (p[:, 1] < height + 0.12)]
            if not len(near):
                near = p[np.argsort(np.abs(p[:, 2] - z))[:12]]
            q = near[:, :2]
            hull = (q[:, None, 0] * np.cos(angle) + q[:, None, 1] * np.sin(angle)).max(0)
            hull -= center[0] * np.cos(angle) + center[1] * np.sin(angle)
            # من امتداد إلى نقاط
            d = np.gradient(hull, angle)
            x = hull * np.cos(angle) - d * np.sin(angle)
            y = hull * np.sin(angle) + d * np.cos(angle)
            rows.append(np.c_[x, y, np.full(len(angle), z)])
        rows = np.array(rows)
        for _ in range(3):
            rows[1:-1] = 0.5 * rows[1:-1] + 0.25 * (rows[:-2] + rows[2:])
            rows = 0.6 * rows + 0.2 * (np.roll(rows, 1, 1) + np.roll(rows, -1, 1))
        size = np.sqrt(np.clip(1 - ((stations - (z0 + z1) / 2) / ((z1 - z0) / 2 + 0.004)) ** 8, 0.02, 1))
        rows[:, :, :2] *= (size * (1 + room / 0.17))[:, None, None]
        rows[:, :, 0] += center[0]
        rows[:, :, 1] = np.maximum(rows[:, :, 1] + center[1], sole * 0.7)
        body = outward(tube(rows, ONLY[LEG_R]), np.array([center[0], 0.15, (z0 + z1) / 2]))
        caps = []
        for row in (rows[0], rows[-1]):
            m = row.mean(0)
            v = np.concatenate([row, m[None]])
            n = len(row)
            f = np.array([[i, (i + 1) % n, n] for i in range(n)])
            cap = solid(v, f, ONLY[LEG_R])
            caps.append(outward(cap, np.array([center[0], 0.15, (z0 + z1) / 2])))
        body = Cloth.join([body, *caps])
        body.v, body.f = ml.weld(body.v, body.f, 4)
        body.w = np.repeat(ONLY[LEG_R][None], len(body.v), 0)
        if shaft is None:
            # فتحة عند الكاحل
            body = body.clip(height - body.v[:, 1] + 0.12 * smoothstep(-body.v[:, 2], -0.15, 0.3))
            body.hem(0.02, 0.06)
        self.fixed("RightFoot", slot, body, budget, 40)
        self.fixed("RightFoot", sole_slot, self.sole(rows, sole, 0.022), 160, 40)
        return rows

    def sole(self, rows, thick, margin):
        flat = rows.reshape(-1, 3)
        a = np.linspace(0, 2 * np.pi, 40, endpoint=False)
        cx, cz = np.median(flat[:, 0]), (flat[:, 2].min() + flat[:, 2].max()) / 2
        low = flat[flat[:, 1] < 0.22]
        reach = ((low[:, None, 0] - cx) * np.cos(a) + (low[:, None, 2] - cz) * np.sin(a)).max(0) + margin
        d = np.gradient(reach, a)
        edge = np.c_[cx + reach * np.cos(a) - d * np.sin(a), np.zeros(len(a)), cz + reach * np.sin(a) + d * np.cos(a)]
        middle = np.array([cx, 0, cz])
        ring = lambda k, y: middle + (edge - middle) * k + [0, y, 0]  # noqa: E731
        c = tube([ring(0.02, 0.004), ring(0.97, 0.004), ring(1, 0.014), ring(1, thick), ring(0.97, thick + 0.01), ring(0.05, thick + 0.01)], ONLY[LEG_R])
        return outward(c, middle + [0, thick / 2, 0])

    def barefoot(self, budget=700):
        """قدم وصندل: النعل وسير عريض فوق المشط وحلقة الإبهام."""
        b = self.body
        keep = (b.w[:, LEG_R] > 0.5) & (b.v[:, 1] < 0.75)
        skin = Cloth(b.v, b.f[keep[b.f].all(1)], b.w).compact()
        self.add("Skin", skin, budget, ["RightFoot"], worst=0.008)
        foot = skin.copy()
        z, y = foot.v[:, 2], foot.v[:, 1]
        strap = foot.patch(np.where(y > 0.09, 0.1 - np.abs(z + 0.36 + 0.25 * (y - 0.2)), -0.1), 0.022, 0.02)
        self.fixed("RightFoot", "Leather", strap, 300)
        self.fixed("RightFoot", "Sole", self.sole(self.foot(), 0.068, 0.02), 140, 40)

    def hands(self, budget=850):
        b = self.body
        keep = b.w[:, ARM_R] > 0.5
        c = Cloth(b.v, b.f[keep[b.f].all(1)], b.w).compact()
        self.add("Skin", c, budget, ["RightHand"], worst=0.007)

    def forearms(self, budget=360):
        b = self.body
        keep = b.w[:, ARM_R] > 0.5
        c = Cloth(b.v, b.f[keep[b.f].all(1)], b.w).compact()
        self.add("Skin", c, budget, ["RightLowerArm"])

    # ───── قطع إضافية ─────
    def recolor(self, slot, other, field, limbs=None):
        """ينقل جزءًا من لون إلى لون ثاني حسب دالة مواضع، بعد اكتمال الشكل."""
        for key in [k for k in self.parts if k.split(".")[1] == slot and (limbs is None or k.split(".")[0] in limbs)]:
            limb = key.split(".")[0]
            first, second = tint(ml.Shape.merge(self.parts.pop(key)), field)
            if second is not None:
                self.parts[key] = [second]
            if first is not None:
                self.parts.setdefault(f"{limb}.{other}", []).append(first)

    def band(self, surface, y0, y1, out=0.03, tilt=0.0):
        """حزام مرن حول الخصر فوق السطح."""
        cz = 0.02
        theta = np.linspace(-np.pi, np.pi, 56, endpoint=False)
        a = np.arctan2(surface.v[:, 0], -(surface.v[:, 2] - cz))
        r = np.hypot(surface.v[:, 0], surface.v[:, 2] - cz)
        near = (np.abs(surface.v[:, 1] - (y0 + y1) / 2) < 0.12) & (self.arm(surface.w) < 0.3)
        reach = np.array([r[near][np.abs((a[near] - t + np.pi) % (2 * np.pi) - np.pi) < 0.16].max(initial=0.3) for t in theta])
        for _ in range(6):
            reach = 0.5 * reach + 0.25 * (np.roll(reach, 1) + np.roll(reach, -1))
        ring = lambda y, k: np.c_[(reach + k) * np.sin(theta), np.full(len(theta), y) + tilt * np.cos(theta), cz - (reach + k) * np.cos(theta)]  # noqa: E731
        rows = [ring(y0 + 0.01, -0.05), ring(y0, out * 0.7), ring(y0 + 0.015, out), ring(y1 - 0.015, out), ring(y1, out * 0.7), ring(y1 - 0.01, -0.05)]
        self.waist = (theta, reach)
        return outward(tube(rows, ONLY[TRUNK]), np.array([0, (y0 + y1) / 2, cz]))

    def box(self, center, size, region=TRUNK, bevel=0.012, turn=None):
        """صندوق صغير بحواف مشطوفة (إبزيم، شارة)."""
        hx, hy, hz = np.asarray(size, float) / 2
        b = min(bevel, hx * 0.8, hy * 0.8, hz * 0.8)
        rows = []
        for z, k in ((hz, b), (hz - b, 0), (-hz + b, 0), (-hz, b)):
            x, y = hx - k, hy - k
            rows.append([[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]])
        c = tube(np.array(rows, float), ONLY[region])
        n = len(c.v)
        c.f = np.concatenate([c.f, [[0, 1, 2], [0, 2, 3]], [[n - 4, n - 2, n - 3], [n - 4, n - 1, n - 2]]])
        for end in (0, n - 4):  # الوجهان باتجاه الخارج
            for k in range(len(c.f) - 4, len(c.f)):
                t = c.v[c.f[k]]
                if (c.f[k] >= end).all() and (c.f[k] < end + 4).all() and np.cross(t[1] - t[0], t[2] - t[0])[2] * t[0][2] < 0:
                    c.f[k] = c.f[k][::-1]
        body = outward(Cloth(c.v, c.f[:-4], c.w), np.zeros(3))
        c.f = np.concatenate([body.f, c.f[-4:]])
        if turn is not None:
            c.v = c.v @ np.asarray(turn, float).T
        c.v = c.v + np.asarray(center, float)
        return c

    def pant_shell(self, *args, **kwargs):
        """بنطال كامل مع حافة سفلية سميكة."""
        c = self.trousers(*args, **kwargs)
        return c.hem(0.02, 0.06, where=lambda m: m[:, 1] < 1.2)

    def boot(self, slot="Leather", sole_slot="Sole", top=0.95, budget=520):
        """حذاء عسكري بساق: الحذاء المغلق ثم أنبوب يلف الكاحل."""
        rows = self.shoe(slot, sole_slot, height=0.42, room=0.03, sole=0.1, budget=budget, shaft=True)
        J = self.J["Ankle"]
        angle = np.linspace(0, 2 * np.pi, 22, endpoint=False)
        leg = self.body.v[np.unique(self.body.f)]
        leg = leg[(leg[:, 0] > 0.05) & (leg[:, 1] < 1.3)]
        rings = []
        levels = [0.14, 0.24, 0.34, 0.46, 0.6, 0.76, top - 0.02, top, top - 0.03]
        for i, y in enumerate(levels):
            near = leg[np.abs(leg[:, 1] - max(y, 0.36)) < 0.07]
            c = near[:, [0, 2]].mean(0)
            r = ((near[:, None, 0] - c[0]) * np.cos(angle) + (near[:, None, 2] - c[1]) * np.sin(angle)).max(0) + 0.035
            r += (0.03 if y < 0.3 else 0) - (0.03 if i == len(levels) - 1 else 0) + (0.012 if i == len(levels) - 2 else 0)
            rings.append(np.c_[c[0] + r * np.cos(angle), np.full(len(angle), y), c[1] + r * np.sin(angle)])
        shaft = outward(tube(rings, ONLY[LEG_R]), np.array([J[0], 0.5, J[2]]))
        low = shaft.clip(0.46 - shaft.v[:, 1])
        self.fixed("RightFoot", slot, low, 200, 60)
        high = shaft.clip(shaft.v[:, 1] - 0.3)
        self.fixed("RightLowerLeg", slot, high, 260, 60)
        # رباط الحذاء
        laces = []
        for k in range(5):
            y, z = 0.3 + k * 0.1, 0
            near = leg[(np.abs(leg[:, 1] - max(y, 0.36)) < 0.07)]
            z = near[:, 2].min() - 0.045 - (0.05 if k == 0 else 0)
            laces.append(self.box([near[:, 0].mean(), y, z], [0.17, 0.022, 0.02], LEG_R, 0.006))
        self.fixed("RightFoot", "Lace", Cloth.join(laces[:2]), 200)
        self.fixed("RightLowerLeg", "Lace", Cloth.join(laces[2:]), 200)
        return rows

    def skull(self, posed):
        """نقاط الرأس فوق الرقبة (بدون الوجه) من أكبر الرؤوس، لتركيب أغطية الرأس."""
        ids = np.unique(self.body.f)
        ids = ids[self.w[ids, HEAD] > 0.5]
        return posed[ids]

    def headband(self, points, y, tilt, out, samples=44):
        """نصف قطر الجمجمة حول مستوى مائل عند ارتفاع y."""
        center = self.J["Head"] + [0, y, 0.12]
        up = unit([0, 1, tilt])
        x = np.array([1.0, 0, 0])
        z = np.cross(x, up)
        theta = np.linspace(0, 2 * np.pi, samples, endpoint=False)
        rel = points - center
        near = np.abs(rel @ up) < 0.05
        a, r = np.arctan2(rel[near] @ x, rel[near] @ z), np.hypot(rel[near] @ x, rel[near] @ z)
        radius = np.array([r[np.abs((a - t + np.pi) % (2 * np.pi) - np.pi) < 0.2].max(initial=0.3) for t in theta])
        for _ in range(4):
            radius = 0.5 * radius + 0.25 * (np.roll(radius, 1) + np.roll(radius, -1))
        return center, up, x, z, theta, radius + out

    def cap(self, slot, points, y=0.3, height=0.26, tilt=0.12, out=0.05, round_=0.05, budget=520, limb="Head"):
        """طاقية: جدار دائري وسقف مقوس يغطي قمة الرأس."""
        center, up, x, z, theta, radius = self.headband(points, y, tilt, out)
        top = max(((points - center) @ up).max() + 0.1, height)
        ring = lambda h, k: center + up * h + (radius * k)[:, None] * (np.sin(theta)[:, None] * x + np.cos(theta)[:, None] * z)  # noqa: E731
        rows = [ring(0.02, 0.93), ring(0, 0.985), ring(0.006, 1.0)]
        for h in (0.2, 0.4, 0.56, 0.7, 0.81, 0.9, 0.96, 0.99, 1.0):
            rows.append(ring(top * h, max((1 - h**2.3) ** (1 / 2.3), 0.004)))
        c = outward(tube(rows, ONLY[HEAD]), center + up * 0.1)
        self.fixed(limb, slot, c, budget, 60)
        return center, up, x, z, theta, radius

    def beret(self, slot, badge, points):
        """بيريه عسكري: حزام على الجبهة وقماش مايل على الجهة اليمنى."""
        center, up, x, z, theta, radius = self.headband(points, 0.25, 0.14, 0.022)
        flat = lambda h, k, sx, drop: (  # noqa: E731
            center + up * h + sx * x + (radius * k)[:, None] * (np.sin(theta)[:, None] * x + np.cos(theta)[:, None] * z)
            - up * (drop * np.clip(np.sin(theta), -0.35, 1))[:, None]
        )
        rows = [flat(0.02, 0.92, 0, 0), flat(0, 0.985, 0, 0), flat(0.005, 1.0, 0, 0), flat(0.085, 1.0, 0, 0), flat(0.095, 0.985, 0, 0),
                flat(0.14, 1.03, 0.02, 0.03), flat(0.2, 1.11, 0.06, 0.1), flat(0.25, 1.13, 0.09, 0.16), flat(0.3, 1.04, 0.09, 0.17),
                flat(0.34, 0.78, 0.07, 0.13), flat(0.36, 0.45, 0.04, 0.07), flat(0.37, 0.02, 0.0, 0.0)]  # fmt: skip
        c = outward(tube(rows, ONLY[HEAD]), center + up * 0.15)
        c.v += c.normals() * (0.012 * waves(c.v, 4, 0.3))[:, None] * smoothstep((c.v - center) @ up, 0.1, 0.2)[:, None]
        self.fixed("Head", slot, c, 620, 60)
        # الشارة فوق العين اليسرى
        a = np.pi - 0.55 if (np.cos(np.pi) * z)[2] < 0 else -0.55
        r = np.interp(a % (2 * np.pi), theta, radius) * 1.0
        spot = center + up * 0.1 + r * (np.sin(a) * x + np.cos(a) * z)
        face = unit(np.sin(a) * x + np.cos(a) * z)
        side = unit(np.cross([0, 1, 0], face))
        angle = np.linspace(0, 2 * np.pi, 12, endpoint=False)
        star = 0.075 * np.where(np.arange(12) % 2 == 0, 1.0, 0.72)
        disc = lambda k, d: spot + face * d + (star * k)[:, None] * (np.cos(angle)[:, None] * side + np.sin(angle)[:, None] * up * 1.2)  # noqa: E731
        self.fixed("Head", badge, outward(tube([disc(1, -0.04), disc(1, 0.025), disc(0.8, 0.036), disc(0.02, 0.042)], ONLY[HEAD]), spot), 120, 40)

    def visor(self, slot, frame, length=0.34):
        """رفرف القبعة من الأمام."""
        center, up, x, z, theta, radius = frame
        front = -z if (z[2] > 0) else z
        a = np.linspace(-1.05, 1.05, 17)
        r = np.array([np.interp((np.arctan2(np.sin(t), -np.cos(t) if z[2] > 0 else np.cos(t))) % (2 * np.pi), theta, radius, period=2 * np.pi) for t in a])
        inner = center + up * 0.02 + (r * np.sin(a))[:, None] * x + (r * np.cos(a))[:, None] * front
        reach = length * np.cos(a / 1.05 * np.pi / 2) ** 0.6
        outer = inner + front * reach[:, None] - up * (0.1 * (reach / length))[:, None] - up * (0.05 * a**2)[:, None]
        thick = up * 0.022
        rows = [inner, inner + thick, (inner + outer) / 2 + thick + up * 0.02, outer + thick * 0.8, outer, (inner + outer) / 2 + up * 0.0, inner]
        c = outward(tube(rows, ONLY[HEAD], closed=False), (inner + outer).mean(0) / 2)
        self.fixed("Head", slot, c, 220, 50)

    def scarf(self, slot, points, surface, bottom=4.5, ease=0.045, limb="Head", folds=0.018, seed=7, loose=0.5, budget=1700, side=0.42):
        """طرحة: تلف الرأس وتنزل على الصدر والأكتاف، والوجه مفتوح."""
        C = np.array([0, 5.42, 0.0])
        n = 72
        theta = np.linspace(-np.pi, np.pi, n, endpoint=False)
        ways = np.c_[np.sin(theta), np.zeros(n), -np.cos(theta)]
        body = np.concatenate([points, self.p[np.unique(self.body.f)][self.w[np.unique(self.body.f), HEAD] > 0.1]])
        rows = []
        for t in np.linspace(0.02, 1, 12):  # القبة
            d = ways * np.sin(t * np.pi / 2) + [0, np.cos(t * np.pi / 2), 0]
            rel = points - C
            size = np.linalg.norm(rel, axis=1)
            close = (rel / size[:, None]) @ d.T
            r = np.array([size[close[:, j] > 0.965].max(initial=0.25) for j in range(n)])
            rows.append(r)
        dome = np.array(rows)
        levels = np.arange(C[1], bottom - 1e-6, -0.05)[1:]
        everything = np.concatenate([body, surface.v[self.arm(surface.w) < 0.35]])
        fall = []
        for y in levels:
            q = everything[np.abs(everything[:, 1] - y) < 0.06]
            fall.append((q @ ways.T).max(0))
        fall = np.array(fall)
        steady = np.maximum.accumulate(fall, 0)
        fall = np.maximum(fall, fall * (1 - loose) + steady * loose)
        reach = np.concatenate([dome, fall]) + ease
        for _ in range(3):
            reach = 0.5 * reach + 0.25 * (np.roll(reach, 1, 1) + np.roll(reach, -1, 1))
            reach[1:-1] = 0.5 * reach[1:-1] + 0.25 * (reach[:-2] + reach[2:])
        depth = np.r_[np.zeros(12), np.linspace(0, 1, len(levels))]
        # ثنيات مائلة تلف من جهة وتنزل على الجهة الثانية
        wrap = np.zeros_like(reach)
        for k, m, size in ((3, 5.0, 0.8), (5, -7.0, 0.7), (8, 9.0, 0.5)):
            wrap += size * np.sin(k * theta[None] + m * depth[:, None] * 2 + seed + k)
        reach += folds * wrap * smoothstep(depth, 0.05, 0.4)[:, None] + 0.006 * wrap
        grid = []
        for i, t in enumerate(np.linspace(0.02, 1, 12)):
            d = ways * np.sin(t * np.pi / 2) + [0, np.cos(t * np.pi / 2), 0]
            grid.append(C + d * reach[i][:, None])
        for i, y in enumerate(levels):
            grid.append(np.c_[0, y, 0] + ways * reach[12 + i][:, None])
        c = outward(tube(grid, ONLY[HEAD]), C)
        c = c.subdivide()
        # الأطراف: طويلة من الأمام والخلف وقصيرة على الكتف
        around = np.abs(np.sin(np.arctan2(c.v[:, 0], np.abs(c.v[:, 2]) * 1.5 + 0.05)))
        c = c.clip(np.minimum(c.v[:, 1] - bottom - side * around**2, 0.3))
        # فتحة الوجه: حافتها ملتصقة بالخد والجبهة والذقن
        q = c.v - np.array([0, 5.345, 0])
        half = np.where(q[:, 1] > 0, 0.29, 0.262)
        opening = np.where(c.v[:, 2] < -0.05, np.sqrt((q[:, 0] / 0.256) ** 2 + (q[:, 1] / half) ** 2) - 1, 1)
        c.w = np.c_[c.w, opening]
        c = c.clip(np.minimum(opening, 1))
        opening, c.w = c.w[:, 6], c.w[:, :6]
        # السطح الهدف جلد ممسوح التفاصيل (بدون أذن أو محجر عين)
        ids = np.unique(self.body.f)
        ids = ids[self.w[ids, HEAD] > 0.05]
        skin = Cloth(self.head, self.body.f[np.isin(self.body.f, ids).all(1)], self.w).compact()
        skin.smooth(14, 0.5)
        normal, tree = skin.normals(), cKDTree(skin.v)

        def onto(v):
            near, index = tree.query(v, k=5)
            weight = 1 / np.maximum(near, 0.01)
            weight /= weight.sum(1, keepdims=True)
            n = unit(np.einsum("nk,nkc->nc", weight, normal[index]))
            return np.einsum("nk,nkc->nc", weight, skin.v[index]), n

        pull = 1 - smoothstep(opening, 0.05, 0.7)
        for _ in range(3):
            at, n = onto(c.v)
            c.v = c.v * (1 - pull[:, None]) + (at + n * 0.034) * pull[:, None]
            c.smooth(4, 0.5, pull)
        at, n = onto(c.v)
        gap = np.einsum("nc,nc->n", c.v - at, n)
        c.v += n * (np.maximum(0.03 - gap, 0) * (pull > 0))[:, None]
        c.hem(0.018, 0.05, where=lambda m: (m[:, 2] < -0.05) & (m[:, 1] > 4.98))
        c.hem(0.02, 0.05, where=lambda m: m[:, 1] < 4.98)
        self.fixed(limb, slot, c, budget, 60)
        return c

    def glasses(self, eyes, points):
        """نظارة: إطاران وجسر وذراعان للأذن وعدستان."""
        frames, lenses = [], []
        a = np.linspace(0, 2 * np.pi, 28, endpoint=False)
        front = min(e[2] for e in eyes) - 0.115
        shape = lambda k: np.c_[k * 0.092 * np.sign(np.cos(a)) * np.abs(np.cos(a)) ** 0.75, k * 0.066 * np.sign(np.sin(a)) * np.abs(np.sin(a)) ** 0.75]  # noqa: E731

        def rod(path, thick):
            path = np.asarray(path, float)
            rows = []
            for i, p in enumerate(path):
                d = unit(path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)])
                u = unit(np.cross(d, [0.05, 1, 0.05]))
                w = np.cross(d, u)
                k = np.linspace(0, 2 * np.pi, 6, endpoint=False)
                rows.append(p + thick * (np.cos(k)[:, None] * u + np.sin(k)[:, None] * w))
            return tube(rows, ONLY[HEAD])

        for eye in eyes:
            side = np.sign(eye[0])
            middle = np.array([eye[0], eye[1] - 0.008, front])
            curve = lambda p: middle + np.c_[p, 0.35 * np.maximum(side * p[:, 0], 0) ** 1.4]  # noqa: B023,E731
            ring = curve(shape(1.0))
            frames.append(rod(np.concatenate([ring, ring[:2]]), 0.0085))
            v = np.concatenate([curve(shape(0.97)), middle[None]])
            f = np.array([[i, (i + 1) % 28, 28] for i in range(28)])
            lens = solid(v, f, ONLY[HEAD])
            t = v[f[0]]
            if np.cross(t[1] - t[0], t[2] - t[0])[2] > 0:
                lens.f = lens.f[:, ::-1]
            lenses.append(lens)
            corner = middle + [side * 0.093, 0.026, 0.35 * 0.093**1.4]
            ear = points[(points[:, 0] * side > 0) & (np.abs(points[:, 1] - eye[1]) < 0.06)]
            wide = np.abs(ear[ear[:, 2] < eye[2] + 0.36][:, 0]).max() + 0.012
            frames.append(rod([corner, [side * (wide - 0.01), corner[1], corner[2] + 0.08], [side * wide, corner[1], eye[2] + 0.36],
                               [side * wide, corner[1] - 0.06, eye[2] + 0.46]], 0.008))  # fmt: skip
        inner = [np.array([e[0] - np.sign(e[0]) * 0.09, e[1] + 0.012, front]) for e in eyes]
        frames.append(rod([inner[0], (inner[0] + inner[1]) / 2 + [0, 0.014, -0.012], inner[1]], 0.0085))
        self.fixed("Head", "Frame", Cloth.join(frames), 900, 60)
        self.fixed("Head", "Lens", Cloth.join(lenses), 100, 60)

    def buttons(self, surface, points, radius=0.022, depth=0.012):
        """أزرار صغيرة فوق السطح عند نقاط (x, y) من الأمام."""
        out = []
        for x, y in points:
            near = surface.v[np.argsort(np.hypot(surface.v[:, 0] - x, surface.v[:, 1] - y) + (surface.v[:, 2] > 0) * 9)[:4]]
            z = near[:, 2].min()
            a = np.linspace(0, 2 * np.pi, 10, endpoint=False)
            ring = lambda r, d: np.c_[x + r * np.cos(a), y + r * np.sin(a), np.full(10, z - d)]  # noqa: B023,E731
            out.append(outward(tube([ring(radius, -0.01), ring(radius, depth), ring(radius * 0.7, depth + 0.004), ring(0.001, depth + 0.003)], ONLY[TRUNK]),
                               np.array([x, y, z + 0.02])))  # fmt: skip
        return Cloth.join(out)


def outward(c, center):
    t = c.v[c.f]
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    if np.einsum("nc,nc->", n, t.mean(1) - center) < 0:
        c.f = c.f[:, ::-1]
    return c


def rectangle(v, x0, x1, y0, y1, front=True):
    """مسافة داخل مستطيل على الصدر أو الظهر."""
    d = np.minimum(np.minimum(v[:, 0] - x0, x1 - v[:, 0]), np.minimum(v[:, 1] - y0, y1 - v[:, 1]))
    return np.where((v[:, 2] < 0.02) == front, d, -1)


def tint(shape, fields):
    """يقسم شكلًا جاهزًا إلى لونين: (المنطقة اللي كل الدوال فيها موجبة، الباقي). السطح نفسه ما يتغير."""
    inside, rest = shape, []
    for field in fields if isinstance(fields, (list, tuple)) else [fields]:
        if inside is None:
            break
        inside, outside = halves(inside, field)
        if outside is not None:
            rest.append(outside)
    return slim(inside), slim(ml.Shape.merge(rest)) if rest else None


def slim(shape):
    """يدمج مثلثات القص الزايدة بدون تحريك الحدود بين الألوان."""
    if shape is None or len(shape.f) < 40:
        return shape
    v, inverse = np.unique(np.round(shape.v, 6), axis=0, return_inverse=True)
    f = inverse.reshape(-1)[shape.f]
    good = (f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])
    return ml.Shape(*ml.simplify(v, f[good], shape.n[good], 0, 0.006, 0.05, lock=True))


def halves(shape, field):
    v = shape.v[shape.f]
    value = field(v.reshape(-1, 3)).reshape(-1, 3)
    value = np.where(np.abs(value) < 1e-9, 1e-9, value)
    out = {1: ([], []), -1: ([], [])}
    for p, n, q in zip(v, shape.n, value):
        for side in (1, -1):
            if (np.sign(q) == side).all():
                out[side][0].append(p)
                out[side][1].append(n)
            elif (np.sign(q) == side).any():
                points, normals = [], []
                for i in range(3):
                    j = (i + 1) % 3
                    if np.sign(q[i]) == side:
                        points.append(p[i])
                        normals.append(n[i])
                    if np.sign(q[i]) != np.sign(q[j]):
                        t = q[i] / (q[i] - q[j])
                        points.append(p[i] + t * (p[j] - p[i]))
                        normals.append(unit(n[i] + t * (n[j] - n[i])))
                for k in range(1, len(points) - 1):
                    out[side][0].append(np.array([points[0], points[k], points[k + 1]]))
                    out[side][1].append(np.array([normals[0], normals[k], normals[k + 1]]))
    result = []
    for side in (1, -1):
        if not out[side][0]:
            result.append(None)
            continue
        t, n = np.array(out[side][0]), np.array(out[side][1])
        area = np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1)
        t, n = t[area > 1e-7], n[area > 1e-7]
        result.append(ml.Shape(t.reshape(-1, 3), np.arange(len(t) * 3).reshape(-1, 3), n) if len(t) else None)
    return result
