"""يبني الشخصيات: رؤوس وأجسام وملابس، ويكتبها في src/shared/Meshes/People.

  python3 tools/mesh/build_people.py <مجلد data من MakeHuman> [--only اسم,اسم] [--preview مجلد] [--dry]
"""

import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_heads  # noqa: E402
import figure  # noqa: E402
import human  # noqa: E402
import meshlib as ml  # noqa: E402
from cloth import Cloth, Cuts  # noqa: E402
import shemagh as gutra  # noqa: E402
from cloth import waves  # noqa: E402
from tailor import HEAD, Tailor, rectangle  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ROOT, "src", "shared", "Meshes", "People")
NOTE = "الجسم الأساسي من MakeHuman (CC0)، والملابس والشعر من تصميم اللعبة"

GULF = {"caucasian": 0.7, "asian": 0.1, "african": 0.2}
BODIES = {
    "m": dict(male=1, age={"young": 0.8, "old": 0.2}, race=GULF, weight={"average": 0.85, "max": 0.15}),
    "f": dict(male=0, age={"young": 0.75, "old": 0.25}, race=GULF),
    "c": dict(male=1, age={"child": 1}, race=GULF),
}


def thobe(t):
    c = t.robe("Main", 0.05, 0.3, 0.05, 0.02, 0.06)
    t.add("Main", t.cuff(0.075, 0.97, 0.15), 200, ["RightLowerArm"])
    t.fixed("UpperTorso", "Main", t.collar(0.16, 0.05, 0.02), 420)
    placket = c.patch(rectangle(c.v, -0.055, 0.055, 4.15, 5.2), 0.012, 0.012)
    pocket = c.patch(rectangle(c.v, -0.4, -0.16, 4.12, 4.42), 0.01, 0.012)
    t.fixed("UpperTorso", "Main", Cloth.join([placket, pocket]), 360)
    t.fixed("UpperTorso", "Trim", t.buttons(placket, [(0, y) for y in (4.24, 4.42, 4.6, 4.78)], 0.018), 200)
    t.barefoot()


def shirt(t, slot, ease=0.045, sleeve=0.94, sleeve_ease=0.045, bottom=2.98, neck=0.07, budget=1300, hip=0.07, **more):
    """قميص مقسم على الجذع والذراعين."""
    c = t.top(ease, sleeve, sleeve_ease, bottom=bottom, neck=neck, hip=hip, **more)
    c.hem(0.02, 0.05)
    t.add(slot, c, {"UpperTorso": budget, "LowerTorso": 360, "RightUpperArm": 380, "RightLowerArm": 380},
          ["UpperTorso", "LowerTorso", "RightUpperArm", "RightLowerArm"], ends=("LowerTorso", "RightLowerArm"))  # fmt: skip
    return c


def pants(t, slot, budget=460, **more):
    c = t.pant_shell(**more)
    t.add(slot, c, {"LowerTorso": 420, "RightUpperLeg": budget, "RightLowerLeg": budget},
          ["LowerTorso", "RightUpperLeg", "RightLowerLeg"], ends=("RightLowerLeg",))  # fmt: skip
    return c


def camo(t):
    """تمويه صحراوي بثلاث درجات من نفس القماش."""
    wide = (1.5, 0.8, 1.5)
    t.recolor("Main", "Dark", lambda v: waves(v, 21, 0.42, wide, 7) - 0.62)
    t.recolor("Main", "Mid", lambda v: waves(v, 33, 0.5, wide, 7) - 0.5)


