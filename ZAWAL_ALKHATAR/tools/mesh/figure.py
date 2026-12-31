"""يحوّل جسم MakeHuman إلى وقفة R15 (الذراعان والساقان للأسفل) بمقاس واحد للمفاصل، ويقسمه على الأطراف.

النتيجة بمحاور Roblox وبالـ stud: الأمام ‎-Z، يمين الشخصية ‎+X، والأرض y = 0.
"""

import numpy as np

import meshlib as ml

HEIGHT = 5.75
LIFT = 0.07  # سماكة النعل
FLIP = np.array([-1.0, 1.0, -1.0])
SIDES = {"L": "Left", "R": "Right"}

ARM = ["upperarm01", "upperarm02", "lowerarm01", "lowerarm02", "wrist"]
HAND = [f"metacarpal{i}" for i in range(1, 5)] + [f"finger{i}-{j}" for i in range(1, 6) for j in range(1, 4)]
FOOT = ["foot"] + [f"toe{i}-{j}" for i in range(1, 6) for j in range(1, 4)]


def unit(a):
    a = np.asarray(a, float)
    return a / np.linalg.norm(a, axis=-1, keepdims=True)


def turn(axis, degrees):
    a, t = unit(axis), np.radians(degrees)
    k = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + np.sin(t) * k + (1 - np.cos(t)) * k @ k


def between(a, b):
    """أقصر دوران من a إلى b."""
    a, b = unit(a), unit(b)
    axis = np.cross(a, b)
    if np.linalg.norm(axis) < 1e-9:
        return np.eye(3)
    return turn(axis, np.degrees(np.arctan2(np.linalg.norm(axis), a @ b)))


def frame(x, y):
    """إطار متعامد: المحور الأول x والثاني أقرب شيء إلى y."""
    x = unit(x)
    y = unit(np.asarray(y) - (np.asarray(y) @ x) * x)
    return np.stack([x, y, np.cross(x, y)], 1)


def stretch(axis, amount):
    a = unit(axis)
    return np.eye(3) + (amount - 1) * np.outer(a, a)


class Rig:
    """مواضع المفاصل المشتركة لكل الشخصيات، محسوبة من الرجل المرجعي."""

    def __init__(self, base, v):
        k = HEIGHT / np.ptp(v[np.unique(base.faces("body"))][:, 1])
        floor = v[np.unique(base.faces("body"))][:, 1].min()

        def at(bone):
            p = base.head_of(v, bone)
            return np.array([-p[0], p[1] - floor, -p[2]]) * k + [0, LIFT, 0]

        length = lambda a, b: np.linalg.norm(at(a) - at(b))  # noqa: E731
        ankle = np.array([0.42, at("foot.L")[1], 0.0])
        knee = ankle + length("lowerleg01.L", "foot.L") * unit([-0.02, 1, -0.02])
        hip = knee + length("upperleg01.L", "lowerleg01.L") * unit([-0.03, 1, 0.03])
        self.hip_drop = hip[1] - at("upperleg01.L")[1]
        rise = np.array([0, self.hip_drop, 0])
        shoulder = at("upperarm01.L") + rise
        shoulder[0] = abs(shoulder[0])
        elbow = shoulder + length("upperarm01.L", "lowerarm01.L") * unit([0.17, -1, 0.05])
        wrist = elbow + length("lowerarm01.L", "wrist.L") * unit([0.05, -1, -0.13])
        hand = wrist + 0.6 * unit([-0.03, -1, -0.08])
        self.k = k
        self.points = {
            "Hip": hip, "Knee": knee, "Ankle": ankle, "Shoulder": shoulder, "Elbow": elbow, "Wrist": wrist,
            "HandEnd": hand, "Waist": at("spine04") + rise, "Neck": at("neck01") + rise, "Head": at("head") + rise,
        }  # fmt: skip

    def joint(self, name, side="R"):
        p = self.points[name].copy()
        if side == "L":
            p[0] = -p[0]
        return p


