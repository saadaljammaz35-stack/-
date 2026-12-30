#!/usr/bin/env python3
"""يحوّل assets/MapSource/AlHazm-XZ.json إلى وحدات Luau للعبة.

- مواقع الطرق (X,Z) تُنقل كما هي من المصدر: لا إزاحة ولا تبسيط ولا شبكة عشوائية.
- العرض والارتفاع والمباني غير موجودة في المصدر، وهي قيم تصميمية تُحسب هنا.

Usage: python3 tools/map/build_map.py      (needs: shapely>=2.1, networkx)
"""
import collections
import json
import math
import random
from pathlib import Path

import shapely
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union
from shapely.prepared import prep
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
SRC = json.loads((ROOT / "assets/MapSource/AlHazm-XZ.json").read_text())
S = 1 / 0.28  # studs per metre: Roblox's own 1 stud = 0.28 m, so the map is true 1:1
ROADS = SRC["roads"]
BOUNDARY = Polygon(SRC["boundary"])
SIDEWALK = 2.5
random.seed(24546)

# ------------------------------------------------------------------ widths (design values, metres)
NOMINAL = {
    ("trunk", 1): 12.6, ("primary", 1): 11.0, ("secondary", 1): 8.6, ("secondary", 0): 7.2,
    ("tertiary", 1): 10.4, ("tertiary", 0): 12.0, ("residential", 1): 9.0, ("residential", 0): 11.0,
    ("living_street", 0): 8.0, ("service", 0): 6.0, ("service", 1): 5.5, ("trunk_link", 1): 6.5,
    ("secondary_link", 1): 6.5, ("tertiary_link", 1): 6.0, ("tertiary_link", 0): 7.0,
}


def oneway(r):
    return 1 if r.get("oneway") == "yes" else 0


def seg_iter(r):
    return zip(r["xz"], r["xz"][1:])


LINES = [LineString(r["xz"]) for r in ROADS]
TREE = STRtree(LINES)


def spacing(i):
    """Distances to parallel neighbours, so twin carriageways never share asphalt."""
    out = []
    for a, b in seg_iter(ROADS[i]):
        length = math.dist(a, b)
        if length < 12:
            continue
        ux, uz = (b[0] - a[0]) / length, (b[1] - a[1]) / length
        for t in (0.25, 0.5, 0.75):
            m = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
            probe = LineString([(m[0] - uz * 20, m[1] + ux * 20), (m[0] + uz * 20, m[1] - ux * 20)])
            for j in TREE.query(probe):
                if j == i:
                    continue
                hit = probe.intersection(LINES[j])
                if hit.is_empty or hit.geom_type != "Point":
                    continue
                dist = hit.distance(Point(m))
                if dist < 4.5:
                    continue  # merging area
                near = min(seg_iter(ROADS[j]), key=lambda s: LineString(s).distance(hit))
                ln = math.dist(*near)
                dot = abs(((near[1][0] - near[0][0]) * ux + (near[1][1] - near[0][1]) * uz) / ln)
                if dot > 0.95:
                    out.append((dist, j))
    return out


WIDTH = []
for r in ROADS:
    w = NOMINAL.get((r["highway"], oneway(r)), 8.0)
    if r.get("service") == "alley":
        w = 4.5
    elif r.get("service") == "parking_aisle":
        w = 6.0
    WIDTH.append(w)
