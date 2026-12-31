"""يحوّل أربع سيارات مفتوحة الرخصة إلى نماذج خفيفة للعبة، ويستبدل كل الشعارات بشعارات خيالية.

المصادر (تُحمّل يدويًا إلى مجلد واحد، والرخص في docs/LICENSES.md):
  naseem، wanet  DataspeedInc/dbw_mkz_ros  (BSD-3)      dbw_mkz_description/meshes  بعد فك الضغط
  saqr           autowarefoundation/sample_vehicle_launch (Apache-2.0)  mesh/lexus.dae
  barq           KhronosGroup/glTF-Sample-Assets CarConcept (CC-BY 4.0، ‏Eric Chadwick / DGG)

  python3 -I tools/mesh/build_cars.py <مجلد المصادر> [مجلد المعاينة]
"""

import os
import re
import sys

import numpy as np
import trimesh

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emblems  # noqa: E402
import meshlib as ml  # noqa: E402
import visible  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ROOT, "src", "shared", "Meshes", "Cars")
STUD = 1 / 0.28
DOORS = ("FrontLeft", "FrontRight", "RearLeft", "RearRight")
SRC = sys.argv[1]
VIEW = sys.argv[2] if len(sys.argv) > 2 else None

# أقصى عدد مثلثات لكل خانة في النسخة القريبة، ونسخة الشارع
NEAR = {"Paint": 13000, "Dark": 5200, "Glass": 900, "Chrome": 5600, "Head": 1500, "Tail": 1100, "Amber": 260, "Turn": 150}
DOOR = {"Paint": 1900, "Dark": 900, "Glass": 260, "Chrome": 420, "Amber": 60}
FAR = {"Paint": 3000, "Dark": 900, "Glass": 420, "Chrome": 620, "Head": 260, "Tail": 260, "Amber": 60}
# أكبر انحراف مسموح (stud)، وأصغر قطعة تبقى في نسخة الشارع
NEAR_WORST = {"Tail": 0.06, "Head": 0.06, "Dark": 0.06}
FAR_WORST = {"Paint": 0.1, "Dark": 0.2, "Glass": 0.12, "Chrome": 0.12, "Head": 0.15, "Tail": 0.15, "Amber": 0.15}
FAR_CRUMB = {"Paint": 0.5, "Dark": 0.9, "Chrome": 0.6, "Glass": 0.8}


def geometries(path):
    scene = trimesh.load(path)
    for node in scene.graph.nodes_geometry:
        matrix, name = scene.graph[node]
        mesh = scene.geometry[name].copy()
        mesh.apply_transform(matrix)
        yield node, np.asarray(mesh.vertices, float), np.asarray(mesh.faces, int), mesh


class Car:
    def __init__(self, axes, scale, ground, middle):
        self.axes, self.scale = np.array(axes, float), np.array(scale, float)
        self.ground, self.middle = ground, middle
        self.slots = {}

    def place(self, v):
        p = v @ self.axes.T
        return (p - [0, self.ground, self.middle]) * self.scale

    def add(self, slot, v, f):
        if len(f):
            self.slots.setdefault(slot, []).append((v, f))

    def split(self, slot, v, f, edge, parts=True):
        """يوزع قطع الأبواب على الأبواب الأربعة حسب الجهة وحد الباب الأمامي."""
        v, f = ml.weld(v, f)
        groups = ml.components(v, f) if parts else [np.arange(len(f))]
        for group in groups:
            c = v[f[group]].reshape(-1, 3)
            middle = (c.min(0) + c.max(0)) / 2
            if c[:, 2].max() - edge > 0.7 and edge - c[:, 2].min() > 0.7:
                self.add(slot, *ml.compact(v, f[group]))  # إطار يمر على البابين، فيثبت مع الهيكل
                continue
            door = ("Front" if middle[2] < edge else "Rear") + ("Left" if middle[0] < 0 else "Right")
            self.add(f"{slot}.{door}", *ml.compact(v, f[group]))


