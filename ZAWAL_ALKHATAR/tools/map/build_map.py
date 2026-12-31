#!/usr/bin/env python3
"""يحوّل assets/MapSource/AlHazm-XZ.json وAlHazm-Buildings.json إلى وحدات Luau للعبة.

- مواقع الطرق (X,Z) تُنقل كما هي من المصدر: لا إزاحة ولا تبسيط ولا شبكة عشوائية.
- أماكن المباني وأشكالها واتجاهاتها من المصدر. عدد الأدوار والواجهات غير موجود فيه، فهو تصميمي.
- عرض كل شارع يُحسب من المسافة الحقيقية بين واجهات المباني على جانبيه.

Usage: python3 tools/map/build_map.py      (needs: shapely>=2.1, numpy)
"""
import collections
import json
import math
import random
import sys
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union
from shapely.prepared import prep
from shapely.strtree import STRtree

sys.path.insert(0, str(Path(__file__).parent))
from street_names import arabic  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SRC = json.loads((ROOT / "assets/MapSource/AlHazm-XZ.json").read_text())
S = 1 / 0.28  # studs per metre: Roblox's own 1 stud = 0.28 m, so the map is true 1:1
ROADS = SRC["roads"]
BOUNDARY = Polygon(SRC["boundary"])
SIDEWALK = 2.5
BLD = json.loads((ROOT / "assets/MapSource/AlHazm-Buildings.json").read_text())
ALIGN = BLD["align"]


def shape(item):
    move = lambda flat: np.reshape(flat, (-1, 2)) + ALIGN
    return shapely.make_valid(Polygon(move(item["p"]), [move(h) for h in item.get("h", [])]))


REAL = [(shape(b), b.get("t")) for b in BLD["buildings"]]
REAL_TREE = STRtree([g for g, _ in REAL])
random.seed(24546)

