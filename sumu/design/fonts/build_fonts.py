"""يبني خط Sumu Sans من خط المراعي Almarai (رخصة OFL 1.1).

اختير بعد مطابقة كلمات الصورة المعتمدة 04 مع تسعة خطوط عربية: هو الأقرب في سماكته وقاعدته المستوية ونقاطه الدائرية.

التغييرات عن الأصل:
- وزن متوسط مولّد من العادي بتسميك موزون، لأن الأصل ما فيه وزن بينهما.
- أرقام بعرض واحد، فالرصيد والعد التنازلي ما يرتجّان وهما يتغيرون.
- محارف التحكم بالاتجاه (بلا رسم)، وارتفاع سطر يناسب React Native فلا يُقص نص.
- اسم جديد لأنه نسخة معدّلة كما تشترط الرخصة.

التشغيل: python3 build_fonts.py <مجلد Almarai-{Regular,Bold,ExtraBold}.ttf> <مجلد الإخراج>
يحتاج: fonttools و skia-pathops
"""
import sys
from pathlib import Path

import pathops
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._g_l_y_f import Glyph

SOURCE, OUT = Path(sys.argv[1]), Path(sys.argv[2])
# الوزن: (الملف الأصل، التسميك لكل جهة بوحدات الخط، رقم الوزن)
STYLES = {
    "Regular": ("Regular", 3, 400),
    "Medium": ("Regular", 11, 500),
    "SemiBold": ("Bold", 0, 600),
    "Bold": ("ExtraBold", 0, 700),
}
ASCENT, DESCENT = 1060, 440
SPACE = 232
INVISIBLE = [0x200B, 0x200C, 0x200D, 0x200E, 0x200F, *range(0x202A, 0x202F), *range(0x2066, 0x206A)]
DIGITS = "0123456789"
ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"


def thicken(font: TTFont, grow: float) -> None:
    glyphs, metrics, shapes = font["glyf"], font["hmtx"], font.getGlyphSet()
    fresh = {}
    for name in font.getGlyphOrder():
        if glyphs[name].numberOfContours == 0:
            continue
        pen = DecomposingRecordingPen(shapes)
        shapes[name].draw(pen)
        solid = pathops.Path()
        pen.replay(solid.getPen())
        solid.simplify(fix_winding=True, keep_starting_points=False)
        rim = pathops.Path()
        pen.replay(rim.getPen())
        rim.stroke(grow * 2, pathops.LineCap.BUTT_CAP, pathops.LineJoin.MITER_JOIN, 4)
        thick = pathops.op(solid, rim, pathops.PathOp.UNION, fix_winding=True)
        thick.convertConicsToQuads(0.25)
        out = TTGlyphPen(None)
        thick.draw(out)
        fresh[name] = out.glyph()
    for name, glyph in fresh.items():
        advance, _ = metrics[name]
        glyphs[name] = glyph
        glyph.recalcBounds(glyphs)
        metrics[name] = (advance, glyph.xMin)


def one_width(font: TTFont, characters: str) -> int:
    cmap, glyphs, metrics = font.getBestCmap(), font["glyf"], font["hmtx"]
    names = [cmap[ord(ch)] for ch in characters]
    width = max(metrics[name][0] for name in names)
    for name in names:
        advance, bearing = metrics[name]
        shift = round((width - advance) / 2)
        glyph = glyphs[name]
        if glyph.isComposite():
            for part in glyph.components:
                part.x += shift
        else:
            glyph.coordinates.translate((shift, 0))
        glyph.recalcBounds(glyphs)
        metrics[name] = (width, bearing + shift)
    return width


