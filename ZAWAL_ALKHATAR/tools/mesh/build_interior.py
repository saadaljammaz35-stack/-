"""مقصورة ناعمة مرسومة من الصفر ومشتركة بين كل السيارات: مقعد، طبلون، مقود، كونسول، كسوة باب.

  python3 tools/mesh/build_interior.py [مجلد المعاينة]
"""

import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import meshlib as ml  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ROOT, "src", "shared", "Meshes", "Cars")


def rounded(size, radius, n=6, bend=None):
    """صندوق بحواف دائرية. bend دالة تشكّل النقاط بعد البناء."""
    half = np.array(size, float) / 2
    radius = np.minimum(np.full(3, radius, float), half * 0.98)
    # نقاط أكثر قرب الحواف
    line = np.sin(np.linspace(-1, 1, 2 * n + 1) * np.pi / 2)
    vertices, faces = [], []
    for axis in range(3):
        for sign in (-1, 1):
            start = len(vertices)
            u, v = (axis + 1) % 3, (axis + 2) % 3
            for a in line:
                for b in line:
                    p = np.zeros(3)
                    p[axis], p[u], p[v] = sign, a, b
                    vertices.append(p)
            m = len(line)
            for i in range(m - 1):
                for j in range(m - 1):
                    q = [start + i * m + j, start + (i + 1) * m + j, start + (i + 1) * m + j + 1, start + i * m + j + 1]
                    if sign < 0:
                        q = q[::-1]
                    faces += [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]
    p = np.array(vertices) * half
    core = np.clip(p, -(half - radius), half - radius)
    out = (p - core) / radius
    length = np.linalg.norm(out, axis=1, keepdims=True)
    p = core + radius * out / np.maximum(length, 1e-9)
    if bend is not None:
        p = bend(p)
    return p, np.array(faces)


def moved(piece, offset, pitch=0.0, yaw=0.0):
    v, f = piece
    c, s = np.cos(pitch), np.sin(pitch)
    v = v @ np.array([[1, 0, 0], [0, c, -s], [0, s, c]]).T
    c, s = np.cos(yaw), np.sin(yaw)
    v = v @ np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]).T
    return v + np.array(offset), f


def tube(points, radius, sides=8, closed=False):
    points = np.array(points, float)
    n = len(points)
    vertices, faces = [], []
    for i in range(n):
        ahead = points[(i + 1) % n] if closed or i < n - 1 else points[i]
        behind = points[i - 1] if closed or i > 0 else points[i]
        t = ahead - behind
        t /= np.linalg.norm(t)
        a = np.cross(t, [0.13, 0.2, 1.0])
        a /= np.linalg.norm(a)
        b = np.cross(t, a)
        for k in range(sides):
            angle = 2 * np.pi * k / sides
            vertices.append(points[i] + radius * (np.cos(angle) * a + np.sin(angle) * b))
    for i in range(n if closed else n - 1):
        for k in range(sides):
            a, b = i * sides + k, i * sides + (k + 1) % sides
            c, d = ((i + 1) % n) * sides + k, ((i + 1) % n) * sides + (k + 1) % sides
            faces += [[a, c, d], [a, d, b]]
    return np.array(vertices), np.array(faces)


def ring(radius, thick, segments=40, sides=9):
    angle = np.linspace(0, 2 * np.pi, segments, endpoint=False)
    vertices, faces = [], []
    for a in angle:
        for k in range(sides):
            b = 2 * np.pi * k / sides
            r = radius + thick * np.cos(b)
            vertices.append([r * np.cos(a), r * np.sin(a), thick * np.sin(b)])
    for i in range(segments):
        for k in range(sides):
            a, b = i * sides + k, i * sides + (k + 1) % sides
            c, d = ((i + 1) % segments) * sides + k, ((i + 1) % segments) * sides + (k + 1) % sides
            faces += [[a, c, d], [a, d, b]]
    return np.array(vertices), np.array(faces)