# ------------------------------------------------------------------ widths (design values, metres)
NOMINAL = {
    ("trunk", 1): 12.6, ("primary", 1): 11.0, ("secondary", 1): 8.6, ("secondary", 0): 7.2,
    ("tertiary", 1): 10.4, ("tertiary", 0): 12.0, ("residential", 1): 8.0, ("residential", 0): 9.4,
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

# ------------------------------------------------------------------ width from the real space between facades
def clearance(i):
    """Distance from the centre line to the facades on its tighter side (15th percentile)."""
    line, sides = LINES[i], []
    for side in (-1, 1):
        hits = []
        for q in np.arange(min(14.0, line.length / 3), line.length - min(14.0, line.length / 3), 6):
            p, a = line.interpolate(q), line.interpolate(q + 0.5)
            ux, uz = (a.x - p.x) * 2, (a.y - p.y) * 2
            ray = LineString([(p.x, p.y), (p.x - uz * side * 14, p.y + ux * side * 14)])
            d = [p.distance(REAL[k][0].intersection(ray)) for k in REAL_TREE.query(ray, predicate="intersects") if REAL[k][0].area > 50]
            if d:
                hits.append(min(d))
        if len(hits) >= 3:
            sides.append(float(np.percentile(hits, 15)))
    return min(sides) if sides else None


WALK = [SIDEWALK if r["highway"] != "living_street" else 1.6 for r in ROADS]
fitted = 0
for i, r in enumerate(ROADS):
    if r["highway"] not in ("residential", "living_street", "tertiary"):
        continue
    if r["highway"] == "residential":
        WALK[i] = 2.0
    room = clearance(i)
    if room and WIDTH[i] / 2 + WALK[i] > room - 0.2:
        WALK[i] = min(WALK[i], 1.5)
        WIDTH[i] = round(max({"tertiary": 7.0, "residential": 6.2, "living_street": 5.0}[r["highway"]], min(WIDTH[i], 2 * (room - 0.2 - WALK[i]))), 2)
        fitted += 1
print("roads narrowed to the real gap between facades:", fitted)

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
    WALK.append(SIDEWALK)
    WIDTH.append(12.0 if r["highway"] == "tertiary" else 6.5)
    GEOM.append((r["xz"], [0.0] * len(r["xz"])))
ALL = ROADS + EXTRA


# ------------------------------------------------------------------ polygons
def road_poly(i, extra=0.0):
    return LineString(ALL[i]["xz"]).buffer(WIDTH[i] / 2 + extra, cap_style="round", join_style="round", quad_segs=6)


ASPHALT = [road_poly(i) for i in range(len(ALL))]
GROUND_ASPHALT = unary_union([p for i, p in enumerate(ASPHALT) if i not in (T1, T2, BR, BR_LINK)])
LAYERED = (T1, T2, BR, BR_LINK)
_flat = [p for i, p in enumerate(ASPHALT) if i not in LAYERED]
_flat_tree = STRtree(_flat)


def asphalt_near(g, reach=1.0):
    """The part of the asphalt around g. Much faster than cutting with the whole district."""
    found = _flat_tree.query(g.buffer(reach), predicate="intersects")
    return unary_union([_flat[k] for k in found]) if len(found) else Polygon()


FOOTPRINT = unary_union([road_poly(i, WALK[i] + 0.3) for i in range(len(ALL))])

# ------------------------------------------------------------------ kerb returns: every street corner gets its real curve
# Closing the asphalt with a disc rounds the corners. Only corners at a junction are kept, never a gap between carriageways.
END = collections.Counter()
for i, r in enumerate(ALL):
    if i in LAYERED or r.get("name") == "BRT 12":
        continue
    for k, p in enumerate(r["xz"]):
        END[round(p[0], 2), round(p[1], 2)] += 1 if k in (0, len(r["xz"]) - 1) else 2
JUNCTION = STRtree([Point(p) for p, n in END.items() if n >= 3])
FILL = []
for radius in (4.5, 3.0):
    wider = STRtree([f for f, _ in FILL])
    closed = GROUND_ASPHALT.buffer(radius, quad_segs=16).buffer(-radius, quad_segs=16).difference(GROUND_ASPHALT)
    for g in getattr(closed, "geoms", [closed]):
        a, b, c, e = g.bounds
        if g.area < 0.35 or g.area > 30 or math.hypot(c - a, e - b) > 17:
            continue
        near = JUNCTION.query(g.centroid, predicate="dwithin", distance=17)
        if len(near) == 0 or len(wider.query(g, predicate="dwithin", distance=1.0)):
            continue
        FILL.append((g, radius))
FILL_TREE = STRtree([g for g, _ in FILL])
print("street corners", len(FILL))

# ------------------------------------------------------------------ sidewalks, clipped so they never cross asphalt
NO_SIDEWALK = {"service", "trunk_link", "secondary_link", "tertiary_link"}
strips = []
for i, r in enumerate(ALL):
    if r["highway"] in NO_SIDEWALK or i in (T1, T2, BR, BR_LINK) or r.get("name") == "BRT 12" or r.get("oneway") == "no":
        continue
    xz, ys = GEOM[i]
    walk = WALK[i]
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
            near = asphalt_near(line, walk).intersection(line.buffer(walk))
            rest = line.difference(near.buffer(walk / 2 - 0.05)) if not near.is_empty else line
            curb = [FILL[k][0] for k in FILL_TREE.query(line.buffer(walk), predicate="intersects")]
            if curb:
                rest = rest.difference(unary_union(curb).intersection(line.buffer(walk)).buffer(walk / 2))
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
    off = WIDTH[i] / 2 + WALK[i] + 0.5 + d / 2
    cx, cz = px + nx * off, pz + nz * off
    return cx, cz, rect(cx, cz, w - 0.1, d, -nx, -nz)


LOTS = []


def add(kind, cx, cz, w, d, nx, nz, variant, name=None, story=False, ident=None):
    # Building front is local -Z. LookVector(yaw) = (-sin yaw, -cos yaw) must equal (-nx,-nz).
    yaw = math.degrees(math.atan2(nx, nz))
    LOTS.append({"id": ident, "kind": kind, "x": cx, "z": cz, "w": w, "d": d, "yaw": yaw, "v": variant, "name": name, "story": story})


BIG = ("tertiary", "secondary")
HOME_AT = (45.0, -40.0)  # بيت حقيقي مقابل المسجد الحقيقي


def real_overlap(g, spare):
    """Real floor area a story lot would replace. Buildings around `spare` are the ones it stands in for."""
    return sum(REAL[k][0].intersection(g).area for k in REAL_TREE.query(g, predicate="intersects")
               if not spare or math.dist(REAL[k][0].centroid.coords[0], spare[:2]) > spare[2])


def place(ident, kind, w, d, target, classes, name, variant=1, radius=520, spare=None):
    best = None
    for i, px, pz, nx, nz in frontages(classes, 4, target, radius):
        score = math.dist((px, pz), target)
        if best and score >= best[0]:
            continue
        cx, cz, g = candidate(i, px, pz, nx, nz, w, d)
        score = math.dist((cx, cz), target)
        if (best and score >= best[0]) or not free(g):
            continue
        score += real_overlap(g, spare) * 0.6
        if not best or score < best[0]:
            best = (score, cx, cz, nx, nz, g, i)
    if not best:
        raise SystemExit(f"no room for {ident}")
    _, cx, cz, nx, nz, g, i = best
    take(g)
    add(kind, cx, cz, w, d, nx, nz, variant, name, True, ident)
    print(f"{ident:12s} at ({cx:7.1f},{cz:7.1f}) m, {math.dist((cx, cz), target):5.0f} m from target, replaces {real_overlap(g, None):4.0f} m2, on {ROADS[i].get('name', ROADS[i]['highway'])}")
    return cx, cz


def nearest_place(categories, origin):
    return min(((x, z) for c, x, z in BLD["places"] if c in categories), key=lambda p: math.dist(p, origin))


def zone(kind, origin):
    zones = [Polygon(np.reshape(q["p"], (-1, 2))) for q in BLD["zones"] if q["t"] == kind]
    return min((p.centroid.coords[0] for p in zones), key=lambda p: math.dist(p, origin))


m = lambda studs: studs * 0.28
home = place("home", "home", m(84), m(84), HOME_AT, ("residential",), "بيت العائلة", spare=(*HOME_AT, 22))
MOSQUE_AT = nearest_place({"muslim_place_of_worship"}, home)
place("mosque", "mosque", m(150), m(150), MOSQUE_AT, ("residential",) + BIG, "جامع الحي", spare=(*MOSQUE_AT, 18))
place("park", "park", m(170), m(150), (90, 40), ("residential",) + BIG, "حديقة الحزم")
place("shops", "shops", m(168), m(92), (150, 190), ("tertiary",), "سوق الحزم")
place("grocery", "grocery", m(60), m(64), (110, 150), ("tertiary",), "بقالة أبو عبدالرحمن")
place("restaurant", "restaurant", m(76), m(64), (60, 170), ("tertiary",), "مطعم الديرة")
place("clinic", "clinic", m(98), m(84), nearest_place({"hospital"}, home), ("tertiary", "residential"), "مستوصف الحزم")
place("parking1", "parking", m(120), m(64), (200, 200), ("tertiary", "residential"), "مواقف السوق")
place("station", "station", m(142), m(120), (-200, 60), ("tertiary",), "محطة الواحة")
place("carwash", "carwash", m(56), m(110), (-240, 60), ("tertiary",), "مغسلة اللمعة")
place("dealer", "dealer", m(146), m(120), (-320, 100), ("tertiary",), "معرض الجزيرة للسيارات", radius=900)
SCHOOL_AT = nearest_place({"college_university", "high_school"}, home)
place("school", "school", m(180), m(170), SCHOOL_AT, ("residential", "tertiary"), "مدرسة الحزم", radius=900, spare=(*SCHOOL_AT, 45))
place("pitch", "pitch", m(150), m(130), (200, -60), ("residential",), "ملعب الحارة", radius=900)
SUB_AT = zone("substation", home)
place("substation", "substation", m(130), m(120), SUB_AT, ("residential", "tertiary"), "محطة كهرباء الحي", radius=1100, spare=(*SUB_AT, 40))
story_only = len(LOTS)

# ------------------------------------------------------------------ real buildings
GROUND_ROADS = [i for i in range(len(ROADS)) if i not in LAYERED]
ROAD_TREE = STRtree([LINES[i] for i in GROUND_ROADS])
STORY_AREA = unary_union([o for cell in taken_cells.values() for o in cell]).buffer(0.4)
RANK = {"trunk": 9, "primary": 8, "secondary": 7, "tertiary": 6, "trunk_link": 5, "secondary_link": 5, "tertiary_link": 5, "residential": 3, "living_street": 2, "service": 1}
SCHOOLS = unary_union([Polygon(np.reshape(q["p"], (-1, 2))).buffer(3) for q in BLD["zones"] if q["t"] == "school"])


def merged(values, gap=0.7):
    out = []
    for v in sorted(values):
        if out and v - out[-1][-1] < gap:
            out[-1].append(v)
        else:
            out.append([v])
    return [sum(q) / len(q) for q in out]


def orientation(p):
    """Direction shared by most of the outline, modulo 90 degrees."""
    xy = np.asarray(p.exterior.coords)
    e = np.diff(xy, axis=0)
    length = np.hypot(e[:, 0], e[:, 1])
    t = np.arctan2(e[:, 1], e[:, 0]) * 4
    return math.atan2((length * np.sin(t)).sum(), (length * np.cos(t)).sum()) / 4


def rectangles(p, limit=5):
    """The outline as up to `limit` rectangles in its own axes: [x0, z0, x1, z1]."""
    xs, zs = (merged(v) for v in shapely.get_coordinates(p).T)
    if len(xs) < 2 or len(zs) < 2:
        return []
    if len(xs) > 14 or len(zs) > 14:
        p = p.simplify(1.2)
        xs, zs = (merged(v, 1.4) for v in shapely.get_coordinates(p).T)
    grid = np.array([[box(a, c, b, e).intersection(p).area > 0.5 * (b - a) * (e - c) for c, e in zip(zs, zs[1:])] for a, b in zip(xs, xs[1:])])
    out = []
    while grid.any() and len(out) < limit:
        best = (0,)
        for i0 in range(grid.shape[0]):
            for j0 in range(grid.shape[1]):
                j_end = grid.shape[1]
                for i1 in range(i0, grid.shape[0]):
                    j1 = j0
                    while j1 < j_end and grid[i1, j1]:
                        j1 += 1
                    j_end = j1
                    if j_end == j0:
                        break
                    area = (xs[i1 + 1] - xs[i0]) * (zs[j_end] - zs[j0])
                    if area > best[0]:
                        best = (area, i0, i1, j0, j_end)
        if best[0] < 5:
            break
        _, i0, i1, j0, j1 = best
        grid[i0:i1 + 1, j0:j1] = False
        out.append([xs[i0], zs[j0], xs[i1 + 1], zs[j1]])
    return out


pieces, clipped, dropped_road, replaced, tiny = [], 0, 0, 0, 0
for g, kind in REAL:
    if g.area < 9:
        tiny += 1
        continue
    left = g.difference(STORY_AREA) if g.intersects(STORY_AREA) else g
    if left.area < 0.6 * g.area:
        replaced += 1
        continue
    if left.intersects(FOOTPRINT):
        cut = left.difference(FOOTPRINT)
        if cut.area < 0.5 * g.area:
            dropped_road += 1
            continue
        clipped += cut.area < 0.97 * left.area
        left = cut
    for p in getattr(left, "geoms", [left]):
        if p.geom_type == "Polygon" and p.area >= 9:
            pieces.append((p, kind))
pieces.sort(key=lambda q: -q[0].area)
SOLID = [p for p, _ in pieces]
SOLID_TREE = STRtree(SOLID)
print(f"real buildings {len(REAL)}: kept {len(pieces)} parts, trimmed at the kerb {clipped}, replaced by story sites {replaced}, "
      f"inside a street {dropped_road}, under 9 m2 {tiny}")


def turn(points, a):
    c, s_ = math.cos(a), math.sin(a)
    return [(x * c - z * s_, x * s_ + z * c) for x, z in points]


def facing(centre, half, a, me):
    """Which of the four sides looks onto the closest street without another building in between."""
    best = (1e9, 0, None)
    for side in range(4):
        ux, uz = turn([((1, 0), (0, 1), (-1, 0), (0, -1))[side]], a)[0]
        reach = half[side % 2]
        start = (centre[0] + ux * (reach + 0.1), centre[1] + uz * (reach + 0.1))
        ray = LineString([start, (start[0] + ux * 45, start[1] + uz * 45)])
        roads = [(Point(start).distance(LINES[GROUND_ROADS[k]].intersection(ray)), GROUND_ROADS[k]) for k in ROAD_TREE.query(ray, predicate="intersects")]
        if not roads:
            continue
        d, road = min(roads)
        path = LineString([start, (start[0] + ux * d, start[1] + uz * d)])
        blocked = sum(k != me and SOLID[k].area > 40 for k in SOLID_TREE.query(path, predicate="intersects"))
        score = d - WIDTH[road] / 2 + 40 * blocked
        if score < best[0]:
            best = (score, side, road)
    if best[2] is None:
        k = GROUND_ROADS[ROAD_TREE.nearest(Point(centre))]
        q = LINES[k].interpolate(LINES[k].project(Point(centre)))
        back = turn([(q.x - centre[0], q.y - centre[1])], -a)[0]
        side = (0 if back[0] > 0 else 2) if abs(back[0]) > abs(back[1]) else (1 if back[1] > 0 else 3)
        best = (99, side, k)
    return best


FOOT_PREP = prep(FOOTPRINT.union(STORY_AREA))
lots_at = collections.defaultdict(list)
match_area = match_real = 0.0
for me, (p, kind) in enumerate(pieces):
    a = orientation(p)
    c0 = p.centroid.coords[0]
    flat = shapely.transform(p, lambda q: np.array(turn(q - c0, -a)))
    parts = rectangles(flat)
    if not parts:
        continue
    x0, z0 = min(q[0] for q in parts), min(q[1] for q in parts)
    x1, z1 = max(q[2] for q in parts), max(q[3] for q in parts)
    mid = turn([((x0 + x1) / 2, (z0 + z1) / 2)], a)[0]
    centre = (c0[0] + mid[0], c0[1] + mid[1])
    gap, side, road = facing(centre, ((x1 - x0) / 2, (z1 - z0) / 2), a, me)
    # Local frame of the lot: front is -Z. `look` is the outward normal of the chosen side.
    look = turn([((1, 0), (0, 1), (-1, 0), (0, -1))[side]], a)[0]
    yaw = math.atan2(-look[0], -look[1])
    right, back = (math.cos(yaw), -math.sin(yaw)), (math.sin(yaw), math.cos(yaw))

    def to_local(q):
        wx, wz = turn([q], a)[0]
        wx, wz = wx + c0[0] - centre[0], wz + c0[1] - centre[1]
        return wx * right[0] + wz * right[1], wx * back[0] + wz * back[1]

    local_parts = []
    for q in parts:
        (ax, az), (bx, bz) = to_local(q[:2]), to_local(q[2:])
        local_parts.append([min(ax, bx), min(az, bz), max(ax, bx), max(az, bz)])
    hw = max(q[2] for q in local_parts)
    hd = max(q[3] for q in local_parts)

    def world(lx0, lz0, lx1, lz1):
        return Polygon([(centre[0] + x * right[0] + z * back[0], centre[1] + x * right[1] + z * back[1]) for x, z in ((lx0, lz0), (lx1, lz0), (lx1, lz1), (lx0, lz1))])

    area = sum((q[2] - q[0]) * (q[3] - q[1]) for q in local_parts)
    built = unary_union([world(*q) for q in local_parts])
    match_area += p.area
    match_real += built.intersection(p).area
    edge = [-hw, -hd, hw, hd]
    small = area < 42
    if not small:
        # The plot wall: out to the pavement in front, and up to the neighbours elsewhere.
        def fits(e):
            g = world(*e)
            if FOOT_PREP.intersects(g):
                return False
            if any(k != me and SOLID[k].intersection(g).area > 0.05 for k in SOLID_TREE.query(g, predicate="intersects")):
                return False
            return not any(o.intersection(g).area > 0.05 for c in cells(g) for o in lots_at.get(c, ()))

        for index, sign, options in ((1, -1, np.arange(9, 0, -0.5) if gap < 40 else (4, 3, 2, 1)), (0, -1, (2.4, 1.8, 1.2, 0.7, 0.3)), (2, 1, (2.4, 1.8, 1.2, 0.7, 0.3)), (3, 1, (3, 2.2, 1.5, 0.8, 0.3))):
            for grow in options:
                trial = list(edge)
                trial[index] += sign * float(grow)
                if fits(trial):
                    edge = trial
                    break
    g = world(*edge).buffer(-0.03)
    for c in cells(g):
        lots_at[c].append(g)
    w, d = edge[2] - edge[0], edge[3] - edge[1]
    lx, lz = (edge[0] + edge[2]) / 2, (edge[1] + edge[3]) / 2
    cx, cz = centre[0] + lx * right[0] + lz * back[0], centre[1] + lx * right[1] + lz * back[1]
    rank, yard = RANK[ROADS[road]["highway"]], -hd - edge[1]
    seed = (round(cx * 7) * 73856093 ^ round(cz * 7) * 19349663) % 996 + 1
    roll = (seed * 7919 % 1000) / 1000
    if kind == "religious" or kind == "mosque":
        name = "mosque"
    elif SCHOOLS.contains(Point(centre)) and area > 60:
        name = "school"
    elif small:
        name = "shed"
    elif area > 900:
        name = "hall"
    elif rank >= 6 and gap < 26 and area > 110:
        name = "commercial"
    elif area > 420:
        name = "block"
    elif yard >= 2.4 and w >= 9.5:
        name = "villa"
    else:
        name = "house"
    floors = {"mosque": 1, "school": 2 + (roll > 0.5), "shed": 1, "hall": 1, "commercial": 2 + (roll > 0.35) + (roll > 0.8),
              "block": 3 + (roll > 0.6), "villa": 1 if roll < 0.12 else 2, "house": 1 if roll < 0.2 else 2}[name]
    LOTS.append({"id": None, "kind": name, "x": cx, "z": cz, "w": w, "d": d, "yaw": math.degrees(yaw), "v": seed, "name": None, "story": False,
                 "floors": floors, "tags": [], "area": area, "at": centre,
                 "parts": [[(q[0] + q[2]) / 2 - lx, (q[1] + q[3]) / 2 - lz, q[2] - q[0], q[3] - q[1]] for q in local_parts]})
print(f"outline kept by the game's rectangles: {match_real / match_area:.1%} of the real floor area")

# ------------------------------------------------------------------ real shop categories go to the building at that point
CATEGORY = {
    "restaurant": "r", "fast_food_restaurant": "r", "casual_eatery": "r", "food_service": "r", "food_truck_stand": "r",
    "coffee_shop": "c", "cafe": "c", "non_alcoholic_beverage_venue": "c", "lounge": "c",
    "pharmacy_and_drug_store": "p", "hospital": "h", "dental_clinic": "h", "food_and_beverage_store": "g", "food_and_drink": "g",
    "automotive_service": "a", "gas_station": "a", "fueling_station": "a", "personal_or_beauty_service": "b", "bank_or_credit_union": "k",
    "gym": "s", "sport_or_fitness_facility": "s", "sporting_goods_store": "s", "event_or_party_service": "e", "hotel": "e", "lodging": "e", "resort": "e",
    "electronics_store": "t", "shopping": "t", "specialty_store": "t", "hardware_home_and_garden_store": "d", "home_service": "d", "real_estate_service": "o",
    "corporate_or_business_office": "o", "professional_service": "o", "travel_service": "o",
}
built_lots = [l for l in LOTS if not l["story"] and l["kind"] not in ("shed", "mosque", "school")]
lot_tree = STRtree([Point(l["at"]) for l in built_lots])
tagged = 0
for category, x, z in BLD["places"]:
    code = CATEGORY.get(category)
    if not code:
        continue
    near = built_lots[lot_tree.nearest(Point(x + ALIGN[0], z + ALIGN[1]))]
    if math.dist(near["at"], (x, z)) > 45 or near["area"] < 70:
        continue
    if code == "e":
        near["kind"] = "hall"
        near["floors"] = 1
    elif near["kind"] != "hall":
        near["kind"] = "commercial"
        near["floors"] = max(near["floors"], 2)
    if len(near["tags"]) < 6 and code not in near["tags"]:
        near["tags"].append(code)
        tagged += 1
print("real shop categories placed:", tagged)

# ------------------------------------------------------------------ the family's neighbours are real houses too
def nearest_lots(kinds, count, ok):
    found = sorted((l for l in LOTS if not l["story"] and l["kind"] in kinds and ok(l)), key=lambda l: math.dist((l["x"], l["z"]), home))
    return found[:count]


for k, l in enumerate(nearest_lots({"villa"}, 26, lambda l: l["w"] > 11)):
    l.update(story=True, id=f"villa{k + 1}", name="بيت أبو خالد" if k == 0 else f"فيلا {k}")
for k, l in enumerate(nearest_lots({"block", "commercial"}, 6, lambda l: 260 < l["area"] < 900 and not l["tags"])):
    l.update(story=True, id=f"apartment{k + 1}", name=f"عمارة الحزم {k + 1}", kind="apartment", floors=3 + k % 3)
STORY = LOTS[:story_only] + sorted((l for l in LOTS[story_only:] if l["story"]), key=lambda l: (l["kind"], int(l["id"].strip("vilapartmen"))))
DISTRICT = [l for l in LOTS[story_only:] if not l["story"]]
print("lots: story", len(STORY), "district", len(DISTRICT), collections.Counter(l["kind"] for l in DISTRICT))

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


# ------------------------------------------------------------------ which sides of a building look onto open space (they get windows)
LOT_SHAPES = [rect(l["x"], l["z"], l["w"], l["d"], -math.sin(math.radians(l["yaw"])), -math.cos(math.radians(l["yaw"]))) for l in LOTS]
LOT_TREE = STRtree(LOT_SHAPES)
for l, own in zip(LOTS, LOT_SHAPES):
    yaw = math.radians(l["yaw"])
    fx, fz = -math.sin(yaw), -math.cos(yaw)
    rx, rz = -fz, fx
    l["open"] = ""
    for name, ux, uz, half, side in (("l", -rx, -rz, l["w"] / 2, l["d"]), ("r", rx, rz, l["w"] / 2, l["d"]), ("b", -fx, -fz, l["d"] / 2, l["w"])):
        beside = LineString([(l["x"] + ux * (half + q) - uz * t * side * 0.4, l["z"] + uz * (half + q) + ux * t * side * 0.4) for q, t in ((1.6, -1), (1.6, 1))]).buffer(1.2)
        if not any(LOT_SHAPES[k] is not own for k in LOT_TREE.query(beside, predicate="intersects")):
            l["open"] += name

# A bent or L-shaped building can sit clear of the street while its bounding plot does not: "x" means no plot wall, floor under
# the building only. A rectangle that itself reaches the asphalt is shortened from the side that costs the least area.
pulled = 0
for l, own in zip(LOTS, LOT_SHAPES):
    if "parts" not in l or l["kind"] == "base":
        continue
    street = asphalt_near(own, 1).intersection(own)
    if street.area < 0.02:
        continue
    l["open"] += "x"
    yaw = math.radians(l["yaw"])
    rx, rz, bx, bz = math.cos(yaw), -math.sin(yaw), math.sin(yaw), math.cos(yaw)

    def world(q):
        return Polygon([(l["x"] + rx * (q[0] + a * q[2] / 2) + bx * (q[1] + b * q[3] / 2), l["z"] + rz * (q[0] + a * q[2] / 2) + bz * (q[1] + b * q[3] / 2)) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))])

    fitted = []
    for q in l["parts"]:
        if world(q).intersection(street).area < 0.02:
            fitted.append(q)
            continue
        pulled += 1
        best = None
        for axis, sign in ((0, 1), (0, -1), (1, 1), (1, -1)):
            for cut in np.arange(0.25, q[2 + axis] - 2.4, 0.25):
                t = list(q)
                t[axis] += sign * cut / 2
                t[2 + axis] -= cut
                if world(t).intersection(street).area < 0.02:
                    if best is None or t[2] * t[3] > best[2] * best[3]:
                        best = t
                    break
        if best:
            fitted.append(best)
    l["parts"] = fitted or l["parts"]