def military(t):
    c = shirt(t, "Main", 0.05, 0.95, 0.055, bottom=3.0, folds=1.1, budget=1000, hip=0.02)
    trousers = pants(t, "Main", 400, ease=0.075, end=0.78, folds=1.25, taper=-0.2, tuck=True, top=3.5)
    t.add("Main", t.cuff(0.055, 0.95, 0.13), 200, ["RightLowerArm"])
    t.fixed("UpperTorso", "Main", t.collar(0.12, 0.12, 0.02, 0.02), 300)
    pockets = [
        c.patch(rectangle(c.v, side - 0.13, side + 0.13, 4.02, 4.38), 0.022, 0.02) for side in (-0.27, 0.27)
    ]
    flaps = [c.patch(rectangle(c.v, side - 0.14, side + 0.14, 4.27, 4.4), 0.036, 0.012) for side in (-0.27, 0.27)]
    placket = c.patch(rectangle(c.v, -0.05, 0.05, 3.2, 4.76), 0.012, 0.01)
    t.fixed("UpperTorso", "Main", Cloth.join(pockets + flaps + [placket]), 560)
    # جيوب الفخذ
    q = trousers.v
    side = np.minimum(np.minimum(0.17 - np.abs(q[:, 2] - 0.0), 0.2 - np.abs(q[:, 1] - 2.12)), q[:, 0] - 0.46)
    cargo = trousers.patch(side, 0.035, 0.03)
    t.add("Main", cargo, 200, ["RightUpperLeg"])
    camo(t)
    # حزام وإبزيم
    belt = t.band(c, 3.36, 3.53, 0.035)
    t.fixed("LowerTorso", "Belt", belt, 420, 50)
    front = belt.v[:, 2].min()
    t.fixed("LowerTorso", "Metal", t.box([0, 3.445, front - 0.01], [0.2, 0.13, 0.04]), 60)
    # لوحة الاسم والرتبة على الصدر
    name = c.patch(rectangle(c.v, 0.13, 0.41, 4.42, 4.5), 0.014, 0.01)
    t.fixed("UpperTorso", "Belt", name, 120)
    # الكتافيات وأربع درجات من الشارات: اللعبة تظهر منها عدد الرتبة
    def top(x):
        near = (np.abs(c.v[:, 0] - x) < 0.05) & (np.abs(c.v[:, 2] - 0.0) < 0.12) & (c.v[:, 1] > 4.5)
        return c.v[near][:, 1].max()

    inner, outer = np.array([0.27, top(0.27)]), np.array([0.56, top(0.56)])
    slope = np.arctan2(outer[1] - inner[1], outer[0] - inner[0])
    turn = np.array([[np.cos(slope), -np.sin(slope), 0], [np.sin(slope), np.cos(slope), 0], [0, 0, 1]])
    middle = np.array([(inner[0] + outer[0]) / 2, max(top(0.41), (inner[1] + outer[1]) / 2) + 0.004, 0.0])
    for side in (1, -1):
        flip = np.diag([side, 1, 1])
        place = middle * [side, 1, 1]
        t.fixed("UpperTorso", "Belt", t.box(place, [0.33, 0.03, 0.17], turn=flip @ turn @ flip), 60)
        for rank in range(4):
            across = (0.11 - rank * 0.07) * side
            at = place + (flip @ turn @ flip) @ np.array([across, 0.022, 0])
            for half in (1, -1):
                yaw = np.radians(32 * half * side)
                bend = np.array([[np.cos(yaw), 0, np.sin(yaw)], [0, 1, 0], [-np.sin(yaw), 0, np.cos(yaw)]])
                bar = t.box(at + [0, 0, half * 0.034], [0.022, 0.016, 0.085], bevel=0.005, turn=flip @ turn @ flip @ bend)
                t.fixed("UpperTorso", f"Rank{rank + 1}", bar, 60)
    t.boot(top=0.98)


def band(axis, center, half):
    """شريط بعرض ثابت على محور."""
    return [lambda v: v[:, axis] - center + half, lambda v: center + half - v[:, axis]]


def sport(t):
    c = shirt(t, "Main", 0.05, 0.97, 0.05, bottom=2.96, folds=1.0)
    pants(t, "Pants", ease=0.05, end=0.3, folds=1.0, taper=0.3, top=3.08)
    t.add("Main", t.cuff(0.045, 0.97, 0.09), 200, ["RightLowerArm"])
    t.fixed("UpperTorso", "Main", t.collar(0.14, 0.05, 0.03), 420)
    zip_ = c.patch(rectangle(c.v, -0.022, 0.022, 3.05, 4.78), 0.012, 0.008)
    t.fixed("UpperTorso", "Trim", zip_, 160)

    # خطوط بيضاء على جانب البنطال والكم والصدر
    t.recolor("Pants", "Trim", band(2, 0.02, 0.04) + [lambda v: v[:, 0] - 0.42], ["RightUpperLeg", "RightLowerLeg"])
    t.recolor("Main", "Trim", band(2, -0.05, 0.035) + [lambda v: v[:, 0] - 0.7], ["RightUpperArm"])
    for side in (1, -1):
        t.recolor("Main", "Trim", [
            lambda v: v[:, 1] - 4.2 - 0.3 * side * v[:, 0], lambda v: 4.27 + 0.3 * side * v[:, 0] - v[:, 1], lambda v: side * v[:, 0],
        ], ["UpperTorso"])  # fmt: skip
    t.shoe("Shoe", "Sole", height=0.3, room=0.02, sole=0.1, budget=560)