def outward(piece):
    """يضمن أن الوجوه للخارج (حجم موجب)."""
    v, f = piece
    t = v[f]
    volume = np.einsum("nc,nc->n", t[:, 0], np.cross(t[:, 1], t[:, 2])).sum()
    return (v, f) if volume > 0 else (v, f[:, ::-1])


def make(pieces, budget=99999, crease=48):
    v, f = ml.weld(*ml.join([outward(p) for p in pieces]), digits=4)
    return ml.Shape.reduced(v, f, budget, crease, worst=0.02, bend=0.05)


def seat():
    """الأصل مركز قطعة المقعد (1.9 × 0.4 × 1.9)، والوجه جهة ‎-Z."""

    def cushion(p):
        x, y, z = p.T
        side = np.clip((np.abs(x) - 0.52) / 0.36, 0, 1)
        y = y + np.where(y > 0, 0.15 * side**1.5 - 0.05 * (1 - side) * np.cos(z * 1.4), 0)
        return np.c_[x, y, z]

    def back(p):
        x, y, z = p.T
        side = np.clip((np.abs(x) - 0.45) / 0.4, 0, 1)
        waist = 1 - 0.1 * np.clip((y - 0.5) / 0.8, 0, 1)
        z = z - np.where(z < 0, 0.17 * side**1.5 * np.clip(1 - np.abs(y + 0.2) / 1.3, 0.1, 1), 0)
        z = z + 0.06 * np.cos(y * 1.5)
        return np.c_[x * waist, y, z]

    leather = [
        moved(rounded((1.86, 0.52, 1.95), 0.17, bend=cushion), (0, 0.0, 0)),
        moved(rounded((1.84, 2.5, 0.42), 0.17, bend=back), (0, 1.35, 1.05), pitch=np.radians(10)),
        moved(rounded((0.98, 0.56, 0.32), 0.14, 5), (0, 2.86, 1.33), pitch=np.radians(8)),
        moved(rounded((1.7, 0.3, 1.7), 0.05, 2), (0, -0.33, 0)),
    ]
    trim = [
        tube([(x, 2.35, 1.25), (x, 2.72, 1.32)], 0.035, 7) for x in (-0.24, 0.24)
    ] + [moved(rounded((0.14, 0.4, 1.3), 0.06, 2), (x, -0.1, 0.1)) for x in (-0.98, 0.98)]
    # خياطة: خطان على طول المقعد والظهر
    stitch = []
    for x in (-0.42, 0.42):
        stitch.append(tube([(x, 0.26, z) for z in np.linspace(-0.78, 0.7, 8)], 0.014, 4))
    return make(leather, 1500), make(trim, 200), make(stitch)


