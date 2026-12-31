"""الرؤوس: بشرة، شفاه، عيون، رموش، حواجب، شعر قصير، ولحى بثلاثة أطوال. المناطق معرّفة مرة واحدة على الوجه المرجعي."""

import numpy as np
from scipy.spatial import cKDTree

import meshlib as ml
from cloth import Cloth, waves
from figure import unit

# حدود بمحاور الوجه المرجعي بالديسيمتر: (z للأمام، y فوق)
SCALP = [(2.2, 8.84), (1.42, 8.84), (1.2, 8.78), (1.06, 8.6), (0.94, 8.38), (0.86, 8.16), (0.83, 7.9), (0.71, 7.9),
         (0.69, 8.16), (0.6, 8.27), (0.46, 8.29), (0.31, 8.16), (0.25, 7.92), (0.2, 7.68), (0.02, 7.46), (-0.4, 7.34),
         (-1.4, 7.32), (-1.4, 10), (2.2, 10)]  # fmt: skip
BEARD = [(0.86, 8.0), (0.9, 7.78), (1.04, 7.62), (1.2, 7.5), (1.3, 7.56), (1.45, 7.64), (2.2, 7.64), (2.2, 6.6), (1.0, 6.9),
         (0.86, 7.0), (0.74, 7.16), (0.66, 7.4), (0.68, 7.75), (0.73, 8.0)]  # fmt: skip


def polygon(p, corners):
    """المسافة عن حدود مضلع، موجبة داخله."""
    c = np.array(corners, float)
    a, b = c, np.roll(c, -1, 0)
    best = np.full(len(p), 1e9)
    inside = np.zeros(len(p), bool)
    for s, e in zip(a, b):
        d = e - s
        t = np.clip(((p - s) @ d) / (d @ d), 0, 1)
        best = np.minimum(best, np.linalg.norm(p - s - t[:, None] * d, axis=1))
        crosses = (s[1] > p[:, 1]) != (e[1] > p[:, 1])
        with np.errstate(divide="ignore", invalid="ignore"):
            x = s[0] + (p[:, 1] - s[1]) / (e[1] - s[1]) * d[0]
        inside ^= crosses & (p[:, 0] < x)
    return np.where(inside, best, -best)


MOUTH = [(-0.245, 7.41), (-0.14, 7.462), (-0.055, 7.488), (0, 7.468), (0.055, 7.488), (0.14, 7.462), (0.245, 7.41),
         (0.16, 7.345), (0.08, 7.306), (0, 7.298), (-0.08, 7.306), (-0.16, 7.345)]  # fmt: skip


def lips(ref):
    return np.where(ref[:, 2] > 1.2, polygon(ref[:, :2], MOUTH), -1)


def brows(ref, soft=False):
    x, y, z = np.abs(ref[:, 0]), ref[:, 1], ref[:, 2]
    middle = np.interp(x, [0.1, 0.22, 0.36, 0.46, 0.55], [8.225, 8.262, 8.285, 8.262, 8.205])
    half = np.interp(x, [0.085, 0.13, 0.3, 0.45, 0.56], [0.008, 0.034, 0.03, 0.02, 0.012])
    if soft:  # حاجب نسائي: أرفع، وطرفه الداخلي مرفوع
        middle = np.interp(x, [0.1, 0.22, 0.36, 0.46, 0.55], [8.265, 8.283, 8.3, 8.285, 8.235])
        half = half * 0.66
    field = half - np.abs(y - middle)
    return np.where((z > 0.9) & (x > 0.085) & (x < 0.56), field, -np.abs(field) - 0.02)


def ears(ref):
    """قريب من صفر عند الأذن، لأن الشعر يلتف حولها."""
    x, y, z = np.abs(ref[:, 0]), ref[:, 1], ref[:, 2]
    away = np.sqrt(((z - 0.5) / 0.2) ** 2 + ((y - 7.95) / 0.31) ** 2)
    return np.where(x > 0.52, away - 1, 5)


def sphere(center, radius, pole, spread, rings=8, sides=18):
    """قبعة كروية حول اتجاه معيّن."""
    pole = unit(pole)
    a = unit(np.cross(pole, [0, 1, 0]))
    b = np.cross(a, pole)
    points, faces = [center + radius * pole], []
    for i in range(1, rings + 1):
        t = spread * i / rings
        for j in range(sides):
            s = 2 * np.pi * j / sides
            points.append(center + radius * (np.cos(t) * pole + np.sin(t) * (np.cos(s) * a + np.sin(s) * b)))
    for j in range(sides):
        faces.append([0, 1 + j, 1 + (j + 1) % sides])
    for i in range(rings - 1):
        for j in range(sides):
            p, q = 1 + i * sides + j, 1 + i * sides + (j + 1) % sides
            faces += [[p, p + sides, q + sides], [p, q + sides, q]]
    points, faces = np.array(points), np.array(faces)
    t = points[faces]
    out = np.einsum("nc,nc->n", np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), t.mean(1) - center) < 0
    faces[out] = faces[out][:, ::-1]
    return points, faces