def sleep(t):
    c = shirt(t, "Main", 0.06, 0.6, 0.075, bottom=2.9, neck=0.05, folds=1.1)
    t.forearms()
    pants(t, "Pants", ease=0.075, end=0.3, folds=1.1, taper=-0.1, top=3.02)
    placket = c.patch(rectangle(c.v, -0.045, 0.045, 3.0, 4.9), 0.01, 0.01)
    pocket = c.patch(rectangle(c.v, -0.38, -0.16, 4.08, 4.36), 0.01, 0.012)
    t.fixed("UpperTorso", "Main", Cloth.join([placket, pocket]), 360)
    t.fixed("UpperTorso", "Trim", t.buttons(placket, [(0, y) for y in (3.35, 3.68, 4.02, 4.36, 4.68)], 0.02), 260)
    t.barefoot()


def worker(t):
    c = shirt(t, "Main", 0.055, 0.95, 0.055, bottom=2.95, folds=1.15)
    pants(t, "Pants", ease=0.065, end=0.3, folds=1.15, top=3.07)
    t.add("Main", t.cuff(0.055, 0.95, 0.12), 200, ["RightLowerArm"])
    t.fixed("UpperTorso", "Main", t.collar(0.12, 0.12, 0.035, 0.03), 420)
    pockets = [c.patch(rectangle(c.v, side - 0.12, side + 0.12, 4.08, 4.38), 0.02, 0.02) for side in (-0.26, 0.26)]
    placket = c.patch(rectangle(c.v, -0.05, 0.05, 3.0, 4.76), 0.012, 0.01)
    t.fixed("UpperTorso", "Main", Cloth.join([*pockets, placket]), 520)
    # شريطان عاكسان
    t.recolor("Main", "Trim", band(1, 3.82, 0.055), ["UpperTorso"])
    t.recolor("Main", "Trim", band(1, 4.1, 0.05), ["RightUpperArm"])
    t.shoe("Leather", "Sole", height=0.42, room=0.035, sole=0.1, budget=520)


def abaya(t):
    t.forearms(200)
    c = t.robe("Main", 0.075, 0.11, 0.14, 0.026, 0.09, sleeve=0.99, neck=0.05, wide=0.16, start=4.72)
    t.surface = c
    edge = c.patch(rectangle(c.v, -0.035, 0.035, 3.3, 4.95), 0.01, 0.01)
    t.fixed("UpperTorso", "Trim", edge, 200)
    t.shoe("Shoe", "Sole", height=0.3, room=0.02, sole=0.07, budget=420)


def home(t):
    t.forearms(200)
    c = t.robe("Main", 0.065, 0.2, 0.12, 0.026, 0.07, sleeve=1.0, neck=0.05, wide=0.07, start=4.72)
    t.surface = c
    t.recolor("Main", "Trim", band(1, 3.2, 0.035), ["RightLowerArm"])
    t.fixed("UpperTorso", "Metal", t.buttons(c, [(0, y) for y in (3.95, 4.12, 4.29, 4.46)], 0.022), 200)
    t.barefoot()


def doctor(t):
    t.forearms(200)
    legs = pants(t, "Pants", ease=0.07, end=0.3, folds=1.0, top=3.3)
    t.surface = c = t.top(0.09, 0.93, 0.06, bottom=3.2, neck=0.0, seed=4, smooth=24, folds=0.8)
    t.fall(c, 1.95, 0.08, 0.014, 9, start=4.72, under=legs.v[legs.v[:, 1] > 1.9])
    t.add("Main", c, {"UpperTorso": 1200, "RightUpperArm": 420, "RightLowerArm": 420},
          ["UpperTorso", "RightUpperArm", "RightLowerArm"], ends=("RightLowerArm",))  # fmt: skip
    t.add("Main", t.cuff(0.065, 0.93, 0.1), 200, ["RightLowerArm"])
    t.coat("Main")
    pocket = c.patch(rectangle(c.v, -0.38, -0.15, 4.0, 4.28), 0.012, 0.012)
    placket = c.patch(rectangle(c.v, -0.045, 0.045, 3.2, 4.76), 0.012, 0.01)
    t.fixed("UpperTorso", "Main", Cloth.join([placket, pocket]), 360)
    t.fixed("UpperTorso", "Trim", t.buttons(placket, [(0, y) for y in (3.4, 3.75, 4.1, 4.45)], 0.022), 200)
    badge = c.patch(rectangle(c.v, 0.2, 0.34, 4.02, 4.22), 0.016, 0.01)
    t.fixed("UpperTorso", "Badge", badge, 120)
    t.shoe("Shoe", "Sole", height=0.32, room=0.02, sole=0.08, budget=420)