for i in range(len(ROADS)):
    near = spacing(i)
    if near:
        near.sort()
        dist, j = near[len(near) // 10]
        room = dist - 1.0
        if WIDTH[i] / 2 + WIDTH[j] / 2 > room:
            scale = room / (WIDTH[i] / 2 + WIDTH[j] / 2)
            WIDTH[i] = max(4.5, round(WIDTH[i] * scale, 2))
            WIDTH[j] = max(4.5, round(WIDTH[j] * scale, 2))

# ------------------------------------------------------------------ elevation (design values, metres)
TUNNEL_DEPTH, RAMP = 6.2, 0.075


def cumulative(xz):
    s = [0.0]
    for a, b in zip(xz, xz[1:]):
        s.append(s[-1] + math.dist(a, b))
    return s


def with_profile(xz, profile_s, fn):
    """Insert collinear points at given distances so the vertical profile has vertices to bend at."""
    s = cumulative(xz)
    marks = sorted(set([round(v, 4) for v in s] + [round(v, 4) for v in profile_s if 0.01 < v < s[-1] - 0.01]))
    pts, ys = [], []
    k = 0
    for m in marks:
        while k < len(s) - 2 and m > s[k + 1] + 1e-6:
            k += 1
        exact = next((idx for idx, v in enumerate(s) if abs(v - m) < 2e-4), None)
        if exact is not None:
            pts.append(list(xz[exact]))
        else:
            t = (m - s[k]) / (s[k + 1] - s[k])
            pts.append([round(xz[k][0] + (xz[k + 1][0] - xz[k][0]) * t, 3), round(xz[k][1] + (xz[k + 1][1] - xz[k][1]) * t, 3)])
        ys.append(round(fn(m), 3))
    return pts, ys


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


GEOM = [(list(r["xz"]), [0.0] * len(r["xz"])) for r in ROADS]
RAMP_LEN = TUNNEL_DEPTH / RAMP * 1.25
steps = [RAMP_LEN * k / 8 for k in range(9)]


def set_profile(i, marks, fn):
    GEOM[i] = with_profile(ROADS[i]["xz"], marks, fn)


by_way = {}
for idx, r in enumerate(ROADS):
    by_way.setdefault(r["osm_way"], []).append(idx)
T1, T2, BR, BR_LINK = by_way[299832950][0], by_way[157620747][0], by_way[1466372234][0], by_way[1575364475][0]
ends = {tuple(r["xz"][0]): [] for r in ROADS}
IN_TRUNK = next(i for i, r in enumerate(ROADS) if r["xz"][-1] == ROADS[T1]["xz"][0] and r["highway"] == "trunk")
OUT_TRUNK = next(i for i, r in enumerate(ROADS) if r["xz"][0] == ROADS[T1]["xz"][-1] and r["highway"] == "trunk")
RAMP_UP = next(i for i, r in enumerate(ROADS) if r["xz"][-1] == ROADS[BR_LINK]["xz"][0])
total_in = cumulative(ROADS[IN_TRUNK]["xz"])[-1]
set_profile(T1, [], lambda s: -TUNNEL_DEPTH)
set_profile(T2, [], lambda s: -TUNNEL_DEPTH)
set_profile(IN_TRUNK, steps + [total_in - v for v in steps],
            lambda s: -TUNNEL_DEPTH * max(smooth(1 - s / RAMP_LEN), smooth(1 - (total_in - s) / RAMP_LEN)))
set_profile(OUT_TRUNK, steps, lambda s: -TUNNEL_DEPTH * smooth(1 - s / RAMP_LEN))
BRIDGE_H, BRIDGE_RAMP = 11.5, 240.0
set_profile(BR, [BRIDGE_RAMP * k / 12 for k in range(13)], lambda s: BRIDGE_H * smooth(s / BRIDGE_RAMP))
up_len = cumulative(ROADS[RAMP_UP]["xz"])[-1]
set_profile(RAMP_UP, [up_len * k / 8 for k in range(9)], lambda s: 6.2 * smooth(s / up_len))
set_profile(BR_LINK, [], lambda s: 6.2)

# ------------------------------------------------------------------ fictional access road to the base
# خارج حدود الحي الحقيقي بالكامل. يبدأ من نهاية شارع حمزة المقصوص عند الحد الشمالي الغربي.
border = BOUNDARY.exterior
exits = []
for i, r in enumerate(ROADS):
    if r["highway"] == "secondary":
        for e in (0, -1):
            p = Point(r["xz"][e])
            if p.distance(border) < 0.6 and p.y < -1200 and abs(p.x) < 200:
                exits.append((i, e, r["xz"][e]))
print("fictional base road starts at", exits)
heads = [e[2] for e in exits]
sx, sz = sum(p[0] for p in heads) / len(heads), sum(p[1] for p in heads) / len(heads)
BASE_CENTER = (-640.0, -2010.0)
curve = []
p0, p1, p2, p3 = (sx, sz), (sx - 95, sz - 190), (-250, -1930), (BASE_CENTER[0] + 62, BASE_CENTER[1])
for k in range(17):
    t = k / 16
    u = 1 - t
    curve.append([round(sum(c * q[a] for c, q in zip((u**3, 3 * u * u * t, 3 * u * t * t, t**3), (p0, p1, p2, p3))), 3) for a in (0, 1)])

EXTRA = [{"highway": "tertiary", "name": "طريق درع الصحراء (خيالي)", "xz": curve, "layer": "road", "fictional": True}]
for i, e, p in exits:
    # Short tapers joining each real carriageway end to the fictional road.
    EXTRA.append({"highway": "secondary_link", "name": "وصلة طريق الدرع (خيالية)", "layer": "road", "fictional": True,
                  "oneway": "yes", "xz": [p, curve[1]] if e == -1 else [curve[1], p]})
for r in EXTRA:
    WIDTH.append(12.0 if r["highway"] == "tertiary" else 6.5)
    GEOM.append((r["xz"], [0.0] * len(r["xz"])))
ALL = ROADS + EXTRA


# ------------------------------------------------------------------ polygons
def road_poly(i, extra=0.0):
    return LineString(ALL[i]["xz"]).buffer(WIDTH[i] / 2 + extra, cap_style="round", join_style="round", quad_segs=6)


ASPHALT = [road_poly(i) for i in range(len(ALL))]
GROUND_ASPHALT = unary_union([p for i, p in enumerate(ASPHALT) if i not in (T1, T2, BR, BR_LINK)])
FOOTPRINT = unary_union([road_poly(i, SIDEWALK + 0.4) for i in range(len(ALL))])

# ------------------------------------------------------------------ sidewalks, clipped so they never cross asphalt
NO_SIDEWALK = {"service", "trunk_link", "secondary_link", "tertiary_link"}
strips = []
for i, r in enumerate(ALL):
    if r["highway"] in NO_SIDEWALK or i in (T1, T2, BR, BR_LINK) or r.get("name") == "BRT 12" or r.get("oneway") == "no":
        continue
    xz, ys = GEOM[i]
    walk = SIDEWALK if r["highway"] != "living_street" else 1.6
    for k, (a, b) in enumerate(zip(xz, xz[1:])):
        if ys[k] != 0 or ys[k + 1] != 0:
            continue
        length = math.dist(a, b)
        if length < 1.5:
            continue
        ux, uz = (b[0] - a[0]) / length, (b[1] - a[1]) / length
        for side in (-1, 1):
            off = side * (WIDTH[i] / 2 + walk / 2 + 0.02)
            line = LineString([(a[0] - uz * off, a[1] + ux * off), (b[0] - uz * off, b[1] + ux * off)])
            near = GROUND_ASPHALT.intersection(line.buffer(walk))
            rest = line.difference(near.buffer(walk / 2 - 0.05)) if not near.is_empty else line
            for piece in getattr(rest, "geoms", [rest]):
                if piece.length >= 2.0:
                    (x1, z1), (x2, z2) = piece.coords[0], piece.coords[-1]
                    strips.append((x1, z1, x2, z2, walk))
# Drop strips that lie on top of an already kept one (twin carriageway medians).
kept, polys = [], []
order = sorted(range(len(strips)), key=lambda q: -math.dist(strips[q][:2], strips[q][2:4]))
index = {}
CELL = 60


def cells(g):
    x0, z0, x1, z1 = g.bounds
    for cx in range(int(x0 // CELL), int(x1 // CELL) + 1):
        for cz in range(int(z0 // CELL), int(z1 // CELL) + 1):
            yield cx, cz


for q in order:
    x1, z1, x2, z2, w = strips[q]
    g = LineString([(x1, z1), (x2, z2)]).buffer(w / 2, cap_style="flat")
    hits = {h for c in cells(g) for h in index.get(c, ())}
    if any(polys[h].intersection(g).area > 0.45 * g.area for h in hits):
        continue
    for c in cells(g):
        index.setdefault(c, []).append(len(polys))
    polys.append(g)
    kept.append(strips[q])
print("sidewalk strips", len(strips), "->", len(kept))

# ------------------------------------------------------------------ lots
BLOCKS = [g for g in getattr(BOUNDARY.buffer(-1).difference(FOOTPRINT), "geoms", []) if g.area > 120]
BLOCK_TREE = STRtree(BLOCKS)
PREP = [prep(b) for b in BLOCKS]
taken_cells = collections.defaultdict(list)


def rect(cx, cz, w, d, fx, fz):
    """Rectangle whose front edge faces (fx,fz)."""
    rx, rz = -fz, fx
    hw, hd = w / 2, d / 2
    return Polygon([(cx + rx * a * hw + fx * b * hd, cz + rz * a * hw + fz * b * hd) for a, b in ((-1, 1), (1, 1), (1, -1), (-1, -1))])


def free(g):
    if any(o.intersects(g) for c in cells(g) for o in taken_cells.get(c, ())):
        return False
    return any(PREP[b].contains(g) for b in BLOCK_TREE.query(g))


def take(g):
    g2 = g.buffer(-0.05)
    for c in cells(g):
        taken_cells[c].append(g2)


def frontages(classes, step, near=None, radius=1e9):
    for i, r in enumerate(ROADS):
        if r["highway"] not in classes or i in (T1, T2, BR, BR_LINK, IN_TRUNK, OUT_TRUNK, RAMP_UP):
            continue
        if r.get("oneway") == "no" and r["highway"] == "secondary":
            continue
        for a, b in seg_iter(r):
            length = math.dist(a, b)
            ux, uz = (b[0] - a[0]) / length, (b[1] - a[1]) / length
            n = max(1, int(length // step))
            for side in (-1, 1):
                nx, nz = -uz * side, ux * side  # points away from the road into the lot
                for k in range(n):
                    t = (k + 0.5) * length / n
                    px, pz = a[0] + ux * t, a[1] + uz * t
                    if near and math.dist((px, pz), near) > radius:
                        continue
                    yield i, px, pz, nx, nz


def candidate(i, px, pz, nx, nz, w, d):
    off = WIDTH[i] / 2 + SIDEWALK + 0.6 + d / 2
    cx, cz = px + nx * off, pz + nz * off
    return cx, cz, rect(cx, cz, w - 0.1, d, -nx, -nz)


LOTS = []


def add(kind, cx, cz, w, d, nx, nz, variant, name=None, story=False, ident=None):
    # Building front is local -Z. LookVector(yaw) = (-sin yaw, -cos yaw) must equal (-nx,-nz).
    yaw = math.degrees(math.atan2(nx, nz))
    LOTS.append({"id": ident, "kind": kind, "x": cx, "z": cz, "w": w, "d": d, "yaw": yaw, "v": variant, "name": name, "story": story})


BIG = ("tertiary", "secondary")
HOME_AT = (62.0, -18.0)


def place(ident, kind, w, d, target, classes, name, variant=1, radius=520):
    best = None
    for i, px, pz, nx, nz in frontages(classes, 5, target, radius):
        score = math.dist((px, pz), target)
        if best and score >= best[0]:
            continue
        cx, cz, g = candidate(i, px, pz, nx, nz, w, d)
        if free(g):
            best = (score, cx, cz, nx, nz, g, i)
    if not best:
        raise SystemExit(f"no room for {ident}")
    _, cx, cz, nx, nz, g, i = best
    take(g)
    add(kind, cx, cz, w, d, nx, nz, variant, name, True, ident)
    print(f"{ident:12s} at ({cx:7.1f},{cz:7.1f}) m on road {i} {ROADS[i].get('name', ROADS[i]['highway'])}")
    return cx, cz


m = lambda studs: studs * 0.28
home = place("home", "home", m(84), m(84), HOME_AT, ("residential",), "بيت العائلة")
place("mosque", "mosque", m(150), m(150), (20, 60), ("residential",) + BIG, "جامع الحي")
place("park", "park", m(170), m(150), (-120, 40), ("residential",) + BIG, "حديقة الحزم")
place("shops", "shops", m(168), m(92), (150, 190), ("tertiary",), "سوق الحزم")
place("grocery", "grocery", m(60), m(64), (120, 190), ("tertiary",), "بقالة أبو عبدالرحمن")
place("restaurant", "restaurant", m(76), m(64), (60, 170), ("tertiary",), "مطعم الديرة")
place("clinic", "clinic", m(98), m(84), (-60, 110), ("tertiary",), "مستوصف الحزم")
place("parking1", "parking", m(120), m(64), (200, 200), ("tertiary", "residential"), "مواقف السوق")
place("station", "station", m(142), m(120), (-200, 60), ("tertiary",), "محطة الواحة")
place("carwash", "carwash", m(56), m(110), (-240, 60), ("tertiary",), "مغسلة اللمعة")
place("dealer", "dealer", m(146), m(120), (-320, 100), ("tertiary",), "معرض الجزيرة للسيارات", radius=900)
place("school", "school", m(180), m(170), (300, 60), ("residential", "tertiary"), "مدرسة الحزم", radius=900)
place("pitch", "pitch", m(150), m(130), (200, -120), ("residential",), "ملعب الحارة", radius=900)
place("substation", "substation", m(130), m(120), (330, 330), ("residential", "tertiary"), "محطة كهرباء الحي", radius=1100)
for k in range(6):
    place(f"apartment{k + 1}", "apartment", m(112), m(80), (180 + k * 18, 40 - k * 14), ("residential",) + BIG, f"عمارة الحزم {k + 1}", k + 1)
for k in range(26):
    name = "بيت أبو خالد" if k == 0 else f"فيلا {k}"
    place(f"villa{k + 1}", "villa", m(74), m(80), home, ("residential",), name, k + 1)

story_count = len(LOTS)
# باقي الحي: مبانٍ مولدة على الواجهات الحقيقية.
VARIANTS = 997
for classes, front, depths, kinds in (
    (BIG, 26, (22, 18), "commercial"),
    (("residential",), 20.5, (23, 20, 17, 14), "villa"),
    (("living_street",), 14, (18, 15, 12), "house"),
):
    for i, px, pz, nx, nz in frontages(classes, front + 0.4):
        for d in depths:
            cx, cz, g = candidate(i, px, pz, nx, nz, front, d)
            if free(g):
                take(g)
                roll = random.random()
                if roll > 0.085:
                    kind = kinds
                    if kinds == "commercial" and roll < 0.35:
                        kind = "block"
                    add(kind, cx, cz, front, d, nx, nz, random.randrange(1, VARIANTS))
                break
print("lots: story", story_count, "district", len(LOTS) - story_count)

# ------------------------------------------------------------------ trench openings in the ground
TRENCH = []
for i in (IN_TRUNK, OUT_TRUNK):
    xz, ys = GEOM[i]
    run = [(p, y) for p, y in zip(xz, ys)]
    groups, cur = [], []
    for k in range(len(run)):
        low = run[k][1] < -0.001 or (k + 1 < len(run) and run[k + 1][1] < -0.001) or (k > 0 and run[k - 1][1] < -0.001)
        if low:
            cur.append(run[k][0])
        elif cur:
            groups.append(cur)
            cur = []
    if cur:
        groups.append(cur)
    TRENCH += [LineString(g).buffer(WIDTH[i] / 2 + 0.6, cap_style="flat", join_style="mitre") for g in groups if len(g) > 1]
trench = unary_union(TRENCH)
PLATE = 2048 / S
plates, tris = [], []
x0, z0, x1, z1 = -9600 / S, -9600 / S, 9600 / S, 9600 / S
gx = x0
while gx < x1:
    gz = z0
    while gz < z1:
        cell = box(gx, gz, min(gx + PLATE, x1), min(gz + PLATE, z1))
        if cell.intersects(trench):
            # Keep the plate outside a snug box and triangulate only the part around the trench.
            hole = box(*[f(v / 8) * 8 for f, v in zip((math.floor, math.floor, math.ceil, math.ceil), cell.intersection(trench).bounds)]).intersection(cell)
            a, b, c, e = cell.bounds
            h0, h1, h2, h3 = hole.bounds
            for q in (box(a, b, h0, e), box(h2, b, c, e), box(h0, b, h2, h1), box(h0, h3, h2, e)):
                if q.area > 0.5:
                    plates.append(q.bounds)
            ring = hole.difference(trench)
            for g in getattr(ring, "geoms", [ring]):
                for t in shapely.constrained_delaunay_triangles(g).geoms:
                    if t.area > 0.02:
                        tris.append([c2 for p in list(t.exterior.coords)[:3] for c2 in p])
        else:
            plates.append(cell.bounds)
        gz += PLATE
    gx += PLATE
print("ground plates", len(plates), "triangles", len(tris))


# ------------------------------------------------------------------ write Luau
def num(v, p=3):
    t = f"{v:.{p}f}".rstrip("0").rstrip(".")
    return "0" if t in ("-0", "") else t


def lua(s):
    return "nil" if s is None else json.dumps(s, ensure_ascii=False)


HEADER = "--!strict\n-- ملف مولّد بواسطة tools/map/build_map.py. لا تعدله يدويًا.\n"
CREDIT = "-- © OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright (Geofabrik GCC 2026-12-29)\n"
out = [HEADER.replace("--!strict", "--!nocheck"), CREDIT, "-- الإحداثيات بالأمتار كما وردت في المصدر: X شرق، Z جنوب. y قيم تصميمية لأن المصدر بلا ارتفاعات.\n",
       "export type Road = { way: number, class: string, oneway: boolean, width: number, layer: number, name: string?, fictional: boolean?, xz: { number }, y: { number }? }\n",
       "local roads: { Road } = {\n"]
for i, r in enumerate(ALL):
    xz, ys = GEOM[i]
    layer = 0 if r["layer"] == "road" else int(r["layer"])
    name = r.get("name:ar") or r.get("name")
    flat = ",".join(num(c) for p in xz for c in p)
    parts = [f"way={r.get('osm_way', 0)}", f"class={lua(r['highway'])}", f"oneway={'true' if oneway(r) else 'false'}", f"width={num(WIDTH[i], 2)}", f"layer={layer}"]
    if name:
        parts.append(f"name={lua(name)}")
    if r.get("fictional"):
        parts.append("fictional=true")
    parts.append("xz={" + flat + "}")
    if any(ys):
        parts.append("y={" + ",".join(num(y) for y in ys) + "}")
    out.append("\t{" + ",".join(parts) + "},\n")
out += ["}\n\nreturn roads\n"]
(ROOT / "src/shared/Config/Map/HazmRoads.luau").write_text("".join(out))

out = [HEADER, "-- أراضي القصة ثم أراضي بقية الحي. المواقع على واجهات الشوارع الحقيقية، والمباني نفسها من تصميم اللعبة.\n",
       "export type Lot = { id: string, kind: string, x: number, z: number, w: number, d: number, yaw: number, variant: number, name: string? }\n\n",
       "local story: { Lot } = {\n"]
for l in LOTS[:story_count]:
    out.append(f"\t{{id={lua(l['id'])},kind={lua(l['kind'])},x={num(l['x'], 2)},z={num(l['z'], 2)},w={num(l['w'], 2)},d={num(l['d'], 2)},yaw={num(l['yaw'], 2)},variant={l['v']},name={lua(l['name'])}}},\n")
out.append(f"\t{{id=\"base\",kind=\"base\",x={num(BASE_CENTER[0], 2)},z={num(BASE_CENTER[1], 2)},w={num(m(420), 2)},d={num(m(380), 2)},yaw=-90,variant=1,name=\"قاعدة درع الصحراء (خيالية)\"}},\n")
out.append("}\n\nreturn story\n")
(ROOT / "src/shared/Config/Map/HazmLots.luau").write_text("".join(out))
groups = collections.defaultdict(list)
for l in LOTS[story_count:]:
    groups[l["kind"]].append(f"{num(l['x'], 1)},{num(l['z'], 1)},{num(l['yaw'], 1)},{num(l['w'], 1)},{num(l['d'], 1)},{l['v']}")
folder = ROOT / "src/shared/Config/Map/District"
folder.mkdir(exist_ok=True)
for old in folder.glob("*.luau"):
    old.unlink()
for kind, rows in sorted(groups.items()):
    for part, k in enumerate(range(0, len(rows), 1800)):
        body = "".join('\t"' + ";".join(rows[q:q + 40]) + '",\n' for q in range(k, min(k + 1800, len(rows)), 40))
        (folder / f"{kind}_{part + 1}.luau").write_text(HEADER + "-- x,z,yaw,w,d,variant بالأمتار\nreturn {\n" + body + "}\n")

out = [HEADER, CREDIT, "-- boundary بالأمتار.\nreturn { ", ", ".join(num(c) for p in SRC["boundary"] for c in p), " }\n"]
(ROOT / "src/shared/Config/Map/HazmBoundary.luau").write_text("".join(out))

rows = [",".join(num(v, 2) for v in s) for s in kept]
per = 1500
for old in (ROOT / "src/worlddata").glob("Sidewalks*.luau"):
    old.unlink()
for k in range(0, len(rows), per):
    body = "".join('\t"' + ";".join(rows[q:q + 30]) + '",\n' for q in range(k, min(k + per, len(rows)), 30))
    (ROOT / f"src/worlddata/Sidewalks{k // per + 1}.luau").write_text(HEADER + "-- x1,z1,x2,z2,width بالأمتار\nreturn {\n" + body + "}\n")
ground = HEADER + "-- صفائح الأرض مع فتحات منحدرات الأنفاق (أمتار)\nreturn {\n\tplates = {\n"
ground += "".join("\t\t{" + ",".join(num(v, 3) for v in p) + "},\n" for p in plates) + "\t},\n\ttriangles = {\n"
ground += "".join("\t\t{" + ",".join(num(v, 3) for v in t) + "},\n" for t in tris) + "\t},\n}\n"
(ROOT / "src/worlddata/Ground.luau").write_text(ground)
