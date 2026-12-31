#!/usr/bin/env python3
"""يقص مباني حي الحزم الحقيقية من Overture Maps ويحفظها في assets/MapSource/AlHazm-Buildings.json.

المصدر العام: s3://overturemaps-us-west-2 (بلا حساب ولا رسوم). النتيجة محفوظة في المشروع، فلا حاجة لإعادة التشغيل.
لا تُحفظ أسماء الأنشطة التجارية ولا أرقامها: التصنيف والموقع فقط.

Usage: python3 tools/map/fetch_buildings.py [cache-folder]   (needs: pyarrow, pyproj, shapely, numpy)
"""
import json
import os
import sys
from pathlib import Path

import numpy as np
import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as pafs
import pyarrow.parquet as pq
import shapely
from pyproj import Transformer
from shapely.geometry import Polygon
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
RELEASE = "2026-12-16.0"
SRC = json.loads((ROOT / "assets/MapSource/AlHazm-XZ.json").read_text())
E0, N0 = SRC["origin_easting_m"], SRC["origin_northing_m"]
BOUNDARY = Polygon(SRC["boundary"])
CACHE = Path(sys.argv[1]) if len(sys.argv) > 1 else None
to_utm = Transformer.from_crs(4326, SRC["utm_epsg"], always_xy=True)
to_geo = Transformer.from_crs(SRC["utm_epsg"], 4326, always_xy=True)


def rows(theme, kind):
    cached = CACHE / f"{kind}.parquet" if CACHE else None
    if cached and cached.exists():
        return pq.read_table(cached).to_pylist()
    lon, lat = zip(*(to_geo.transform(E0 + x, N0 - z) for x, z in SRC["boundary"]))
    s3 = pafs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY"))
    data = ds.dataset(f"overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={kind}/", filesystem=s3, format="parquet")
    box = {k: pc.field("bbox", k) for k in ("xmin", "xmax", "ymin", "ymax")}
    near = (box["xmin"] < max(lon)) & (box["xmax"] > min(lon)) & (box["ymin"] < max(lat)) & (box["ymax"] > min(lat))
    table = data.to_table(filter=near)
    if cached:
        cached.parent.mkdir(parents=True, exist_ok=True)
        pq.write_table(table, cached)
    return table.to_pylist()


def local(wkb):
    """WGS84 -> metres in the user's own frame: X east, Z south."""
    def move(a):
        e, n = to_utm.transform(a[:, 0], a[:, 1])
        return np.c_[np.asarray(e) - E0, N0 - np.asarray(n)]
    return shapely.transform(shapely.from_wkb(wkb), move)


def ring(p):
    return [round(float(v), 2) for xy in list(p.exterior.coords)[:-1] for v in xy]


buildings, origins = [], {}
for r in rows("buildings", "building"):
    g = local(r["geometry"])
    if not BOUNDARY.contains(g.centroid):
        continue
    for p in getattr(g, "geoms", [g]):
        item = {"p": ring(p)}
        holes = [ring(Polygon(h)) for h in p.interiors]
        if holes:
            item["h"] = holes
        if r["subtype"] or r["class"]:
            item["t"] = r["subtype"] or r["class"]
        buildings.append(item)
    origins[r["sources"][0]["dataset"]] = origins.get(r["sources"][0]["dataset"], 0) + 1

zones = []
for theme, kind, keep in (
    ("base", "land_use", {"school", "commercial"}),
    ("base", "infrastructure", {"substation", "parking"}),
):
    for r in rows(theme, kind):
        g = local(r["geometry"])
        if r["class"] in keep and BOUNDARY.contains(g.centroid):
            for p in getattr(g, "geoms", [g]):
                if p.geom_type == "Polygon":
                    zones.append({"t": r["class"], "p": ring(p)})

places = []
for r in rows("places", "place"):
    g = local(r["geometry"])
    if r["basic_category"] and BOUNDARY.contains(g):
        places.append([r["basic_category"], round(g.x, 1), round(g.y, 1)])
places.sort()

# صور الأقمار التي رُسمت منها المباني مزاحة بضعة أمتار عن شوارع OSM. نبحث عن الإزاحة التي تفصل المباني عن الشوارع أفضل فصل.
lines = [shapely.linestrings(r["xz"]) for r in SRC["roads"] if r["highway"] in ("residential", "living_street", "tertiary")]
tree = STRtree(lines)
big = np.array([p for p in (Polygon(np.reshape(b["p"], (-1, 2))) for b in buildings) if p.area > 60], dtype=object)
best = (-1, 0, 0)
for dx in np.arange(-2, 4.1, 0.5):
    for dz in np.arange(1, 7.1, 0.5):
        moved = shapely.transform(big, lambda a: a + [dx, dz])
        d = shapely.distance(moved, np.array(lines, dtype=object)[tree.nearest(moved)])
        best = max(best, (float(np.minimum(d, 6).mean()), float(dx), float(dz)))
print("alignment", best, "| sources", origins, "| buildings", len(buildings), "zones", len(zones), "places", len(places))

out = {
    "credit": f"© OpenStreetMap contributors, Microsoft; Overture Maps Foundation {RELEASE}. Buildings and land use: ODbL 1.0. Places: CDLA-Permissive-2.0. https://overturemaps.org",
    "units": "meters", "x": "east", "z": "south",
    "align": [best[1], best[2]],
    "sources": origins,
    "zones": zones, "places": places, "buildings": buildings,
}
path = ROOT / "assets/MapSource/AlHazm-Buildings.json"
head = json.dumps({k: v for k, v in out.items() if k != "buildings"}, ensure_ascii=False, separators=(",", ":"))
path.write_text(head[:-1] + ',"buildings":[\n' + ",\n".join(json.dumps(b, separators=(",", ":")) for b in buildings) + "\n]}\n")
print(path.stat().st_size // 1024, "KB")