print("rectangles pulled back from the asphalt", pulled, "| plots without a wall", sum("x" in l["open"] for l in LOTS))

# ------------------------------------------------------------------ write Luau
def num(v, p=3):
    t = f"{v:.{p}f}".rstrip("0").rstrip(".")
    return "0" if t in ("-0", "") else t


def lua(s):
    return "nil" if s is None else json.dumps(s, ensure_ascii=False)


HEADER = "--!strict\n-- ملف مولّد بواسطة tools/map/build_map.py. لا تعدله يدويًا.\n"
BUILT = "-- المباني: © OpenStreetMap contributors, Microsoft; Overture Maps Foundation, ODbL 1.0\n"
CREDIT = "-- © OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright (Geofabrik GCC 2026-12-29)\n"
out = [HEADER.replace("--!strict", "--!nocheck"), CREDIT, "-- الإحداثيات بالأمتار كما وردت في المصدر: X شرق، Z جنوب. y قيم تصميمية لأن المصدر بلا ارتفاعات.\n",
       "export type Road = { way: number, class: string, oneway: boolean, width: number, layer: number, name: string?, fictional: boolean?, xz: { number }, y: { number }? }\n",
       "local roads: { Road } = {\n"]
for i, r in enumerate(ALL):
    xz, ys = GEOM[i]
    layer = 0 if r["layer"] == "road" else int(r["layer"])
    name = arabic(r.get("name:ar") or r.get("name"))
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