def shell(head, r, area, thick, taper, bump=None, budget=700):
    """طبقة شعر فوق الجلد تنتهي بسماكة صفر عند حدودها. area وbump دالتان على الوجه المرجعي."""
    faces = head.f[(area(r) > -0.15)[head.f].any(1)]
    used, inverse = np.unique(faces, return_inverse=True)
    piece = Cloth(head.v[used], inverse.reshape(-1, 3), np.c_[head.normals()[used], r[used]]).subdivide()
    piece = piece.clip(area(piece.w[:, 3:6]))
    n, at = unit(piece.w[:, :3]), piece.w[:, 3:6]
    grow = np.clip(area(at) / taper, 0, 1) ** 0.55
    piece.v = piece.v + n * (0.003 + thick * grow * (1 + (bump(at) if bump else 0)))[:, None]
    return ml.Shape.reduced(piece.v, piece.f, budget, 60, worst=0.012, bend=0.04)


def build(base, ref, posed, cuts, face_budget=3400, soft=False):
    """يرجع أشكال الرأس بمحاور الشخصية."""
    names_w = base.region_weights
    body = base.faces("body")
    head_w = names_w[:, 1]
    faces = body[(head_w[body] > 0.02).all(1)]
    head = Cloth(posed, faces, names_w).compact()
    used = np.unique(faces)
    r = ref[used]
    skin = cuts.split(Cloth(head.v, head.f, np.c_[head.w, lips(r)]), "Head", crease=70)
    lip = skin.w[:, -1]
    out = {}
    face = Cloth(skin.v, skin.f, skin.w).clip(-lip)
    out["Skin"] = ml.Shape.reduced(face.v, face.f, face_budget, 70, worst=0.012, bend=0.05)
    mouth = Cloth(skin.v, skin.f, skin.w).clip(lip)
    out["Lips"] = ml.Shape.reduced(mouth.v, mouth.f, 260, 70, worst=0.008, bend=0.05)
    out["Brow"] = shell(head, r, lambda q: brows(q, soft), 0.009, 0.03, None, 200)

    # العيون
    white, iris, pupil = [], [], []
    for side in "lr":
        ids = np.unique(base.faces(f"helper-{side}-eye"))
        p = posed[ids]
        center = (p.min(0) + p.max(0)) / 2
        radius = np.ptp(p, axis=0)[:2].mean() / 2
        gaze = unit([0.02 if side == "l" else -0.02, -0.02, -1])
        white.append(sphere(center, radius, gaze, 1.5))
        iris.append(sphere(center + gaze * radius * 0.02, radius, gaze, 0.5, 3, 20))
        pupil.append(sphere(center + gaze * radius * 0.04, radius, gaze, 0.21, 2, 14))
    out["White"], out["Iris"], out["Pupil"] = (ml.Shape(*ml.join(x), crease=80) for x in (white, iris, pupil))
    # الرموش العليا فقط، ونقصّرها بتقريبها من الجفن
    lash = base.f[np.char.find(base.group, "eyelashes-2") >= 0]
    lv, lf = ml.compact(posed, lash)
    near, index = cKDTree(posed[used]).query(lv)
    lv = lv + (posed[used][index] - lv) * np.clip(near / 0.012, 0, 0.55)[:, None] - [0, 0, 0.001]
    out["Lash"] = ml.Shape(lv, lf, crease=80)

    # الشعر واللحية
    def scalp(q):
        return np.minimum(polygon(q[:, [2, 1]], SCALP), ears(q) * 0.25)

    def locks(q):
        """الخصلات تنزل من قمة الرأس، وأعلى الرأس أطول من الجوانب."""
        around = np.arctan2(q[:, 0], q[:, 2] - 0.1)
        tall = np.clip((q[:, 1] - 8.2) / 0.8, 0, 1)
        strand = np.sin(around * 23 + q[:, 1] * 3) * 0.05 + np.sin(around * 41 + 1 - q[:, 1] * 5) * 0.035
        return strand * 1.4 + 0.75 * tall + 0.08 * waves(q, 11, 0.3, count=7)

    def beard(q):
        mouth = np.where(q[:, 2] > 1.1, -lips(q) - 0.014, 1)
        return np.minimum(np.minimum(polygon(q[:, [2, 1]], BEARD), mouth), ears(q) * 0.25)

    def curls(q):
        return np.clip((7.5 - q[:, 1]) / 0.4, 0, 1) * 0.9 + 0.12 * waves(q, 5, 0.12, (1, 1.8, 1), 7)

    out["Hair"] = shell(head, r, scalp, 0.034, 0.2, locks, 1500)
    out["BeardShort"] = shell(head, r, beard, 0.007, 0.08, None, 700)
    out["BeardFull"] = shell(head, r, beard, 0.026, 0.14, curls, 1000)
    return out