def pose(base, v, rig, curl=1.0):
    """يرجع مواضع الرؤوس في وقفة R15."""
    body = np.unique(base.faces("body"))
    floor = v[body][:, 1].min()
    k = HEIGHT / np.ptp(v[body][:, 1])
    p = (v - [0, floor, 0]) * FLIP * k + [0, LIFT, 0]
    at = lambda bone: (base.head_of(v, bone) - [0, floor, 0]) * FLIP * k + [0, LIFT, 0]  # noqa: E731
    moves = {}  # العظمة -> (المصفوفة، المصدر، الهدف)

    waist, neck = at("spine04"), at("neck01")
    hips = (at("upperleg01.L") + at("upperleg01.R")) / 2
    hip_to = np.array([0, rig.points["Hip"][1], 0]) + [0, 0, hips[2]]
    waist_to = rig.points["Waist"]
    neck_to = rig.points["Neck"]
    lower = np.diag([1, (waist_to[1] - hip_to[1]) / (waist[1] - hips[1]), 1])
    upper = np.diag([1, (neck_to[1] - waist_to[1]) / (neck[1] - waist[1]), 1])
    for bone in base.bones:
        moves[bone] = (np.eye(3), neck, neck_to)
    for bone in ("root", "spine05", "pelvis.L", "pelvis.R"):
        moves[bone] = (lower, hips, hip_to)
    for bone in ("spine04", "spine03", "spine02", "spine01", "breast.L", "breast.R", "clavicle.L", "clavicle.R",
                 "shoulder01.L", "shoulder01.R"):  # fmt: skip
        moves[bone] = (upper, waist, waist_to)

    for s, side in (("L", "L"), ("R", "R")):
        b = lambda name: f"{name}.{s}"  # noqa: B023,E731
        J = lambda name: rig.joint(name, side)  # noqa: B023,E731
        # الساق
        a, c, d = at(b("upperleg01")), at(b("lowerleg01")), at(b("foot"))
        A, C, D = J("Hip"), J("Knee"), J("Ankle")
        thigh = stretch(C - A, np.linalg.norm(C - A) / np.linalg.norm(c - a)) @ between(c - a, C - A)
        shin = stretch(D - C, np.linalg.norm(D - C) / np.linalg.norm(d - c)) @ between(d - c, D - C)
        for bone in ("upperleg01", "upperleg02"):
            moves[b(bone)] = (thigh, a, A)
        for bone in ("lowerleg01", "lowerleg02"):
            moves[b(bone)] = (shin, c, C)
        # القدم تستوي وتتجه للأمام مع انفراج بسيط
        toe = at(b("toe3-1")) - d
        out = 1 if side == "R" else -1
        foot = turn([0, 1, 0], np.degrees(np.arctan2(toe[0], -toe[2]) - np.arctan2(out * 0.1, 1)))
        for bone in FOOT:
            if b(bone) in base.bones:
                moves[b(bone)] = (foot, d, D)
        # الذراع
        a, c, d, e = at(b("upperarm01")), at(b("lowerarm01")), at(b("wrist")), at(b("finger3-1"))
        A, C, D, E = J("Shoulder"), J("Elbow"), J("Wrist"), J("HandEnd")
        index, pinky = at(b("finger2-1")), at(b("finger5-1"))
        up = stretch(C - A, np.linalg.norm(C - A) / np.linalg.norm(c - a)) @ between(c - a, C - A)
        hand = frame(E - D, [0, 0, -1]) @ frame(e - d, index - pinky).T
        plain = between(d - c, D - C)
        # اللفة بين الساعد والكف تتوزع على طول الساعد
        rest = plain.T @ hand
        angle = np.arctan2((rest - rest.T)[[2, 0, 1], [1, 2, 0]] @ unit(d - c) / 2, (np.trace(rest) - 1) / 2)
        fore = stretch(D - C, np.linalg.norm(D - C) / np.linalg.norm(d - c))
        # عظام العضد: ربع لفة الساعد تبدأ من فوق الكوع
        moves[b("upperarm01")] = (up, a, A)
        moves[b("upperarm02")] = (up, a, A)
        moves[b("lowerarm01")] = (fore @ plain @ turn(d - c, np.degrees(angle) * 0.35), c, C)
        moves[b("lowerarm02")] = (fore @ plain @ turn(d - c, np.degrees(angle) * 0.8), c, C)
        for bone in ["wrist"] + HAND:
            if b(bone) in base.bones:
                moves[b(bone)] = (hand, d, D)
        # أصابع مرتخية
        across = unit(hand @ (index - pinky))
        inward = np.array([-out, 0, 0])
        bend = across if np.cross(across, [0, -1, 0]) @ inward > 0 else -across
        for finger in range(1, 6):
            parent, origin = hand, None
            if finger == 1:
                # الإبهام ينزل بجانب السبابة
                thumb = hand @ (at(b("finger1-3")) - at(b("finger1-1")))
                parent = between(thumb, [-0.2 * out, -1, -0.5]) @ hand
            angles = (6, 10, 14) if finger == 1 else (14 + 2 * finger, 26 + 2 * finger, 20)
            for part in range(1, 4):
                bone = b(f"finger{finger}-{part}")
                src = at(bone)
                dst = D + hand @ (src - d) if origin is None else origin[1] + parent @ (src - origin[0])
                parent = turn(bend, angles[part - 1] * curl) @ parent
                moves[bone] = (parent, src, dst)
                origin = (src, dst)

    out = np.zeros_like(p)
    total = np.zeros(len(p))
    for bone, (index, w) in base.weights.items():
        m, src, dst = moves[bone]
        out[index] += w[:, None] * ((p[index] - src) @ m.T + dst)
        total[index] += w
    free = total < 1e-6
    out[~free] /= total[~free, None]
    out[free] = p[free] - neck + neck_to  # العيون والرموش تتبع الرأس
    return out


REGION = {}
for _s in "LR":
    for _b in ("upperarm01", "upperarm02", "lowerarm01", "lowerarm02", "wrist", *HAND):
        REGION[f"{_b}.{_s}"] = "Arm" + _s
    for _b in ("upperleg01", "upperleg02", "lowerleg01", "lowerleg02", *FOOT):
        REGION[f"{_b}.{_s}"] = "Leg" + _s
for _b in ("root", "spine05", "spine04", "spine03", "spine02", "spine01", "pelvis.L", "pelvis.R", "breast.L", "breast.R",
           "clavicle.L", "clavicle.R", "shoulder01.L", "shoulder01.R"):  # fmt: skip
    REGION[_b] = "Trunk"


def regions(base):
    """وزن كل رأس في الجذع والرأس وكل ذراع وساق."""
    names = ["Trunk", "Head", "ArmL", "ArmR", "LegL", "LegR"]
    w = np.zeros((len(base.v), len(names)))
    for bone, (index, value) in base.weights.items():
        w[index, names.index(REGION.get(bone, "Head"))] += value
    w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
    return names, w