out = [HEADER, "-- مواقع القصة. الفلل والعمائر هنا مبانٍ حقيقية قرب البيت. parts مستطيلات المبنى داخل أرضه (x,z,w,d بالأمتار).\n",
       "export type Lot = { id: string, kind: string, x: number, z: number, w: number, d: number, yaw: number, variant: number, name: string?, floors: number?, open: string?, parts: { { number } }? }\n\n",
       "local story: { Lot } = {\n"]
for l in STORY:
    more = ""
    if "parts" in l:
        more = f",floors={l['floors']},open={lua(l['open'])},parts={{" + ",".join("{" + ",".join(num(v, 2) for v in q) + "}" for q in l["parts"]) + "}"
    out.append(f"\t{{id={lua(l['id'])},kind={lua(l['kind'])},x={num(l['x'], 2)},z={num(l['z'], 2)},w={num(l['w'], 2)},d={num(l['d'], 2)},yaw={num(l['yaw'], 2)},variant={l['v']},name={lua(l['name'])}{more}}},\n")
out.append(f"\t{{id=\"base\",kind=\"base\",x={num(BASE_CENTER[0], 2)},z={num(BASE_CENTER[1], 2)},w={num(m(420), 2)},d={num(m(380), 2)},yaw=-90,variant=1,name=\"قاعدة درع الصحراء (خيالية)\"}},\n")
out.append("}\n\nreturn story\n")
(ROOT / "src/shared/Config/Map/HazmLots.luau").write_text("".join(out))
groups = collections.defaultdict(list)
for l in DISTRICT:
    head = f"{num(l['x'], 2)},{num(l['z'], 2)},{num(l['yaw'], 1)},{num(l['w'], 1)},{num(l['d'], 1)},{l['v']},{l['floors']},{''.join(l['tags'])},{l['open']}"
    groups[l["kind"]].append(head + "".join("|" + ",".join(num(v, 1) for v in q) for q in l["parts"]))