HEADS = {
    "man_a": dict(BODIES["m"]),
    "man_b": dict(male=1, age={"young": 0.7, "old": 0.3}, race={"caucasian": 0.45, "asian": 0.15, "african": 0.4}, weight={"average": 0.7, "max": 0.3}),
    "man_c": dict(male=1, age={"young": 0.95, "old": 0.05}, race={"caucasian": 0.85, "african": 0.15}, weight={"average": 0.8, "min": 0.2}),
    "elder_a": dict(male=1, age={"young": 0.3, "old": 0.7}, race=GULF, weight={"average": 0.7, "max": 0.3}),
    "elder_b": dict(male=1, age={"young": 0.42, "old": 0.58}, race={"caucasian": 0.6, "asian": 0.3, "african": 0.1}, weight={"average": 0.5, "max": 0.5}),
    "woman_a": dict(male=0, age={"young": 0.95, "old": 0.05}, race={"caucasian": 0.8, "asian": 0.15, "african": 0.05}),
    "woman_b": dict(male=0, age={"young": 0.45, "old": 0.55}, race=GULF, weight={"average": 0.7, "max": 0.3}),
    "child": dict(BODIES["c"]),
}  # fmt: skip
OUTFITS = {
    "thobe_m": ("m", thobe), "thobe_c": ("c", thobe), "military": ("m", military), "sport_m": ("m", sport), "sport_c": ("c", sport),
    "sleep": ("m", sleep), "worker": ("m", worker), "abaya": ("f", abaya), "home": ("f", home), "doctor": ("f", doctor),
}  # fmt: skip
# أغطية الرأس: (الجسم الذي تنسدل عليه، الزي تحتها)
HATS = {"shemagh": ("m", "thobe_m"), "beret": ("m", "military"), "cap": ("m", "worker"), "taqiyah": ("c", "thobe_c"),
        "scarf": ("f", "abaya"), "hijab": ("f", "doctor"), "glasses": ("m", "thobe_m")}  # fmt: skip


class Workshop:
    def __init__(self, data):
        self.base = human.Base(data)
        self.ref = self.base.shape(1, {"young": 1}, {"caucasian": 0.7, "asian": 0.15, "african": 0.15})
        self.rig = figure.Rig(self.base, self.ref)
        self.base.region_weights = figure.regions(self.base)[1]
        self.cuts = Cuts(self.rig)
        self.posed = {}

    def body(self, name):
        if name not in self.posed:
            self.posed[name] = figure.pose(self.base, self.base.shape(**BODIES[name]), self.rig)
        return self.posed[name]

    def outfit(self, name):
        body, sew = OUTFITS[name]
        t = Tailor(self.base, self.body(body), self.rig, self.cuts)
        sew(t)
        return t.done()

    def biggest(self, body):
        """لكل نقطة من الرأس أبعد موضع بين كل الوجوه، فغطاء الرأس يناسب الجميع."""
        names = {"m": ("man_a", "man_b", "man_c", "elder_a", "elder_b"), "f": ("woman_a", "woman_b"), "c": ("child",)}[body]
        heads = np.array([figure.pose(self.base, self.base.shape(**HEADS[n]), self.rig) for n in names])
        center = self.rig.points["Head"] + [0, 0.15, 0.1]
        far = np.linalg.norm(heads - center, axis=2).argmax(0)
        return heads[far, np.arange(heads.shape[1])]

    def hat(self, name):
        body, under = HATS[name]
        t = Tailor(self.base, self.body(body), self.rig, self.cuts)
        head = self.biggest(body)
        points = t.skull(head)
        t.head = head
        if name in ("shemagh", "scarf", "hijab"):
            OUTFITS[under][1](t)
            surface = t.torso if name == "shemagh" else t.surface
            t.parts = {}
        if name == "shemagh":
            full = Cloth(head, self.base.faces("body"), self.base.region_weights)
            ids = np.unique(full.f)
            ids = ids[(full.w[ids, HEAD] > 0.5) & (full.v[ids, 1] > 4.95)]
            shapes = gutra.build(
                np.concatenate([full.v[ids], surface.v]), np.concatenate([full.normals()[ids], surface.normals()]), self.rig
            )
            return {"Head." + k: v for k, v in shapes.items()}
        if name == "beret":
            t.beret("Beret", "Metal", points)
        elif name == "glasses":
            t.glasses([head[np.unique(self.base.faces(f"helper-{side}-eye"))].mean(0) for side in "lr"], points)
        elif name == "cap":
            t.visor("Main", t.cap("Main", points, y=0.26, tilt=0.12, out=0.035))
        elif name == "taqiyah":
            t.cap("Cloth", points, y=0.28, tilt=0.14, out=0.055)
        elif name == "scarf":
            t.scarf("Scarf", points, surface, bottom=4.25, loose=0.45)
        elif name == "hijab":
            t.scarf("Scarf", points, surface, bottom=4.55, loose=0.3, side=0.25)
        return t.done()

    def head(self, name):
        posed = figure.pose(self.base, self.base.shape(**HEADS[name]), self.rig)
        return {"Head." + k: s for k, s in build_heads.build(self.base, self.ref, posed, self.cuts, soft=HEADS[name]["male"] == 0).items()}

    def hands(self, body):
        t = Tailor(self.base, self.body(body), self.rig, self.cuts)
        t.hands()
        return t.done()


