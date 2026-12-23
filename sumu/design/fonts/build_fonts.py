"""يبني خط Sumu Sans من Noto Sans Arabic (رخصة OFL 1.1).

التغييرات عن الأصل: اقتصار على العربية واللاتينية وعلامات الترقيم، وتقليل ارتفاع السطر المدمج
في الخط (كان 2.1 من الحجم فيقص النص ويزيحه داخل React Native)، واسم جديد لأنه نسخة معدّلة.

التشغيل: python3 build_fonts.py <مجلد فيه ar-400.ttf .. ar-700.ttf> <مجلد الإخراج>
"""
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

SOURCE, OUT = Path(sys.argv[1]), Path(sys.argv[2])
WEIGHTS = {400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold"}
ASCENT, DESCENT = 1060, 440
UNICODES = [
    *range(0x20, 0x17F),
    *range(0x600, 0x700),
    0x200B, 0x200C, 0x200D, 0x200E, 0x200F, 0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2018, 0x2019,
    0x201C, 0x201D, 0x2022, 0x2026, 0x2039, 0x203A, 0x2066, 0x2067, 0x2068, 0x2069, 0x2212, 0xFD3E, 0xFD3F,
]

for weight, style in WEIGHTS.items():
    font = TTFont(SOURCE / f"ar-{weight}.ttf")
    options = subset.Options()
    options.layout_features = ["*"]
    options.hinting = False
    options.name_IDs = ["*"]
    options.notdef_outline = True
    worker = subset.Subsetter(options)
    worker.populate(unicodes=UNICODES)
    worker.subset(font)

    font["hhea"].ascent, font["hhea"].descent, font["hhea"].lineGap = ASCENT, -DESCENT, 0
    os2 = font["OS/2"]
    os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = ASCENT, -DESCENT, 0
    os2.usWinAscent, os2.usWinDescent = ASCENT, DESCENT
    os2.fsSelection |= 1 << 7
    os2.usWeightClass = weight

    family = f"Sumu Sans {style}"
    copyright_line = str(font["name"].getDebugName(0))
    font["name"].names = []
    for name_id, text in {
        0: f"{copyright_line}. Modified as Sumu Sans.",
        1: family,
        2: "Regular",
        3: f"1.000;SumuSans-{style}",
        4: family,
        5: "Version 1.000",
        6: f"SumuSans-{style}",
        13: "This Font Software is licensed under the SIL Open Font License, Version 1.1.",
        14: "https://openfontlicense.org",
    }.items():
        font["name"].setName(text, name_id, 3, 1, 0x409)
        font["name"].setName(text, name_id, 1, 0, 0)
    target = OUT / f"SumuSans-{style}.ttf"
    font.save(target)
    digits = {font["hmtx"][font.getBestCmap()[ord(ch)]][0] for ch in "0123456789"}
    print(target.name, target.stat().st_size, "bytes", "digit widths", digits)