folder = ROOT / "src/shared/Config/Map/District"
folder.mkdir(exist_ok=True)
for old in folder.glob("*.luau"):
    old.unlink()
for kind, rows in sorted(groups.items()):
    for part, k in enumerate(range(0, len(rows), 1800)):
        body = "".join('\t"' + ";".join(rows[q:q + 40]) + '",\n' for q in range(k, min(k + 1800, len(rows)), 40))
        (folder / f"{kind}_{part + 1}.luau").write_text(HEADER + BUILT + "-- x,z,yaw,w,d,variant,floors,tags,open|مستطيلات المبنى x,z,w,d داخل أرضه، بالأمتار\nreturn {\n" + body + "}\n")

out = [HEADER, CREDIT, "-- boundary بالأمتار.\nreturn { ", ", ".join(num(c) for p in SRC["boundary"] for c in p), " }\n"]
(ROOT / "src/shared/Config/Map/HazmBoundary.luau").write_text("".join(out))

# Which side of each strip is the carriageway: r right of x1,z1 -> x2,z2, l left, b both.
def kerb_side(x1, z1, x2, z2, w):
    n = math.dist((x1, z1), (x2, z2))
    ux, uz = (x2 - x1) / n, (z2 - z1) / n
    hit = []
    for side in (1, -1):
        off = side * (w / 2 + 0.35)
        q = LineString([(x1 - uz * off, z1 + ux * off), (x2 - uz * off, z2 + ux * off)])
        hit.append(q.intersection(asphalt_near(q)).length > 0.5 * n)
    return "b" if all(hit) else "r" if hit[0] else "l" if hit[1] else ""


