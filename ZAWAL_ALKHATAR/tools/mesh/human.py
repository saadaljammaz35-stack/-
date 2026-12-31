"""قراءة جسم MakeHuman (CC0) وتشكيله: العمر والجنس والملامح، ثم مواضع المفاصل وأوزانها.

الوحدة الأصلية ديسيمتر، والوجه جهة ‎+Z. التحويل لمحاور Roblox يصير في build_people.
"""

import json
import os
from functools import lru_cache

import numpy as np


class Base:
    def __init__(self, data):
        self.data = data
        vertices, faces, groups, group = [], [], [], ""
        with open(os.path.join(data, "3dobjs", "base.obj")) as lines:
            for line in lines:
                if line.startswith("v "):
                    vertices.append([float(x) for x in line.split()[1:4]])
                elif line.startswith("g "):
                    group = line.split()[1]
                elif line.startswith("f "):
                    ids = [int(x.split("/")[0]) - 1 for x in line.split()[1:]]
                    for i in range(1, len(ids) - 1):
                        faces.append([ids[0], ids[i], ids[i + 1]])
                        groups.append(group)
        self.v = np.array(vertices)
        self.f = np.array(faces)
        self.group = np.array(groups)
        rig = json.load(open(os.path.join(data, "rigs", "default.mhskel")))
        self.bones, self.joints = rig["bones"], rig["joints"]
        weights = json.load(open(os.path.join(data, "rigs", "default_weights.mhw")))["weights"]
        self.weights = {b: (np.array([i for i, _ in w], int), np.array([x for _, x in w])) for b, w in weights.items() if w}

    def faces(self, *names):
        return self.f[np.isin(self.group, names)]

    @lru_cache(maxsize=None)
    def target(self, name):
        path = os.path.join(self.data, "targets", "macrodetails", name + ".target")
        rows = [line.split() for line in open(path) if line[0] not in "#\n"]
        index = np.array([int(r[0]) for r in rows], int)
        return index, np.array([[float(x) for x in r[1:4]] for r in rows]).reshape(-1, 3)

    def shape(self, male=1.0, age=None, race=None, muscle="average", weight="average", tall=0.0, ideal=0.0):
        """age وrace قواميس أوزان، مثل {"young": 0.6, "old": 0.4}."""
        age, race = age or {"young": 1}, race or {"caucasian": 1}
        muscle = muscle if isinstance(muscle, dict) else {muscle: 1}
        weight = weight if isinstance(weight, dict) else {weight: 1}
        v = self.v.copy()

        def add(name, amount):
            if abs(amount) > 1e-4:
                index, delta = self.target(name)
                v[index] += amount * delta

        for sex, ws in (("male", male), ("female", 1 - male)):
            for a, wa in age.items():
                for r, wr in race.items():
                    add(f"{r}-{sex}-{a}", ws * wa * wr)
                for m, wm in muscle.items():
                    for w, ww in weight.items():
                        key = f"{sex}-{a}-{m}muscle-{w}weight"
                        amount = ws * wa * wm * ww
                        add(f"universal-{key}", amount)
                        if tall:
                            add(f"height/{key}-{'max' if tall > 0 else 'min'}height", amount * abs(tall))
                        if ideal:
                            kind = "ideal" if ideal > 0 else "uncommon"
                            add(f"proportions/{key}-{kind}proportions", amount * abs(ideal))
        return v

    def joint(self, v, name):
        return v[self.joints[name]].mean(0)

    def head_of(self, v, bone):
        return self.joint(v, self.bones[bone]["head"])

    def tail_of(self, v, bone):
        return self.joint(v, self.bones[bone]["tail"])


def picture(v, f, path, axis="front", box=None, size=1000, colors=None, grid=None):
    """معاينة سريعة بدون متصفح: إسقاط عمودي مع شبكة إحداثيات."""
    from PIL import Image, ImageDraw

    if axis == "front":
        p = np.c_[v[:, 0], v[:, 1], v[:, 2]]
    elif axis == "side":
        p = np.c_[-v[:, 2], v[:, 1], v[:, 0]]
    elif axis == "back":
        p = np.c_[-v[:, 0], v[:, 1], -v[:, 2]]
    else:
        p = np.c_[v[:, 0], v[:, 2], -v[:, 1]] if axis == "below" else np.c_[v[:, 0], -v[:, 2], v[:, 1]]
    lo, hi = (p.min(0)[:2], p.max(0)[:2]) if box is None else (np.array(box[:2]), np.array(box[2:]))
    k = size / max(hi - lo)
    w, h = np.ceil((hi - lo) * k).astype(int)
    t = p[f]
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    area = np.linalg.norm(n, axis=1) / 2
    n = n / np.maximum(2 * area[:, None], 1e-12)
    light = np.array([0.35, 0.45, 0.82])
    shade = 0.25 + 0.75 * np.clip(n @ light, 0, 1)
    base = np.full((len(f), 3), 0.8) if colors is None else colors
    depth = np.full((h, w), -1e9)
    image = np.full((h, w, 3), 0.55)
    count = np.maximum((area * k * k * 3).astype(int), 6)
    rng = np.random.default_rng(1)
    face = np.repeat(np.arange(len(f)), count)
    a, b = rng.random(len(face)), rng.random(len(face))
    flip = a + b > 1
    a[flip], b[flip] = 1 - a[flip], 1 - b[flip]
    q = t[face, 0] + a[:, None] * (t[face, 1] - t[face, 0]) + b[:, None] * (t[face, 2] - t[face, 0])
    x = ((q[:, 0] - lo[0]) * k).astype(int)
    y = ((hi[1] - q[:, 1]) * k).astype(int)
    ok = (x >= 0) & (x < w) & (y >= 0) & (y < h) & (n[face, 2] > 0)
    order = np.argsort(q[ok, 2])
    x, y, face = x[ok][order], y[ok][order], face[ok][order]
    image[y, x] = (base * shade[:, None])[face]
    im = Image.fromarray((np.clip(image, 0, 1) * 255).astype(np.uint8))
    if grid:
        d = ImageDraw.Draw(im)
        for i in range(int(np.floor(lo[0] / grid)), int(hi[0] / grid) + 1):
            d.line([((i * grid - lo[0]) * k, 0), ((i * grid - lo[0]) * k, h)], fill=(90, 90, 255))
            d.text(((i * grid - lo[0]) * k + 2, 2), f"{i * grid:.2f}", fill=(255, 255, 0))
        for i in range(int(np.floor(lo[1] / grid)), int(hi[1] / grid) + 1):
            d.line([(0, (hi[1] - i * grid) * k), (w, (hi[1] - i * grid) * k)], fill=(90, 90, 255))
            d.text((2, (hi[1] - i * grid) * k + 2), f"{i * grid:.2f}", fill=(255, 255, 0))
    im.save(path)
    return im