def dash(width=5.4):
    """الأصل مركز قطعة الطبلون. العرض 5.4 ويتمدد حسب السيارة."""
    # مقطع جانبي (z للخلف، y للأعلى)، من تحت الزجاج إلى ركبة السائق
    profile = np.array(
        [
            (-1.05, 0.36), (-0.6, 0.47), (-0.1, 0.5), (0.34, 0.46), (0.62, 0.36), (0.74, 0.2),
            (0.72, 0.04), (0.6, -0.1), (0.52, -0.3), (0.46, -0.52), (0.3, -0.62), (-0.4, -0.62),
        ]
    )  # fmt: skip
    t = np.linspace(0, 1, 46)
    base = np.linspace(0, 1, len(profile))
    from scipy.interpolate import PchipInterpolator

    curve = np.c_[PchipInterpolator(base, profile[:, 0])(t), PchipInterpolator(base, profile[:, 1])(t)]
    xs = np.linspace(-width / 2, width / 2, 41)
    vertices, faces = [], []
    for x in xs:
        u = x / (width / 2)
        # انحناء خفيف: الأطراف ترجع للأمام
        for z, y in curve:
            vertices.append((x, y - 0.05 * u**4, z - 0.16 * u**2 * (z + 1.05) / 1.8 + 0.12 * np.exp(-((x / 0.75) ** 4)) * (z > 0.3)))
    m = len(curve)
    for i in range(len(xs) - 1):
        for j in range(m - 1):
            a, b = i * m + j, (i + 1) * m + j
            faces += [[a, b, b + 1], [a, b + 1, a + 1]]
    top = (np.array(vertices), np.array(faces))
    # فتحات المكيف وشريط معدني
    vents, slats = [], []
    for x in (-2.42, -0.82, 0.82, 2.42):
        z = 0.62 - 0.16 * (x / 2.7) ** 2 + (0.1 if abs(x) < 1 else 0)
        vents.append(moved(rounded((0.56 if abs(x) > 1 else 0.42, 0.24, 0.16), 0.05, 2), (x, 0.17, z + 0.08), pitch=-0.25))
        for k in (-0.06, 0, 0.06):
            slats.append(moved(rounded((0.46 if abs(x) > 1 else 0.34, 0.022, 0.03), 0.008, 1), (x, 0.17 + k, z + 0.17), pitch=-0.25))
    strip = [
        moved(rounded((1.45, 0.03, 0.03), 0.012, 2), (s * 1.65, -0.03, 0.62), yaw=s * 0.1) for s in (-1, 1)
    ]
    glove = [moved(rounded((1.35, 0.42, 0.06), 0.05, 3), (1.6, -0.3, 0.5), pitch=-0.2)]
    v, f = ml.join([top])
    shape = ml.Shape.reduced(*ml.weld(v, f, digits=4), 1500, 60, worst=0.02, bend=0.05)
    if shape.n[:, :, 1].sum() < 0:
        shape = ml.Shape.reduced(v, f[:, ::-1], 1500, 60, worst=0.02, bend=0.05)
    return ml.Shape.merge([shape, make(glove, 120)]), make(vents, 260), make(slats + strip, 420)


def hood():
    """بروز فوق عداد السرعة. الأصل مركز قطعة العداد ووجهها للسائق (+Z)."""
    vertices, faces = [], []
    arcs = np.linspace(0, np.pi, 19)
    for z, r in ((0.16, 1.0), (0.2, 1.035), (0.12, 1.07), (-0.25, 1.05), (-0.75, 0.86)):
        for a in arcs:
            vertices.append((0.98 * r * np.cos(a), -0.26 + 0.62 * r * np.sin(a) ** 0.62, z))
    m = len(arcs)
    for i in range(4):
        for j in range(m - 1):
            a, b = i * m + j, (i + 1) * m + j
            faces += [[a, b, b + 1], [a, b + 1, a + 1]]
    v, f = np.array(vertices), np.array(faces)
    s = ml.Shape(v, f, crease=60)
    if s.n[m : 2 * m, :, 1].sum() < 0:
        s = ml.Shape(v, f[:, ::-1], crease=60)
    return s


def console():
    """الأصل مركز الكونسول (0.9 × 0.9 × 3.4)."""
    body = [
        moved(rounded((0.88, 0.8, 3.3), 0.1, 4), (0, -0.05, 0)),
        moved(rounded((0.84, 0.24, 1.15), 0.1, 4), (0, 0.44, 1.05)),
    ]
    trim = [moved(rounded((0.66, 0.05, 1.5), 0.02, 2), (0, 0.36, -0.55))]
    for z in (0.12, -1.35):
        trim.append(moved(ring(0.15, 0.022, 20, 5), (0, 0.4, z), pitch=np.pi / 2))
    lever = [
        tube([(0, 0.35, -0.75), (0, 0.62, -0.7)], 0.045, 7),
        moved(rounded((0.2, 0.26, 0.24), 0.09, 4), (0, 0.72, -0.68)),
    ]
    return make(body + lever, 700), make(trim, 320)