rows = [",".join(num(v, 2) for v in s) + "," + kerb_side(*s) for s in kept]
# Corner row: walk width | asphalt box x,z,yaw,w,d | points of the kerb line, in metres
KEPT = np.array(kept)
CLASS_TREE = STRtree([ASPHALT[i] if i not in LAYERED else Point(1e7, 1e7) for i in range(len(ALL))])
corners = []
for g, radius in FILL:
    ring = list(g.exterior.coords)[:-1]
    local = asphalt_near(g, 4)
    rim = local.boundary
    free_side = [rim.distance(Point(p)) > 0.004 for p in ring]
    if not any(free_side) or all(free_side):
        continue
    start = next(k for k in range(len(ring)) if not free_side[k] and free_side[(k + 1) % len(ring)])
    arc = [ring[start]]
    for k in range(1, len(ring)):
        p = ring[(start + k) % len(ring)]
        arc.append(p)
        if not free_side[(start + k) % len(ring)]:
            break
    line = LineString(arc)
    if line.length < 0.9:
        continue
    count = max(2, min(5, round(line.length / 1.5)))
    pts = [line.interpolate(k / count, normalized=True) for k in range(count + 1)]
    a, b = np.array(arc[0]), np.array(arc[-1])
    along = (b - a) / np.linalg.norm(b - a)
    out_ = np.array([-along[1], along[0]])
    rel = np.array(ring) - a
    if (rel @ out_).max() < -(rel @ out_).min():
        out_ = -out_
    u0, u1 = (rel @ along).min(), (rel @ along).max()
    v0, v1 = max((rel @ out_).min(), -0.6), (rel @ out_).max()
    centre = a + along * (u0 + u1) / 2 + out_ * (v0 + v1) / 2
    gap = np.abs(KEPT[:, :4] - np.array([*a, *a]))
    walk = min(KEPT[(gap[:, 0] + gap[:, 1] < 9) | (gap[:, 2] + gap[:, 3] < 9), 4], default=0)
    # The kerb line runs so that the pavement is always on its left.
    p, q = pts[0], pts[1]
    left = np.array([q.y - p.y, -(q.x - p.x)])
    if left @ out_ > 0:
        pts = pts[::-1]
    while walk > 0.5:
        band = LineString(pts).buffer(walk, cap_style="flat").difference(local).difference(g)
        if not len(LOT_TREE.query(band.buffer(-0.05), predicate="intersects")):
            break
        walk -= 0.25
    yaw = math.degrees(math.atan2(-out_[0], -out_[1]))
    rank = min(RANK[ALL[k]["highway"]] for k in CLASS_TREE.query(g, predicate="dwithin", distance=0.05))
    corners.append(f"{num(max(walk, 0), 2)},{rank}|" + ",".join(num(v, 2) for v in (*centre, yaw, u1 - u0, v1 - v0)) + "|" + ",".join(f"{num(p.x, 2)},{num(p.y, 2)}" for p in pts))