def without_digit_kerning(font: TTFont) -> None:
    """أزواج التقارب بين الأرقام تكسر العرض الواحد."""
    cmap = font.getBestCmap()
    digits = {cmap[ord(ch)] for ch in DIGITS + ARABIC_DIGITS}
    for lookup in font["GPOS"].table.LookupList.Lookup:
        for table in lookup.SubTable:
            table = getattr(table, "ExtSubTable", table)
            if table.LookupType != 2:
                continue
            if table.Format == 1:
                keep = [i for i, name in enumerate(table.Coverage.glyphs) if name not in digits]
                table.PairSet = [table.PairSet[i] for i in keep]
                table.Coverage.glyphs = [table.Coverage.glyphs[i] for i in keep]
                for pairs in table.PairSet:
                    pairs.PairValueRecord = [r for r in pairs.PairValueRecord if r.SecondGlyph not in digits]
                    pairs.PairValueCount = len(pairs.PairValueRecord)
                table.PairSetCount = len(table.PairSet)
            else:
                table.Coverage.glyphs = [name for name in table.Coverage.glyphs if name not in digits]
                for classes in (table.ClassDef1, table.ClassDef2):
                    for name in digits:
                        classes.classDefs.pop(name, None)


def add_invisible(font: TTFont) -> None:
    order = font.getGlyphOrder()
    for code in INVISIBLE:
        name = f"uni{code:04X}"
        if name in order:
            continue
        glyph = Glyph()
        glyph.numberOfContours = 0
        font["glyf"][name] = glyph
        font["hmtx"][name] = (0, 0)
        for table in font["cmap"].tables:
            if table.isUnicode():
                table.cmap[code] = name


for style, (origin, grow, weight) in STYLES.items():
    font = TTFont(SOURCE / f"Almarai-{origin}.ttf")
    copyright_line = str(font["name"].getDebugName(0))
    for tag in ("DSIG", "fpgm", "prep", "cvt ", "gasp"):
        if tag in font:
            del font[tag]
    font["glyf"].removeHinting()
    if grow:
        thicken(font, grow)
    digit = one_width(font, DIGITS)
    one_width(font, ARABIC_DIGITS)
    without_digit_kerning(font)
    add_invisible(font)
    cmap = font.getBestCmap()
    for code in (0x20, 0xA0):
        if code in cmap:
            font["hmtx"][cmap[code]] = (SPACE, 0)

    font["hhea"].ascent, font["hhea"].descent, font["hhea"].lineGap = ASCENT, -DESCENT, 0
    os2 = font["OS/2"]
    os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = ASCENT, -DESCENT, 0
    os2.usWinAscent, os2.usWinDescent = ASCENT, DESCENT
    os2.version = max(os2.version, 4)
    os2.fsSelection = (os2.fsSelection | 1 << 7 | 1 << 6) & ~(1 << 5) & ~1
    os2.usWeightClass = weight
    font["head"].macStyle = 0

    family = f"Sumu Sans {style}"
    font["name"].names = []
    for name_id, text in {
        0: f"{copyright_line} Modified as Sumu Sans.",
        1: family,
        2: "Regular",
        3: f"2.000;SumuSans-{style}",
        4: family,
        5: "Version 2.000",
        6: f"SumuSans-{style}",
        13: "This Font Software is licensed under the SIL Open Font License, Version 1.1.",
        14: "https://openfontlicense.org",
    }.items():
        font["name"].setName(text, name_id, 3, 1, 0x409)
        font["name"].setName(text, name_id, 1, 0, 0)
    target = OUT / f"SumuSans-{style}.ttf"
    font.save(target)
    saved = TTFont(target)
    look = saved.getBestCmap()
    widths = {ch: round(saved["hmtx"][look[ord(ch)]][0] / 1000, 3) for ch in ",.٬٫-−+•% ()"  if ord(ch) in look}
    drawn = [saved["glyf"][name] for name in saved.getGlyphOrder()]
    low = min(g.yMin for g in drawn if g.numberOfContours)
    high = max(g.yMax for g in drawn if g.numberOfContours)
    print(target.name, target.stat().st_size, "digit", digit, "y", low, high, widths)