def main():
    args = sys.argv[1:]
    shop = Workshop(args[0])
    every = [*OUTFITS, *HATS, *HEADS, *(f"hands_{b}" for b in BODIES)]
    only = args[args.index("--only") + 1].split(",") if "--only" in args else every
    preview = args[args.index("--preview") + 1] if "--preview" in args else None
    made = {}
    for name in only:
        began = time.time()
        shapes = shop.hat(name) if name in HATS else shop.head(name) if name in HEADS else shop.hands(name[-1]) if name.startswith("hands") else shop.outfit(name)
        made[name] = shapes
        twice = lambda k: k.startswith("Right") or k.split(".")[0] in ("UpperLeg", "LowerLeg")  # noqa: E731
        total = sum(len(s.f) * (2 if twice(k) else 1) for k, s in shapes.items())
        print(name, "tris", total, f"{time.time() - began:.1f}s", {k: len(s.f) for k, s in shapes.items()})
        if preview:
            show(shapes, os.path.join(preview, name + ".glb"))
        if "--dry" not in args:
            print(ml.write(OUT, name, shapes, NOTE))
    return shop, made


COLORS = {
    "Main": (0.93, 0.93, 0.91), "Trim": (0.8, 0.8, 0.78), "Skin": (0.76, 0.55, 0.4), "Leather": (0.3, 0.19, 0.12), "Sole": (0.13, 0.1, 0.08),
    "Dark": (0.42, 0.35, 0.24), "Mid": (0.56, 0.49, 0.34), "Beret": (0.24, 0.26, 0.17), "Shoe": (0.92, 0.92, 0.92), "Lace": (0.16, 0.13, 0.1),
    "Rank1": (0.83, 0.67, 0.33), "Rank2": (0.83, 0.67, 0.33), "Rank3": (0.83, 0.67, 0.33), "Rank4": (0.83, 0.67, 0.33), "Pants": (0.2, 0.22, 0.26), "Metal": (0.8, 0.66, 0.35), "Frame": (0.05, 0.05, 0.06), "Lens": (0.5, 0.55, 0.6), "Badge": (0.3, 0.6, 0.68), "Scarf": (0.1, 0.1, 0.11), "Lips": (0.68, 0.42, 0.34),
    "Brow": (0.05, 0.035, 0.03), "White": (0.9, 0.88, 0.85), "Iris": (0.16, 0.09, 0.05), "Pupil": (0.01, 0.01, 0.01), "Lash": (0.03, 0.02, 0.02),
    "Hair": (0.045, 0.035, 0.03), "BeardShort": (0.09, 0.065, 0.05), "BeardFull": (0.05, 0.04, 0.035), "Check": (0.68, 0.08, 0.1),
    "Cloth": (0.95, 0.94, 0.92), "Cord": (0.02, 0.02, 0.02), "Belt": (0.2, 0.17, 0.12),
}  # fmt: skip


def show(shapes, path, tint=None):
    full = dict(shapes)
    for k, s in shapes.items():
        if k.startswith("Right"):
            full["Left" + k[5:]] = s.transformed(np.diag([-1, 1, 1]))
    look = {**COLORS, **(tint or {})}
    ml.glb(path, full, lambda k: (tuple(c**2.2 for c in look[k.split(".")[-1]]), 0, 0.75, 1))


if __name__ == "__main__":
    main()