print("kerb corners", len(corners))
# Vacant land between the buildings: spots for gravel, shrubs and rubble, on a jittered 21 m grid, never on a lot or a pavement.
rng = random.Random(7)
vacant = []
walk_tree = STRtree([road_poly(i, WALK[i] + 0.6) for i in range(len(ALL))])
x0, z0, x1, z1 = BOUNDARY.bounds
inside = prep(BOUNDARY.buffer(-6))
gx = x0
while gx < x1:
    gz = z0
    while gz < z1:
        p = Point(gx + rng.uniform(-9, 9), gz + rng.uniform(-9, 9))
        kind, spin = rng.choices("gsrt", (45, 25, 14, 16))[0], rng.randrange(360)
        reach = {"g": 1.6, "s": 1.0, "r": 1.4, "t": 2.6}[kind]
        if inside.contains(p) and not len(walk_tree.query(p, predicate="dwithin", distance=reach)) and not len(LOT_TREE.query(p, predicate="dwithin", distance=reach)):
            vacant.append(f"{num(p.x, 1)},{num(p.y, 1)},{kind},{spin}")
        gz += 21
    gx += 21
print("vacant land spots", len(vacant))
for old in (ROOT / "src/worlddata").glob("Sidewalks*.luau"):
    old.unlink()
