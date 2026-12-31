"""شعارات خيالية مرسومة من الصفر للسيارات الأربع: حلقة وداخلها رمز بارز."""

import numpy as np
import trimesh
from shapely.affinity import rotate, scale
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union


def _naseem():
    # ثلاث هبات نسيم متدرجة
    t = np.linspace(0, 1, 26)
    lines = []
    for y, a, b in ((0.3, -0.42, 0.5), (0.0, -0.62, 0.62), (-0.3, -0.5, 0.36)):
        x = a + (b - a) * t
        lines.append(LineString(np.c_[x, y + 0.1 * np.sin(t * np.pi * 2)]).buffer(0.07 - 0.0 * t[0]))
    return unary_union(lines)


def _saqr():
    # صقر فارد جناحيه
    wing = Polygon(
        [(0, 0.12), (0.2, 0.34), (0.52, 0.46), (0.78, 0.4), (0.58, 0.26), (0.62, 0.12), (0.42, 0.06), (0.4, -0.1), (0.2, -0.1), (0.12, -0.3), (0, -0.62)]
    )
    head = Polygon([(-0.09, 0.1), (-0.08, 0.36), (0.02, 0.46), (0.16, 0.38), (0.08, 0.3), (0.09, 0.1)])
    return unary_union([wing, scale(wing, -1, 1, origin=(0, 0)), head])


def _wanet():
    # بيت تحت سقف
    roof = Polygon([(-0.66, 0.02), (0, 0.56), (0.66, 0.02), (0.5, 0.02), (0, 0.4), (-0.5, 0.02)])
    walls = Polygon([(-0.4, -0.46), (-0.4, 0.0), (0, 0.3), (0.4, 0.0), (0.4, -0.46), (0.13, -0.46), (0.13, -0.08), (-0.13, -0.08), (-0.13, -0.46)])
    return unary_union([roof, walls])


def _barq():
    return rotate(
        Polygon([(0.16, 0.72), (-0.36, -0.08), (-0.04, -0.08), (-0.18, -0.72), (0.38, 0.14), (0.06, 0.14)]), -6, origin=(0, 0)
    )


SIGN = {"naseem": _naseem, "saqr": _saqr, "wanet": _wanet, "barq": _barq}


def badge(name, radius, y, z, tilt, rear):
    """يرجع (الحلقة والرمز البارز، القرص الأسود خلفهما)."""
    ring = Point(0, 0).buffer(1, 40).difference(Point(0, 0).buffer(0.84, 40))
    if name == "barq":
        ring = Polygon([(0, 1.05), (0.95, 0.5), (0.72, -0.62), (0, -1.05), (-0.72, -0.62), (-0.95, 0.5)])
        ring = ring.difference(scale(ring, 0.84, 0.84, origin=(0, 0)))
    shape = unary_union([ring, SIGN[name]()])
    pieces = []
    for polygon in getattr(shape, "geoms", [shape]):
        mesh = trimesh.creation.extrude_polygon(polygon.simplify(0.006), 0.14)
        pieces.append((np.asarray(mesh.vertices), np.asarray(mesh.faces)))
    disc = trimesh.creation.extrude_polygon(Point(0, 0).buffer(0.9, 24) if name != "barq" else scale(ring.convex_hull, 0.9, 0.9, origin=(0, 0)), 0.03)
    raised = _place(pieces, radius, y, z, tilt, rear)
    return raised, _place([(np.asarray(disc.vertices), np.asarray(disc.faces))], radius, y, z, tilt, rear)


def _place(pieces, radius, y, z, tilt, rear):
    v = np.concatenate([p[0] for p in pieces])
    offset = np.cumsum([0] + [len(p[0]) for p in pieces[:-1]])
    f = np.concatenate([p[1] + o for p, o in zip(pieces, offset)])
    v = v * radius
    # المستوى الأصلي وجهه ‎+Z (يمين القارئ ‎+X). للأمام نلفه نصف لفة حتى يواجه ‎-Z.
    if not rear:
        v = v * [-1, 1, -1]
    # ميلان الشعار مع ميلان السطح تحته
    return np.c_[v[:, 0], v[:, 1] * np.cos(tilt), v[:, 2] + v[:, 1] * np.sin(tilt)] + [0, y, z], f
