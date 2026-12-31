"""الشماغ: محاكاة قماش مربع مطوي مثلثًا ينسدل على الرأس والأكتاف، ثم عقال فوقه."""

import numpy as np
from scipy.spatial import cKDTree

import meshlib as ml
from cloth import solid, tube
from figure import unit

SIDE = 3.75  # ضلع الشماغ (1.15 متر بمقاس الشخصية)
CELLS = 34


def simulate(points, normals, rig, steps=420, seed=2):
    """points وnormals سطح التصادم (الرأس والرقبة والثوب)."""
    tree = cKDTree(points)
    head = rig.points["Head"]
    n = CELLS + 1
    h = SIDE / CELLS
    i, j = np.meshgrid(np.arange(n), np.arange(n), indexing="ij")
    live = i + j <= CELLS
    index = np.full((n, n), -1)
    index[live] = np.arange(live.sum())
    a, b = i[live] * h, j[live] * h
    # u على طول الطرف الأمامي، وv للخلف باتجاه رأس المثلث
    u, v = (a - b) / np.sqrt(2), (SIDE - a - b) / np.sqrt(2)
    brow = head[1] + 0.355  # خط الجبهة
    cy, cz = head[1] + 0.19, head[2] + 0.13  # مركز الجمجمة
    # البداية ملفوفة فوق الرأس بدون ملامسته: من الجبهة إلى القمة إلى الخلف، والجوانب نازلة
    turn = np.clip(v / 0.6, 0, 2.6)
    start = np.arctan2(brow - cy, 0.56)
    rest = np.maximum(v - 0.6 * 2.6, 0)
    y = cy + 0.6 * np.sin(np.minimum(start + turn, np.pi * 0.86)) - rest * 0.8
    z = cz - 0.6 * np.cos(np.minimum(start + turn, np.pi * 0.86)) + rest * 0.5
    out = np.maximum(np.abs(u) - 0.42, 0)
    x = np.c_[np.sign(u) * (np.minimum(np.abs(u), 0.42) + out * 0.3), y - out * 0.93, z]
    # الطرف الأمامي مثبت على الجبهة حتى الصدغين
    edge = (v < 1e-6) & (np.abs(u) < 0.5)
    theta = u[edge] / 0.4
    height = brow - 0.05 * theta**2
    skull = points[points[:, 1] > head[1] + 0.1]
    angle = np.arctan2(skull[:, 0], -(skull[:, 2] - cz))
    reach = [
        np.hypot(p[:, 0], p[:, 2] - cz).max()
        for p in (skull[(np.abs(angle - t) < 0.22) & (np.abs(skull[:, 1] - y0) < 0.07)] for t, y0 in zip(theta, height))
    ]
    reach = np.array(reach) + 0.03
    x[edge] = np.c_[reach * np.sin(theta), height, cz - reach * np.cos(theta)]
    groups = []

    def pairs(di, dj, stiff):
        p = live & np.roll(np.roll(live, -di, 0), -dj, 1)
        p[max(n - di, 0) :, :] = False
        if dj > 0:
            p[:, n - dj :] = False
        elif dj < 0:
            p[:, :-dj] = False
        for parity in range(2):
            key = (i // max(di, 1) if di else j // abs(dj)) % 2 == parity
            s = np.argwhere(p & key)
            if len(s):
                groups.append((index[s[:, 0], s[:, 1]], index[s[:, 0] + di, s[:, 1] + dj], h * np.hypot(di, dj), stiff))

    for di, dj, stiff in ((1, 0, 1.0), (0, 1, 1.0), (1, 1, 0.5), (1, -1, 0.5), (2, 0, 0.12), (0, 2, 0.12)):
        pairs(di, dj, stiff)
    def collide(x, weight):
        dist, near = tree.query(x, k=3)
        w = 1 / np.maximum(dist, 1e-4)
        w /= w.sum(1, keepdims=True)
        q = np.einsum("nk,nkc->nc", w, points[near])
        m = unit(np.einsum("nk,nkc->nc", w, normals[near]))
        gap = np.einsum("nc,nc->n", x - q, m)
        hit = (gap < 0.035) & (dist[:, 0] < 0.4) & (weight > 0)
        x = x.copy()
        x[hit] += m[hit] * (0.035 - gap[hit])[:, None]
        return x, hit, m, gap

    old = x.copy()
    weight = np.where(edge, 0.0, 1.0)
    rng = np.random.default_rng(seed)
    frozen = None
    for step in range(steps):
        speed = (x - old) * 0.965
        old = x.copy()
        pull = np.array([0, -0.0042, 0]) * np.ones_like(x)
        # الأطراف الأمامية تروح للصدر، والباقي للخلف
        side = np.clip((np.abs(u) - 0.9) / 0.6, 0, 1) * np.clip(1 - v / 0.9, 0, 1)
        pull[:, 2] += np.where(step < 260, -0.0022 * side + 0.0012 * np.clip(v - 0.8, 0, 1), 0)
        pull[:, 0] += np.where(step < 260, -0.0011 * np.sign(u) * side, 0) + rng.normal(0, 0.0002, len(x))
        x = x + (speed + pull) * weight[:, None]
        for turn_ in range(9):
            if turn_ % 3 == 2:
                x = collide(x, weight)[0]
            for p, q, length, stiff in groups:
                d = x[q] - x[p]
                now = np.linalg.norm(d, axis=1)
                wp, wq = weight[p], weight[q]
                k = stiff * (now - length) / np.maximum(now * (wp + wq), 1e-9)
                k = np.where(wp + wq > 0, k, 0)[:, None]
                x[p] += k * wp[:, None] * d
                x[q] -= k * wq[:, None] * d
        x, hit, m, gap = collide(x, weight)
        # احتكاك
        slip = x[hit] - old[hit]
        old[hit] += 0.75 * (slip - np.einsum("nc,nc->n", slip, m[hit])[:, None] * m[hit])
        if step == 200 and frozen is None:
            # العقال يثبت القماش الملامس للرأس
            frozen = (x[:, 1] > brow - 0.05) & (gap < 0.08)
            weight = np.where(frozen | edge, 0.0, 1.0)
    return x, index, live


def refine(x, index, live, times=1):
    """يضاعف دقة الشبكة بمتوسطات ناعمة."""
    n = index.shape[0]
    grid = np.full((n, n, 3), np.nan)
    grid[live] = x
    for _ in range(times):
        m = 2 * n - 1
        fine = np.full((m, m, 3), np.nan)
        fine[::2, ::2] = grid
        fine[1::2, ::2] = (grid[:-1] + grid[1:]) / 2
        fine[::2, 1::2] = (grid[:, :-1] + grid[:, 1:]) / 2
        fine[1::2, 1::2] = (grid[1:, :-1] + grid[:-1, 1:]) / 2
        smooth = fine.copy()
        for _ in range(2):
            around = np.stack([np.roll(smooth, s, a) for s in (1, -1) for a in (0, 1)])
            ok = ~np.isnan(around).any(0).any(-1)
            ok[[0, -1]] = False
            ok[:, [0, -1]] = False
            smooth[ok] = 0.5 * smooth[ok] + 0.5 * around.mean(0)[ok]
        grid, n = smooth, m
    return grid


def build(points, normals, rig):
    x, index, live = simulate(points, normals, rig)
    grid = refine(x, index, live)
    n = grid.shape[0]
    flat = grid.reshape(-1, 3)
    size = n - 1
    i, j = np.meshgrid(np.arange(size), np.arange(size), indexing="ij")
    full = i + j < size - 1
    half = i + j == size - 1
    at = lambda p, q: p * n + q  # noqa: E731
    faces = np.concatenate(
        [
            np.c_[at(i, j)[full], at(i + 1, j)[full], at(i + 1, j + 1)[full]],
            np.c_[at(i, j)[full], at(i + 1, j + 1)[full], at(i, j + 1)[full]],
            np.c_[at(i, j)[half], at(i + 1, j)[half], at(i, j + 1)[half]],
        ]
    )
    ci, cj = (np.concatenate([k[full], k[full], k[half]]) for k in (i, j))
    red = ((ci + cj) % 2 == 0) & (ci > 1) & (cj > 1)
    v = np.where(np.isnan(flat), 0, flat)
    t = v[faces]
    out = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    away = t.mean(1) - (rig.points["Head"] + [0, 0.1, 0.1])
    if np.einsum("nc,nc->", out, away) < 0:
        faces = faces[:, ::-1]
    normal = ml.corner_normals(v, faces, 85)

    def part(mask):
        used, inverse = np.unique(faces[mask], return_inverse=True)
        return ml.Shape(v[used], inverse.reshape(-1, 3), normal[mask])

    return {"Cloth": part(~red), "Check": part(red), "Cord": cord(v[np.unique(faces)], rig)}


def cord(cloth, rig):
    """العقال: حلقتان سوداوان مائلتان قليلًا للخلف."""
    head = rig.points["Head"]
    center = head + [0, 0.4, 0.12]
    up = unit([0, 1, 0.16])
    x = np.array([1.0, 0, 0])
    z = np.cross(x, up)
    theta = np.linspace(0, 2 * np.pi, 40, endpoint=False)
    pieces = []
    for lift in (0.0, 0.072):
        p = cloth - (center + up * lift)
        near = np.abs(p @ up) < 0.06
        a = np.arctan2(p[near] @ x, p[near] @ z)
        r = np.hypot(p[near] @ x, p[near] @ z)
        found = [r[np.abs((a - t + np.pi) % (2 * np.pi) - np.pi) < 0.25] for t in theta]
        known = np.array([len(q) > 0 for q in found])
        assert known.sum() > 20, "القماش ما غطى الرأس عند العقال"
        radius = np.interp(theta, theta[known], [np.median(q) for q in found if len(q)], period=2 * np.pi)
        for _ in range(4):
            radius = 0.5 * radius + 0.25 * (np.roll(radius, 1) + np.roll(radius, -1))
        radius += 0.012
        out = np.sin(theta)[:, None] * x + np.cos(theta)[:, None] * z
        ring = []
        for s in np.linspace(0, 2 * np.pi, 9):
            ring.append(center + up * (lift + 0.04 * np.sin(s)) + out * (radius + 0.04 * np.cos(s))[:, None])
        c = tube(ring, np.zeros(6))
        t = c.v[c.f]
        if np.einsum("nc,nc->", np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), t.mean(1) - center) < 0:
            c.f = c.f[:, ::-1]
        pieces.append(solid(*ml.weld(c.v, c.f, 5), np.zeros(6)))
    v, f = ml.join([(c.v, c.f) for c in pieces])
    return ml.Shape(v, f, crease=80)