def steering():
    """الأصل مركز المقود ووجهه للسائق (+Z)."""
    grip = [ring(0.66, 0.062, 44, 9)]
    pad = [
        moved(rounded((0.52, 0.42, 0.16), 0.1, 4), (0, -0.02, 0.05)),
        moved(rounded((0.42, 0.13, 0.07), 0.04, 2), (-0.43, 0.02, 0.0)),
        moved(rounded((0.42, 0.13, 0.07), 0.04, 2), (0.43, 0.02, 0.0)),
        moved(rounded((0.13, 0.42, 0.07), 0.04, 2), (0, -0.42, 0.0)),
        tube([(0, 0, 0), (0, 0, -0.9)], 0.13, 10),
    ]
    trim = [
        moved(rounded((0.17, 0.09, 0.03), 0.014, 2), (x, 0.02, 0.045)) for x in (-0.38, 0.38)
    ] + [moved(ring(0.075, 0.011, 18, 5), (0, 0.0, 0.135))]
    return make(grip + pad, 1500), make(trim, 300)


def door_card():
    """الأصل مركز كسوة الباب الأيسر: السماكة X والارتفاع Y والطول Z، ووجهها للداخل (+X). مقاسها 0.3 × 2.4 × 3.8."""

    def swell(p):
        x, y, z = p.T
        x = x + np.where(x > 0, 0.05 * np.sin((y + 1.2) * 2.4) + 0.08 * np.exp(-(((y - 0.35) / 0.22) ** 2)), 0)
        return np.c_[x, y, z]

    card = [
        rounded((0.16, 2.4, 3.8), 0.06, 9, bend=swell),
        moved(rounded((0.3, 0.17, 1.9), 0.08, 4), (0.2, 0.3, 0.25)),
        moved(rounded((0.24, 0.42, 1.5), 0.06, 3), (0.12, -0.88, -0.1)),
    ]
    trim = [
        moved(rounded((0.05, 0.1, 0.42), 0.02, 2), (0.17, 0.72, -1.05)),
        moved(rounded((0.03, 0.04, 2.9), 0.012, 1), (0.13, 0.52, 0)),
        moved(rounded((0.1, 0.04, 0.5), 0.015, 1), (0.24, 0.4, -0.35)),
    ]
    speaker = moved(ring(0.3, 0.02, 22, 5), (0, 0, 0))
    v = np.c_[speaker[0][:, 2] + 0.1, speaker[0][:, 1] - 0.62, speaker[0][:, 0] - 1.35]
    trim.append((v, speaker[1]))
    return make(card, 700), make(trim, 260)


def main():
    leather, frame, stitch = seat()
    top, vents, slats = dash()
    body, tray = console()
    grip, badge = steering()
    card, card_trim = door_card()
    shapes = {
        "Seat.Leather": leather,
        "Seat.Dark": frame,
        "Seat.Stitch": stitch,
        "Dash.Soft": top,
        "Dash.Dark": vents,
        "Dash.Chrome": slats,
        "Hood.Soft": hood(),
        "Console.Soft": body,
        "Console.Chrome": tray,
        "Steering.Grip": grip,
        "Steering.Chrome": badge,
        "Card.Soft": card,
        "Card.Chrome": card_trim,
    }
    for name, s in shapes.items():
        print(name, len(s.f), np.round(np.r_[s.bounds], 2))
    print(ml.write(OUT, "interior", shapes, "مقصورة السيارات، تصميم أصلي لهذه اللعبة"))
    if len(sys.argv) > 1:
        look = {"Leather": ((0.22, 0.13, 0.07), 0, 0.5, 1), "Soft": ((0.05, 0.045, 0.04), 0, 0.7, 1), "Grip": ((0.02, 0.02, 0.02), 0, 0.5, 1), "Dark": ((0.01, 0.01, 0.01), 0, 0.5, 1), "Stitch": ((0.6, 0.5, 0.4), 0, 0.8, 1), "Chrome": ((0.7, 0.7, 0.72), 1, 0.25, 1)}  # fmt: skip
        for group in ("Seat", "Dash", "Steering", "Console", "Card", "Hood"):
            ml.glb(
                os.path.join(sys.argv[1], f"in_{group}.glb"),
                {k: s for k, s in shapes.items() if k.startswith(group)},
                lambda k: look[k.split(".")[1]],
            )


if __name__ == "__main__":
    main()