def sedan():
    car = Car([[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [1.0 * 1.03 * STUD, 1.03 * STUD, 1.03 * STUD], 0.0437, -0.061)
    slots = [
        (r"bumper_front|fender_front|trunk_front|fender_back_02|top01|fender01|bumper_back_03|trunk_back", "Paint"),
        (r"front_glass|back_glass", "Glass"),
        (r"light_front_0[1478]|light_back_08", "Head"),
        (r"light_back_(02|05|07|10)", "Tail"),
        (r"light_front_02", "Amber"),
        (r"chrome|grill_04|muffers|light_back_04", "Chrome"),
        (r"sat01|wipes|plastic|grill_0[12]|bumper_back_01|light_front_05", "Dark"),
    ]
    edge = 0.2 * STUD
    for name, v, f, _ in geometries(f"{SRC}/fusion_13/body.dae"):
        v = car.place(v)
        if name.startswith("doors01"):
            car.split("Paint", v, f, edge)
        elif name.startswith("glass_doors"):
            car.split("Glass", v, f, edge)
        elif name.startswith("doors_chrome"):
            car.split("Chrome", v, f, edge)
        elif name.startswith("mirror"):
            slot = "Paint" if "_05" in name else ("Amber" if "_04" in name or "_01" in name else "Chrome")
            car.split(slot, v, f, 1e9, parts=True)
        else:
            car.add(next(s for pattern, s in slots if re.search(pattern, name)), v, f)
    wheel = {"Tire": [], "Rim": []}
    for name, v, f, _ in geometries(f"{SRC}/fusion_13/wheel.dae"):
        if name.endswith("mesh_4"):
            continue  # شعار الشركة
        wheel["Tire" if name.endswith("-mesh") else "Rim"].append((v * 0.01, f))
    return car, wheel, 1


def pickup():
    car = Car([[0, -1, 0], [0, 0, 1], [-1, 0, 0]], [0.95 * STUD] * 3, -0.48, 0.0)
    skip = r"Logo_|Boost|eco-|^back-|Mirror_lamp|lamps-|lamp01|bump_reshotki|gum01|Dvornik_.*_2|black-"
    slots = [
        (r"Stop_red|glass_red", "Tail"),
        (r"Stop_ref|Headlight-|prot_glass|prot_crome|glass-|glass_clear", "Head"),
        (r"^Winscreen-|back_window|roof_window", "Glass"),
        (r"crome|Radiator|reshotka|ex_pipes|podnojka02|Platinum", "Chrome"),
        (r"^(Roof|Hood|face_part01|Fenders|Trunk-|Trunk_door-|trunk_part|bump_crome|krishka|bump_paint|obod|Trunk_door_ruchka)", "Paint"),
    ]
    edge = 0.0
    for name, v, f, _ in geometries(f"{SRC}/f150_14/body.dae"):
        v = car.place(v)
        if re.search(skip, name):
            continue
        if name.startswith("Platinum"):
            car.add("Chrome", *plain_panel(v, f))
        elif name.startswith(("Doors_part01", "Ruchki_dark")):
            car.split("Paint", v, f, edge)
        elif name.startswith(("Ruchki-", "doors_rims")):
            car.split("Chrome", v, f, edge)
        elif name.startswith("Windows-"):
            car.split("Glass", v, f, edge)
        elif name.startswith(("doors_dark", "Windows_GUM", "dark03", "Windows_Rims")):
            car.split("Dark", v, f, edge)
        elif name.startswith("Mirror_glass"):
            car.split("Amber", v, f, 1e9)
        elif name.startswith(("Mirror01", "Mirror_ref")):
            car.split("Dark", v, f, 1e9)
        elif name.startswith(("Mirrors", "mirrors_crome")):
            car.split("Chrome", v, f, 1e9)
        else:
            car.add(next((s for pattern, s in slots if re.search(pattern, name)), "Dark"), v, f)
    wheel = {"Tire": [], "Rim": []}
    for name, v, f, _ in geometries(f"{SRC}/f150_14/wheel.dae"):
        v = np.c_[v[:, 1], -v[:, 0], v[:, 2]]  # المحور كان على Y
        wheel["Tire" if name.endswith("-mesh") else "Rim"].append((v, f))
    return car, wheel, 1


def plain_panel(v, f):
    """لوح الباب الخلفي بدون الكتابة البارزة: نفس الانحناء بسطح نظيف."""
    lo, hi = v.min(0), v.max(0)
    points = v[f].mean(1)
    ys = np.linspace(lo[1], hi[1], 13)
    profile = []
    for a, b in zip(ys[:-1], ys[1:]):
        z = points[(points[:, 1] >= a) & (points[:, 1] <= b), 2]
        profile.append(np.median(z) if len(z) else np.nan)
    profile = np.array(profile)
    good = ~np.isnan(profile)
    mid = (ys[:-1] + ys[1:]) / 2
    z = np.interp(ys, mid[good], profile[good])
    xs = np.linspace(lo[0], hi[0], 25)
    bend = 0.012 * (xs / hi[0]) ** 2 * STUD
    grid = np.array([[x, y, zz - k + 0.02] for y, zz in zip(ys, z) for x, k in zip(xs, bend)])
    n = len(xs)
    faces = []
    for r in range(len(ys) - 1):
        for c in range(n - 1):
            a = r * n + c
            faces += [[a, a + 1, a + n + 1], [a, a + n + 1, a + n]]
    return grid, np.array(faces)


def suv():
    from PIL import Image

    car = Car([[0, 0, -1], [0, 1, 0], [1, 0, 0]], [1.05 * STUD] * 3, 0.0, -0.05)
    _, raw, faces, mesh = next(iter(geometries(f"{SRC}/lexus/lexus.dae")))
    image = np.asarray(Image.open(f"{SRC}/lexus/lexus.jpg").convert("RGB")).astype(int)
    size = image.shape[0]
    uv = mesh.visual.uv[mesh.faces].mean(1)
    pixel = image[
        np.clip(((1 - uv[:, 1]) % 1 * size).astype(int), 0, size - 1),
        np.clip((uv[:, 0] % 1 * size).astype(int), 0, size - 1),
    ]
    metres = raw @ car.axes.T
    key = np.round(metres, 5)
    _, inverse = np.unique(key, axis=0, return_inverse=True)
    f = inverse.reshape(-1)[faces]
    v = np.zeros((inverse.max() + 1, 3))
    v[inverse.reshape(-1)] = metres
    placed = (v - [0, 0, car.middle]) * car.scale
    for group in sorted(ml.components(v, f), key=len, reverse=True):
        p = v[f[group]].reshape(-1, 3)
        lo, hi = p.min(0), p.max(0)
        c, d = (lo + hi) / 2, hi - lo
        if np.linalg.norm(d) < 0.03:
            continue
        color = np.median(pixel[group], 0)
        side = "Left" if c[0] < 0 else "Right"
        near = abs(c[0]) > 0.6
        if len(group) == 150 and d[1] > 0.65:
            continue  # العجلات الأصلية بدون تفاصيل
        if abs(c[0] - 0.01) < 0.04 and (
            (c[2] < -2.38 and c[1] > 0.6 and max(d) < 0.2) or (c[2] > 2.2 and 0.95 < c[1] < 1.1 and max(d) < 0.15)
        ):
            continue  # شعارات
        red = (pixel[group][:, 0] - pixel[group][:, 1] > 45) & (c[2] > 1)
        if red.any() and not red.all():
            car.add("Tail", *ml.compact(placed, f[group[red]]))
            group = group[~red]
        elif red.all():
            car.add("Tail", *ml.compact(placed, f[group]))
            continue
        black = (pixel[group].max(1) < 150) & (c[2] > 1.4) & (c[1] > 1.1)
        if black.any() and not black.all():
            car.add("Glass", *ml.compact(placed, f[group[black]]))  # الزجاج الخلفي
            group = group[~black]
        piece = ml.compact(placed, f[group])
        slot = "Paint"
        if color[2] - color[0] > 25:
            slot = "Head"
        elif color.max() < 130:
            slot = "Glass"
            if near and c[2] < 1.1:
                slot += "." + ("Front" if c[2] < 0.15 else "Rear") + side
        elif len(group) > 10000 or (c[1] < 0.42 and (c[2] > 1.6 or abs(c[2]) < 1)):
            slot = "Dark"
        elif max(d) < 0.09 or (near and 0.38 < c[1] < 0.56 and c[2] > 2):
            slot = "Tail" if c[2] > 2 else "Dark"
        elif near and c[1] > 0.99 and -0.8 < c[2] < -0.5 and d[2] < 0.3 and lo[1] > 0.98:
            slot = ("Chrome" if d[2] < 0.09 else "Paint") + ".Front" + side  # المرايا
        elif near and 0.9 < c[1] < 1.03 and max(d) < 0.3 and c[2] < 1.3:
            slot = "Chrome." + ("Front" if c[2] < 0.5 else "Rear") + side  # المقابض
        elif near and 0.9 < d[2] < 1.2 and d[1] > 0.8:
            slot = "Paint." + ("Front" if c[2] < 0.1 else "Rear") + side
        elif c[2] < -2.05 and abs(c[0]) < 0.3 and c[1] < 0.85:
            thin = d[1] < 0.07 and d[0] > 0.2
            slot = "Chrome" if thin or (len(group) == 1036) else ("Paint" if len(group) == 976 else "Dark")
        elif c[2] < -1.8 and c[1] < 0.6 and len(group) < 900:
            slot = "Head" if len(group) == 196 else "Dark"
        elif near and c[1] > 1.0 and len(group) < 440:
            slot = "Chrome" if len(group) in (290, 346) else "Dark"
        elif len(group) in (536, 288, 224, 128, 160):
            slot = "Dark"
        elif len(group) == 532:
            slot = "Chrome"
        car.add(slot, *piece)
    wheel = {"Tire": [], "Rim": []}
    for name, v, f, _ in geometries(f"{SRC}/mkz_17/wheel.dae"):
        if name.endswith("mesh_2"):
            continue  # شعار
        v = v * [-0.01, 0.01, 0.01]
        wheel["Tire" if name.endswith("mesh_6") else "Rim"].append((v, f[:, ::-1]))
    return car, wheel, 1


def sport():
    car = Car([[-1, 0, 0], [0, 1, 0], [0, 0, -1]], [0.93 * STUD, 1.2 * STUD, 1.07 * STUD], 0.0, -0.24)
    materials = {"Paint 1 Carmine": "Paint", "Glass": "Glass", "Mirror": "Chrome"}
    names = [
        (r"Headlights", "Head"),
        (r"Taillights$", "Tail"),
        (r"Turnsignals", "Amber"),
    ]
    wheel = {"Tire": [], "Rim": []}
    for name, v, f, mesh in geometries(f"{SRC}/CarConcept.glb"):
        material = mesh.visual.material.name
        if re.match(r"WheelRearL(Rim|BrakeDisc|BrakePad)|94_", name):
            p = v @ car.axes.T
            wheel["Tire" if name.startswith("94") else "Rim"].append((p, f))
            continue
        if re.match(r"\d|Wheel|License|Engine|Interior(?!RearPanels|RearHatch)|Axles", name):
            continue
        slot = next((s for pattern, s in names if re.search(pattern, name)), materials.get(material, "Dark"))
        p = car.place(v)
        door = re.match(r"BodyDoor([LR])", name)
        if door:
            slot += ".Front" + ("Left" if door[1] == "L" else "Right")
        car.add(slot, p, f)
    return car, wheel, -1


CARS = {"naseem": sedan, "saqr": suv, "wanet": pickup, "barq": sport}


def turn_signals(slots):
    """يفصل أربع إشارات لف: من الأصفر إن وجد، وإلا من طرف الكشاف أو الاسطب."""
    slots = dict(slots)
    amber = slots.pop("Amber", (np.zeros((0, 3)), np.zeros((0, 3), int)))
    for end, source in (("Front", "Head"), ("Rear", "Tail")):
        for side, sign in (("Left", -1), ("Right", 1)):

            def here(v, f):
                c = v[f].mean(1) if len(f) else np.zeros((0, 3))
                return (c[:, 0] * sign > 0) & ((c[:, 2] < 0) == (end == "Front")), np.abs(c[:, 0])

            v, f = amber
            mask, _ = here(v, f)
            if mask.sum() < 8:
                v, f = slots[source]
                mask, x = here(v, f)
                low, high = x[mask].min(), x[mask].max()
                mask &= x > high - 0.3 * (high - low)
                slots[source] = ml.compact(v, f[~mask])
            slots[f"Turn{end}{side}"] = ml.compact(v, f[mask])
    return slots


def wheel_shapes(raw, outward, near):
    """المحور على X، ووجه العجلة الخارجي جهة ‎+X، ونصف قطر الكفر 1."""
    tire = ml.join(raw["Tire"])[0]
    lo, hi = tire.min(0), tire.max(0)
    center = (lo + hi) / 2
    radius = (hi[1] - lo[1]) / 2
    shapes = {}
    budget = {"Tire": 1300, "Rim": 3600} if near else {"Tire": 190, "Rim": 420}
    for key, pieces in raw.items():
        v, f = ml.join(pieces)
        v = (v - center) / radius
        s = ml.Shape.reduced(v, f, budget[key], 45, *((0.02, 0.05) if near else (0.06, 0.08)))
        shapes[key] = s.transformed(np.diag([outward, 1, 1]) if outward > 0 else np.diag([-1, 1, -1]))
    return shapes, float((hi[0] - lo[0]) / 2 / radius)


# عين السائق والركاب: ارتفاع وبعد عن منتصف السيارة (stud)
EYES = {"naseem": (3.9, -0.4), "saqr": (4.2, -0.4), "wanet": (4.6, -1.7), "barq": (3.7, 0.6)}


def outside(slots, close):
    """قناع المثلثات الظاهرة. القريبة نشوفها من المقصورة ومن خلال الزجاج، والبعيدة زجاجها معتم."""
    names = list(slots)
    v, f = ml.join([slots[n] for n in names])
    opaque = np.concatenate(
        [np.full(len(slots[n][1]), not (close and (n.startswith("Glass") or "." in n))) for n in names]
    )
    eyes = []
    if close:
        y, z = EYES[NOW[0]]
        eyes = [np.array([x, yy, zz]) for x in (-1.3, 1.3) for yy, zz in ((y, z), (y - 0.8, z + 3))]
    mask = visible.seen(v, f, opaque, visible.around(), eyes)
    edges = np.cumsum([0] + [len(slots[n][1]) for n in names])
    return {n: mask[a:b] for n, a, b in zip(names, edges[:-1], edges[1:])}


NOW = [""]
MOVED = {}


def front_z(paint, x, y, rear=False):
    """أبعد نقطة للأمام (أو للخلف) عند موضع معين، لوضع الشعار على السطح."""
    a, b, c = paint[:, 0], paint[:, 1], paint[:, 2]
    p = np.array([x, y])
    v0, v1, v2 = b[:, :2] - a[:, :2], c[:, :2] - a[:, :2], p - a[:, :2]
    det = v0[:, 0] * v1[:, 1] - v1[:, 0] * v0[:, 1]
    flat = np.abs(det) < 1e-9
    det[flat] = 1
    u = (v2[:, 0] * v1[:, 1] - v1[:, 0] * v2[:, 1]) / det
    w = (v0[:, 0] * v2[:, 1] - v2[:, 0] * v0[:, 1]) / det
    hit = ~flat & (u >= -1e-6) & (w >= -1e-6) & (u + w <= 1 + 1e-6)
    z = a[hit, 2] + u[hit] * (b - a)[hit, 2] + w[hit] * (c - a)[hit, 2]
    return (z.max() if rear else z.min()) if len(z) else None


# ارتفاع الشعار وقطره: أمام ثم خلف (stud)
BADGE = {
    "naseem": ((2.95, 0.27), (3.55, 0.27)),
    "saqr": ((2.7, 0.42), (3.95, 0.3)),
    "wanet": ((2.86, 0.46), (3.05, 0.4)),
    "barq": ((2.2, 0.26), (2.75, 0.28)),
}


# ارتفاع اللوحة: أمام ثم خلف
PLATE = {"naseem": (1.62, 2.35), "saqr": (1.3, 2.75), "wanet": (1.95, 1.75), "barq": (1.35, 1.9)}


def main(only=None):
    report = {}
    for name, build in CARS.items():
        if only and name not in only:
            continue
        NOW[0] = name
        car, wheel, outward = build()
        # منتصف السيارة عند z = 0، والهوائي ما يحسب من طولها
        ends = np.concatenate([v[:, 2] for slot in ("Paint", "Dark") for v, _ in car.slots[slot]])
        shift = (ends.min() + ends.max()) / 2
        for pieces in car.slots.values():
            for v, _ in pieces:
                v[:, 2] -= shift
        MOVED[name] = shift
        solid = np.concatenate([v[f] for slot in car.slots for v, f in car.slots[slot] if not slot.startswith("Glass")])
        for rear, y in enumerate(PLATE[name]):
            hits = [front_z(solid, x, y + dy, rear == 1) for x in (-0.8, 0, 0.8) for dy in (-0.25, 0, 0.25)]
            hits = [h for h in hits if h is not None]
            print("   plate", "rear" if rear else "front", y, round(max(hits) if rear else min(hits), 2))
        badges = []
        for rear, (y, r) in enumerate(BADGE[name]):
            zs = [front_z(solid, x, y + dy, rear == 1) for x, dy in ((0, 0), (0, -r * 0.6), (0, r * 0.6), (r * 0.6, 0), (-r * 0.6, 0))]
            zs = [z for z in zs if z is not None]
            z = max(zs) if rear else min(zs)
            lo_z, hi_z = (front_z(solid, 0, y - r * 0.6, rear == 1), front_z(solid, 0, y + r * 0.6, rear == 1))
            tilt = np.arctan2(hi_z - lo_z, r * 1.2) if lo_z is not None and hi_z is not None else 0
            tilt = float(np.clip(tilt, -0.6, 0.6))
            badges.append(emblems.badge(name, r, y, z, tilt, rear == 1))
        near, far = {}, {}
        slots = {slot: ml.weld(*ml.join(pieces)) for slot, pieces in car.slots.items()}
        v, f = slots["Head"]
        behind = v[f].mean(1)[:, 2] > 0  # أنوار الرجوع البيضاء ما تولع مع الكشافات
        slots["Chrome"] = ml.join([slots[n] for n in ("Chrome",) if n in slots] + [ml.compact(v, f[behind])])
        slots["Head"] = ml.compact(v, f[~behind])
        slots = {n: s for n, s in slots.items() if len(s[1])}
        split = turn_signals(slots)
        for close, slots, keep in (
            (True, split, outside(split, True)),
            (False, slots, outside(slots, False)),
        ):
            groups = {}
            for slot, (v, f) in slots.items():
                key = slot if close else slot.split(".")[0]
                groups.setdefault(key, []).append(ml.compact(v, f[keep[slot]]))
            for key, pieces in groups.items():
                v, f = ml.join(pieces)
                kind = "Turn" if key.startswith("Turn") else key.split(".")[0]
                raw = sum(len(slots[n][1]) for n in slots if (n if close else n.split(".")[0]) == key)
                if len(f) == 0:
                    continue
                if close:
                    near[key] = ml.Shape.reduced(v, f, (DOOR if "." in key else NEAR)[kind], worst=NEAR_WORST.get(kind, 0.05), bend=0.4 if kind == "Paint" else 0.12)
                else:
                    v, f = ml.without_crumbs(v, f, FAR_CRUMB.get(kind, 0.3))
                    if len(f):
                        far[key] = ml.Shape.reduced(v, f, FAR[kind], 45, worst=FAR_WORST[kind], bend=0.3 if kind == "Paint" else 0.12)
                made = (near if close else far).get(key)
                print("  ", "near" if close else "far", key, "raw", raw, "seen", len(f), "made", made and len(made.f))
        for index, slot in enumerate(("Chrome", "Dark")):
            badge = ml.Shape(*ml.join([b[index] for b in badges]), crease=30)
            small = ml.Shape.reduced(*ml.join([b[index] for b in badges]), 260, 30, worst=0.03, bend=0.01)
            near[slot] = ml.Shape.merge([near[slot], badge]) if slot in near else badge
            far[slot] = ml.Shape.merge([far[slot], small]) if slot in far else small
        wheels, half = wheel_shapes(wheel, outward, True)
        small, _ = wheel_shapes(wheel, outward, False)
        near |= {f"Wheel.{k}": s for k, s in wheels.items()}
        far |= {f"Wheel.{k}": s for k, s in small.items()}
        everything = np.concatenate([s.v for k, s in near.items() if not k.startswith("Wheel")])
        body = np.concatenate([s.v for k, s in near.items() if k in ("Paint", "Dark")])
        lo, hi = everything.min(0), everything.max(0)
        print(
            name,
            "size",
            np.round(hi - lo, 2),
            "body width",
            round(float(np.ptp(body[:, 0])), 2),
            "z",
            np.round([lo[2], hi[2]], 2),
            "tris",
            sum(len(s.f) for s in near.values()),
            sum(len(s.f) for s in far.values()),
            "tire half width/radius",
            round(half, 3),
        )
        describe(name, near, float(np.ptp(body[:, 0])), 2 * half)
        report[name] = (near, far)
        if "--dry" not in sys.argv:
            note = f"نموذج {name} (المصدر والرخصة في docs/LICENSES.md)"
            print("   files", ml.write(OUT, name, near, note), ml.write(OUT, f"{name}Far", far, note + "، نسخة الشارع"))
        if VIEW:
            preview(name, near, far)


LOOK = {
    "Paint": ((0.86, 0.86, 0.85), 0.35, 0.25, 1),
    "Dark": ((0.012, 0.012, 0.014), 0, 0.6, 1),
    "Glass": ((0.02, 0.03, 0.035), 0.3, 0.05, 0.72),
    "Chrome": ((0.75, 0.76, 0.78), 1, 0.18, 1),
    "Head": ((0.85, 0.88, 0.92), 0.6, 0.1, 1),
    "Tail": ((0.45, 0.01, 0.01), 0.2, 0.15, 1),
    "Amber": ((0.7, 0.3, 0.02), 0.2, 0.2, 1),
    "Tire": ((0.015, 0.015, 0.016), 0, 0.9, 1),
    "Rim": ((0.55, 0.56, 0.58), 0.9, 0.3, 1),
}
AXLES = {
    "naseem": (1.03 * STUD * 0.345, 1.486, 1.3641, 0.79),
    "saqr": (1.05 * STUD * 0.375, 1.42, 1.31, 0.81),
    "wanet": (0.95 * STUD * 0.405, 1.96, 1.666, 0.86),
    "barq": (1.44, 1.49, 1.31, 0.985),
}


def describe(name, near, width, tire):
    """الأرقام اللي تنكتب في VehicleConfig.body: كلها بالـstud ومن منتصف السيارة."""
    scale = {"naseem": 1.03, "saqr": 1.05, "wanet": 0.95, "barq": 1.07}[name] * STUD
    r, front, rear, side = AXLES[name]
    middle = {"naseem": -0.061, "saqr": -0.05, "wanet": 0.0, "barq": -0.24}[name]
    zs = [(z - middle) * scale - MOVED[name] for z in (-front, rear)]
    if name == "barq":
        zs = [(z + 0.24) * scale - MOVED[name] for z in (-1.49, 1.31)]
    paint, dark = near["Paint"], near["Dark"]
    points = np.concatenate([paint.v, dark.v])
    middle_roof = points[(np.abs(points[:, 0]) < 1) & (np.abs(points[:, 2]) < 3)]
    window, glass = near["Glass.FrontLeft"], near["Glass"]
    front = glass.v[glass.v[:, 2] < 0]
    back = glass.v[glass.v[:, 2] > 0]
    print(
        "   spec length %.2f width %.2f wheel r %.2f axle front %.2f rear %.2f track %.2f tire %.2f"
        % (np.ptp(points[:, 2]), width, r, *zs, 2 * side * (scale if name != "barq" else 0.93 * STUD), tire * r)
    )
    print(
        "   sill %.2f window x %.2f..%.2f z %.2f..%.2f windshield base z %.2f y %.2f top z %.2f roof %.2f rear glass z %.2f..%.2f y %.2f..%.2f"
        % (
            window.v[:, 1].min(), window.v[:, 0].min(), window.v[:, 0].max(), window.v[:, 2].min(), window.v[:, 2].max(),
            front[:, 2].min(), front[:, 1].min(), front[front[:, 1].argmax(), 2],
            middle_roof[:, 1].max(),
            back[:, 2].min(), back[:, 2].max(), back[:, 1].min(), back[:, 1].max(),
        )
    )
    for slot, s in near.items():
        if "." in slot:
            print("     ", slot, len(s.f), np.round(np.r_[s.bounds], 2))


def preview(name, near, far):
    for kind, shapes in (("", near), ("_far", far)):
        body = {k: s for k, s in shapes.items() if not k.startswith("Wheel")}
        r, front, rear, side = AXLES[name]
        # مواضع العجلات للمعاينة فقط
        scale = {"naseem": 1.03, "saqr": 1.05, "wanet": 0.95, "barq": 1.07}[name] * STUD
        middle = {"naseem": -0.061, "saqr": -0.05, "wanet": 0.0, "barq": 0.0}[name]
        across = scale if name != "barq" else 0.93 * STUD
        zs = (-front, rear)
        if name == "barq":
            zs = (-(1.49 - 0.24), 1.31 + 0.24)
        for i, z in enumerate(zs):
            for s in (-1, 1):
                for part in ("Tire", "Rim"):
                    m = np.diag([r * s, r, r * s])
                    body[f"{part}.{i}{s}"] = shapes[f"Wheel.{part}"].transformed(
                        m, (s * side * across, r, (z - middle) * scale - MOVED[name])
                    )
        ml.glb(os.path.join(VIEW, f"car_{name}{kind}.glb"), body, lambda k: LOOK["Amber" if k.startswith("Turn") else k.split(".")[0]])


if __name__ == "__main__":
    main([a for a in sys.argv[3:] if not a.startswith("--")] or None)