folder = ROOT / "src/shared/Config/Map/Streets"
folder.mkdir(exist_ok=True)
for old in folder.glob("*.luau"):
    old.unlink()
for label, items, per, note in (
    ("walks", rows, 1500, "x1,z1,x2,z2,width,جهة الشارع بالأمتار"),
    ("vacant", vacant, 4000, "أراضٍ فاضية: x,z بالأمتار، النوع g حصى s شجيرة r مخلفات t أثر سيارات، والاتجاه"),
    ("corners", corners, 1500, "عرض الرصيف، أهمية الشارع|صندوق الأسفلت x,z,yaw,w,d|نقاط حجر الرصيف، بالأمتار"),
):
    for part, k in enumerate(range(0, len(items), per)):
        body = "".join('\t"' + ";".join(items[q:q + 40]) + '",\n' for q in range(k, min(k + per, len(items)), 40))
        (folder / f"{label}_{part + 1}.luau").write_text(HEADER + f"-- {note}\nreturn {{\n" + body + "}\n")
ground = HEADER + "-- صفائح الأرض مع فتحات منحدرات الأنفاق (أمتار)\nreturn {\n\tplates = {\n"
ground += "".join("\t\t{" + ",".join(num(v, 3) for v in p) + "},\n" for p in plates) + "\t},\n\ttriangles = {\n"
ground += "".join("\t\t{" + ",".join(num(v, 3) for v in t) + "},\n" for t in tris) + "\t},\n}\n"
(ROOT / "src/worlddata/Ground.luau").write_text(ground)
