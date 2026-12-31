"""يحذف المثلثات اللي ما تنشاف من أي جهة: محرك وبطانات داخلية وأسطح مدفونة تحت الهيكل."""

import numpy as np


def _samples(v, f, spacing):
    """نقاط على كل مثلث بكثافة ثابتة، وعلى الأقل مركزه وثلاث نقاط قرب زواياه."""
    tri = v[f]
    area = np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1) / 2
    count = np.ceil(area / spacing**2).astype(int)
    index = np.repeat(np.arange(len(f)), count)
    rng = np.random.default_rng(7)
    a, b = np.sqrt(rng.random(len(index))), rng.random(len(index))
    weights = np.c_[1 - a, a * (1 - b), a * b]
    points = [np.einsum("ni,nic->nc", weights, tri[index])]
    owner = [index]
    for w in ((1 / 3, 1 / 3, 1 / 3), (0.8, 0.1, 0.1), (0.1, 0.8, 0.1), (0.1, 0.1, 0.8)):
        points.append(np.einsum("i,nic->nc", np.array(w), tri))
        owner.append(np.arange(len(f)))
    return np.concatenate(points), np.concatenate(owner)


def _nearest(cells, depth, solid):
    """أقرب عمق صلب في كل خلية، ويرجع لكل نقطة عمق أقرب سطح يحجبها."""
    cells = cells - cells.min(0)
    width = int(cells[:, 1].max()) + 1
    slot = cells[:, 0].astype(np.int64) * width + cells[:, 1]
    front = np.full(int(slot.max()) + 1, np.inf)
    np.minimum.at(front, slot[solid], depth[solid])
    return front[slot]


def seen(v, f, opaque, directions, eyes=(), cell=0.15, slack=0.07):
    """opaque: هل المثلث يحجب ما وراءه. يرجع قناعًا للمثلثات الظاهرة."""
    points, owner = _samples(v, f, cell * 0.36)
    solid = opaque[owner]
    found = np.zeros(len(f), bool)
    for direction in directions:
        direction = direction / np.linalg.norm(direction)
        side = np.cross(direction, [0, 1, 0.01])
        side /= np.linalg.norm(side)
        up = np.cross(side, direction)
        depth = -(points @ direction)
        cells = np.floor(np.c_[points @ side, points @ up] / cell).astype(np.int32)
        front = _nearest(cells, depth, solid)
        found[owner[depth <= front + slack]] = True
    for eye in eyes:
        ray = points - eye
        distance = np.linalg.norm(ray, axis=1)
        unit = ray / np.maximum(distance, 1e-6)[:, None]
        cells = np.floor(np.c_[np.arctan2(unit[:, 0], unit[:, 2]), np.arcsin(unit[:, 1])] / 0.05).astype(np.int32)
        front = _nearest(cells, distance, solid)
        found[owner[distance <= front + slack]] = True
    return found


def around(low=-4, high=80):
    result = []
    for elevation, count in ((low, 12), (12, 16), (32, 12), (58, 8), (high, 3)):
        e = np.radians(elevation)
        for i in range(count):
            a = 2 * np.pi * (i + 0.5 * (elevation == 12)) / count
            result.append(np.array([np.sin(a) * np.cos(e), np.sin(e), np.cos(a) * np.cos(e)]))
    return result
