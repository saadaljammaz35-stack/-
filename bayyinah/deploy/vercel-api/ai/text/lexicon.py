"""Language Shield lexicon (version 1).

Patterns are written against NORMALISED text (see normalize.py): alef forms are
unified to ا, ى->ي, ة->ه, ؤ->و, ئ->ي, no diacritics, Latin lower-case.

Design principles:
* A fraud indicator is a *request* or a *pressure tactic*, never a single
  word. "رمز التحقق" alone appears in every legitimate bank SMS; only a request
  verb near it ("ارسل لي الرمز", "عطني الكود") is an indicator.
* Dialect variants exist for recall only. The engine never identifies or
  scores a dialect, so writing in Najdi, Hijazi or Gulf Arabic cannot by
  itself raise the risk score.
* Every pattern carries a `variety` tag (msa, najdi, hijazi, gulf, en) used by
  the research lab to measure per-dialect behaviour.
* Weights are priors (log-odds contributions) chosen by the team, then
  re-calibrated on validation data by the research lab. They are not claims
  of measured accuracy.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

LEXICON_VERSION = "1.1.0"

# Optional Arabic proclitics: و ف ب ل ك + optional definite article.
P = r"(?:[وفبلك]?(?:ال|لل)?)"
GAP = r"(?:\s+\S+){0,5}?\s+"  # up to five intervening words

# ── shared fragments ─────────────────────────────────────────────────────────
NUMWORD = (
    r"(?:واحد|اثنين|اثنان|ثنين|ثلاث|ثلاثه|اربع|اربعه|خمس|خمسه|ست|سته|سبع|سبعه|ثمان|ثماني|ثمانيه|تسع|تسعه|عشر|عشره|"
    r"عشرين|ثلاثين|اربعين|خمسين|ستين|سبعين|ثمانين|تسعين|ميه|مية|مايه|مئه|مييه|ميتين|ثلاثمية|خمسميه|خمسمية|الف|الفين|الاف|"
    r"الوف|مليون|ملايين)"
)
AMOUNT = rf"(?:\d[\d,.]*|{NUMWORD}(?:\s+(?:و?{NUMWORD}))*)\s*(?:ريال|الف|الاف|دولار|درهم|دينار|\$|ر\.?س)"
REQ_AR = (
    r"(?:ارسل(?:ي|ه|ها|وه|يه|يها)?|ترسل(?:ه|ها|ين|يه)?|ابعث(?:ه|ها|ي|يه)?|تبعث(?:ه|ها)?|"
    r"(?:ا)?عط(?:ي)?ن(?:ي|ا)(?:ه|اه|ها|اها)?|تعطين(?:ي|ا)|عطني|"
    r"قول(?:ي)?|قلي|قل|تقول(?:ي|ين)?|اكتب(?:ه|ها|ي|يه)?|"
    r"ابي(?:ه|ها)?|ابغ(?:ي|ا|اه|اها)|نبي|نبغي|اريد|نريد|"
    r"زودن(?:ي|ا)|شارك(?:ني|نا)|دز(?:ه|ها|يه)?|طرش(?:ه|ها|يه)?|ورين(?:ي)?|اقرا(?:ه|ها)?|"
    r"يرجي (?:ارسال|تزويدنا ب|تزويد)|الرجاء (?:ارسال|تزويدنا ب|تزويد)|نرجو (?:ارسال|تزويدنا ب))"
    r"(?:\s*(?:لي|لنا|ياه|اياه|اياها))?"
)
REQ_EN = (
    r"(?:send|give|tell|share|read|forward|provide|confirm|text|reply with|what(?:'s| is)|"
    r"need|i need|we need)(?:\s+(?:me|us|it))?(?:\s+(?:the|your|that|this))?"
)
CODE_AR = (
    rf"(?:{P}(?:رمز|كود)(?:\s+{P}(?:تحقق|تفعيل|سري|موقت|دخول))?|{P}otp|"
    r"(?:ال)?رساله (?:اللي|الي|التي) (?:وصلتك|جتك|جاتك|وصلت لك)|"
    r"(?:ال)?رقم (?:اللي|الي|الذي) (?:وصلك|جاك|وصلك برساله)|الارقام (?:اللي|الي) (?:وصلتك|جتك))"
)
CODE_EN = (
    r"(?:(?:verification|security|confirmation|activation|one[- ]?time|login|auth(?:entication)?|sms|"
    r"\d[- ]?digit)\s*(?:code|pin|passcode|password)|\botp\b|the code (?:we|you|i) (?:sent|received|just sent)|"
    r"code (?:you|that you) (?:received|got))"
)
CRED_AR = (
    rf"(?:{P}كلمه\s+{P}(?:مرور|سر)|{P}باس(?:و)?ورد|{P}رقم\s+{P}سري|رقمك السري|"
    rf"رقم\s+{P}بطاق(?:ه|تك)|بيانات\s+{P}بطاق(?:ه|تك)|cvv|cvc|رمز\s+{P}امان|"
    rf"تاريخ\s+{P}انتهاء|{P}رقم (?:اللي|الي) (?:ورا|خلف) {P}بطاقه|رمز الصراف)"
)
CRED_EN = (
    r"(?:password|passcode|\bpin\b(?: code| number)?|card (?:number|details)|\bcvv\b|\bcvc\b|"
    r"security code on (?:the|your) card|expiry date|login (?:details|credentials)|credentials|"
    r"online banking (?:password|details))"
)
PII_AR = (
    rf"(?:رقم\s+{P}(?:هويه|هويتك|هويه الوطنيه|اقامه|اقامتك|سجل {P}مدني|جواز|جوازك|حساب|حسابك|ايبان)|"
    rf"صوره\s+{P}(?:هويه|هويتك|اقامتك|بطاقتك)|تاريخ\s+{P}ميلاد(?:ك)?|{P}عنوان\s+{P}وطني|"
    rf"(?:بياناتك|معلوماتك)\s+{P}(?:شخصيه|بنكيه)|{P}ايبان)"
)
PII_EN = (
    r"(?:national id|id number|iqama|passport (?:number|copy)|date of birth|account number|"
    r"social security|personal (?:details|information)|bank details|\biban\b)"
)
BANKS_AR = (
    r"(?:البنك|بنك|المصرف|مصرف|الراجحي|الاهلي|بنك الرياض|الانماء|البلاد|ساب|الجزيره|العربي الوطني|"
    r"الفرنسي|البنك المركزي|ساما|stc ?pay|اس تي سي باي)"
)
AUTH_AR = (
    r"(?:ابشر|نفاذ|توكلنا|الجوازات|الاحوال المدنيه|المرور|النيابه|الشرطه|الامن العام|وزاره\s+\S+|"
    r"هيئه\s+\S+|الزكاه والضريبه|البريد السعودي|سبل|ارامكس|سمسا|الجمارك|محكمه|المحكمه)"
)


@dataclass(frozen=True)
class Pattern:
    regex: str
    variety: str


@dataclass(frozen=True)
class Category:
    code: str
    weight: float
    severity: str
    patterns: tuple[Pattern, ...]
    compiled: tuple[tuple[re.Pattern[str], str], ...] = field(default=(), compare=False)


_LETTER_MAP = str.maketrans({"ى": "ي", "ة": "ه", "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ؤ": "و", "ئ": "ي"})
_TASHKEEL = dict.fromkeys([*list(range(1611, 1619)), 1648, 1600])


def normalize_pattern(rx: str) -> str:
    """Patterns are matched against normalised text, so they are normalised the
    same way at compile time (regex syntax is ASCII and is unaffected)."""
    return rx.translate(_LETTER_MAP).translate(_TASHKEEL)


def _cat(code: str, weight: float, severity: str, *pats: tuple[str, str]) -> Category:
    patterns = tuple(Pattern(normalize_pattern(r), v) for r, v in pats)
    compiled = tuple((re.compile(p.regex, re.IGNORECASE), p.variety) for p in patterns)
    return Category(code, weight, severity, patterns, compiled)


CATEGORIES: tuple[Category, ...] = (
    _cat(
        "language.otp_request", 3.0, "high",
        (rf"{REQ_AR}{GAP}{CODE_AR}", "msa"),
        (rf"{REQ_AR}\s+{CODE_AR}", "msa"),
        (rf"{CODE_AR}{GAP}(?:ارسل(?:ه|ها)?(?: لي)?|عطني(?:اه| اياه)|دز(?:ه|ها)|طرش(?:ه|ها)|ابي(?:ه|ها)|قولي(?:ه|اه)?)", "gulf"),
        (rf"{REQ_EN}{GAP}{CODE_EN}", "en"),
        (rf"{REQ_EN}\s+{CODE_EN}", "en"),
        (rf"{CODE_EN}{GAP}(?:send it|forward it|read it|tell me|give it)", "en"),
    ),  # fmt: skip
    _cat(
        "language.credential_request", 3.0, "high",
        (rf"{REQ_AR}{GAP}{CRED_AR}", "msa"),
        (rf"{REQ_AR}\s+{CRED_AR}", "msa"),
        (rf"(?:حدث|تحديث|اكد|تاكيد|ادخل|ادخال)\s+(?:\S+\s+){{0,2}}{CRED_AR}", "msa"),
        (rf"{REQ_EN}{GAP}{CRED_EN}", "en"),
        (rf"(?:verify|update|confirm|enter|re-?enter)\s+(?:\S+\s+){{0,2}}{CRED_EN}", "en"),
    ),  # fmt: skip
    _cat(
        "language.remote_access_request", 2.6, "high",
        (r"(?:any ?desk|انى ديسك|اني ديسك|team ?viewer|تيم ?فيو(?:ي)?ر|quick ?support|rust ?desk)", "en"),
        (r"(?:شارك|مشاركه)\s+(?:ال)?شاشه|شاشتك", "msa"),
        (r"(?:حمل|نزل|ثبت|تحميل|تنزيل|تثبيت)\s+(?:هذا\s+|هالـ?\s*)?(?:ال)?(?:تطبيق|برنامج)", "msa"),
        (r"share (?:your )?screen|remote (?:access|control)|install (?:this|the) app", "en"),
    ),  # fmt: skip
    _cat(
        "language.secrecy_isolation", 2.2, "high",
        (r"(?:لا|ما)\s+(?:تقول|تقولين|تقولي|تقولون|تخبر|تخبرين|تعلم|تعلمين|تبلغ|تبلغين|تكلم|تكلمين|تتصل|تتصلين|تراجع|تعطي خبر)\s+(?:\S+\s+){0,2}?(?:احد|لاحد|البنك|بالبنك|اهلك|ابوي|امي|ابوك|امك|الشرطه|احد ثاني)", "msa"),
        (r"خل(?:ها|يها|ه|يه) بيننا|بيني وبينك|سر بيننا|(?:لا|ما) (?:تقفل|تسكر|تفصل)\s+(?:ال)?(?:خط|سماعه|مكالمه)|خليك على الخط|ابق(?:ي)? على الخط", "najdi"),
        (r"don'?t (?:tell|inform) (?:anyone|anybody|your|the bank)|keep (?:this|it) (?:secret|between us)|"
         r"(?:don'?t|do not) hang up|stay on the line|(?:don'?t|do not) (?:call|contact) (?:the bank|anyone|anybody)", "en"),
    ),  # fmt: skip
    _cat(
        "language.unusual_payment", 2.0, "high",
        (r"بطاق(?:ه|ات)\s+(?:ال)?(?:هدايا|هديه|ايتونز|قوقل ?بلاي|جوجل ?بلاي|ستيم|سوا|شحن)|ايتونز|عملات?\s+(?:ال)?رقميه|بتكوين|تيثر|usdt", "msa"),
        (r"gift ?cards?|itunes|google play (?:card|gift)|steam (?:card|wallet)|bitcoin|\bcrypto\b|\busdt\b|western union|moneygram", "en"),
    ),  # fmt: skip
    _cat(
        "language.investment_lure", 2.6, "medium",
        (r"(?:استثمار|استثمر|استثمري)\s+(?:\S+\s+)?(?:مضمون|بدون مخاطره|بلا مخاطره)|(?:ارباح|ربح)\s+(?:مضمونه|يوميه|اسبوعيه|خياليه|ثابته)|"
         r"عايد\s+(?:يومي|مضمون|ثابت|شهري مضمون)|ضاعف\s+(?:فلوسك|مالك|راس مالك|استثمارك)|"
         r"(?:اربح|تربح|دخل)\s+(?:\S+\s+)?\d+\s*(?:ريال|دولار|\$)\s*(?:يوميا|في اليوم|باليوم|اسبوعيا)|منصه\s+تداول\s+(?:مضمونه|مرخصه عالميا)", "msa"),
        (r"guaranteed (?:returns?|profits?|income)|double your (?:money|investment)|risk[- ]free (?:investment|profit|returns?)|"
         r"daily (?:profit|returns?)|earn \$?\d+ (?:a|per) day|invest(?:ment)? opportunity|crypto (?:trading|investment) platform", "en"),
    ),  # fmt: skip
    _cat(
        "language.personal_info_request", 1.8, "medium",
        (rf"{REQ_AR}{GAP}{PII_AR}", "msa"),
        (rf"{REQ_AR}\s+{PII_AR}", "msa"),
        (r"(?:حدث|تحديث|اكمل|اكمال|تاكيد|اكد)\s+(?:\S+\s+){0,2}(?:بيانات|معلومات)(?:ك|كم)?", "msa"),
        (rf"{REQ_EN}{GAP}{PII_EN}", "en"),
        (r"(?:update|verify|confirm|complete)\s+(?:your\s+)?(?:details|information|identity|account information)", "en"),
    ),  # fmt: skip
    _cat(
        "language.money_transfer_request", 1.6, "medium",
        (rf"(?:ابي|ابغي|ابغا|محتاج|محتاجه|احتاج|نحتاج)\s+(?:منك\s+|منكم\s+)?{AMOUNT}", "msa"),
        (r"حول(?:ي|يها|يه|يهم|لي| لي)\b|حولها لي|حوله لي|حوللي|(?:ابي|ابغي|ابغا|محتاج|محتاجه|احتاج)\s+(?:منك\s+)?(?:فلوس|مبلغ|\d+)|سلفني|سلفيني|اقرضني|"
         r"(?:ارسل|ابعث|دز|طرش)(?:ي)?\s+(?:لي\s+)?(?:مبلغ|فلوس|\d+ ?(?:ريال|الف|الاف))|ادفع(?:ي)?\s+(?:ال)?(?:رسوم|مبلغ|غرامه)|"
         r"(?:سدد|تسديد)\s+(?:ال)?(?:رسوم|مبلغ|غرامه|مخالفه)|حول\s+(?:على|ع)\s+(?:هذا|هال|ال)?\s*(?:حساب|ايبان|رقم)|"
         r"(?:تحويل|حواله)\s+(?:مبلغ|ب?مبلغ|\d+)|حول\s+(?:لي\s+)?\d+\s*(?:ريال|الف|الاف|دولار|\$|ر\.?س)", "msa"),
        (r"(?:transfer|wire|send)\s+(?:me\s+)?(?:the\s+)?(?:money|funds|amount|payment|\$?\d+)|lend me|"
         r"pay (?:the|a|an) (?:fee|fine|amount|charge|delivery fee)|need (?:some )?money|make a (?:payment|deposit)", "en"),
    ),  # fmt: skip
    _cat(
        "language.account_threat", 1.6, "medium",
        (r"(?:سيتم|راح|بيتم|بيصير|تم|سوف يتم)\s+(?:\S+\s+)?(?:ايقاف|تعليق|تجميد|حظر|اغلاق|الغاء|قفل)\s+(?:\S+\s+)?(?:حساب|بطاق|خدم|رقم|جوال|اشتراك)", "msa"),
        (r"(?:حسابك|بطاقتك|اشتراكك)\s+(?:\S+\s+)?(?:موقوف|معلق|مجمد|محظور|مقفل|متوقف)|لتجنب\s+(?:ال)?(?:ايقاف|تعليق|حظر)", "msa"),
        (r"account (?:will be|has been|is|was) (?:temporarily )?(?:suspended|locked|blocked|closed|frozen|deactivated|limited|restricted)|"
         r"(?:suspend|lock|block|freeze|close|deactivate)(?:d)? your account|to avoid (?:suspension|closure|account)", "en"),
    ),  # fmt: skip
    _cat(
        "language.prize_lure", 1.4, "medium",
        (r"مبروك\s+(?:\S+\s+)?(?:ربحت|فزت|لقد|تم)|ربحت|فزت\s+(?:ب|في)|جايزه|سحب\s+(?:على|ال)|مكافاه|"
         r"(?:استرداد|استرجاع)\s+(?:ال)?(?:مبلغ|مالي|ضريبي|رسوم)|تعويض\s+(?:ال)?مالي|هديه\s+مجانيه|كاش ?باك", "msa"),
        (r"congratulations,?\s+you|you(?:'ve| have)? (?:won|been selected)|\bprize\b|claim your|free gift|lottery|\brefund\b|cash ?back", "en"),
    ),  # fmt: skip
    _cat(
        "language.new_number_claim", 1.4, "medium",
        (r"(?:هذا|هذي|ذا)\s+رقم(?:ي)?\s*(?:ال)?(?:جديد|ثاني)|رقمي\s+(?:ال)?جديد|غيرت\s+رقمي|احفظ\s+(?:رقمي|هالرقم|هذا الرقم)|امسح\s+(?:ال)?رقم\s+(?:ال)?قديم", "najdi"),
        (r"(?:كلمني|راسلني|تواصل معي|كلميني|راسليني)\s+(?:على|في|ع)\s+(?:ال)?(?:واتس|واتساب|تيليجرام|تلقرام|هالرقم|الرقم هذا|هذا الرقم)", "gulf"),
        (r"(?:this is )?my new (?:number|phone)|i (?:got|have) a new (?:phone|number)|save (?:this|my new) number|"
         r"(?:text|message|contact) me on (?:whatsapp|telegram|this number)", "en"),
    ),  # fmt: skip
    _cat(
        "language.link_lure", 1.2, "medium",
        (r"(?:اضغط|ادخل|افتح|زور|تفضل|ادخلي|اضغطي)\s+(?:على\s+)?(?:ال)?(?:رابط|لينك|هنا)|(?:عبر|من خلال|على)\s+(?:ال)?(?:رابط|لينك)|(?:ال)?رابط\s+(?:ال)?تالي", "msa"),
        (r"click (?:the |this |on the |on this )?(?:link|here|below)|tap (?:the |this )?link|follow the link|"
         r"(?:log ?in|sign ?in) (?:here|below|via|at)|visit (?:the|this) link", "en"),
    ),  # fmt: skip
    _cat(
        "language.emergency_claim", 1.0, "medium",
        (r"(?:صار|صارلي|صار لي|تعرضت ل?|سويت)\s+حادث|(?:في|ب)(?:ال)?مستشفي|محتجز|في الحجز|قبضوا علي|مسكوني|"
         r"(?:في|ب)\s*ورطه|مشكله كبيره|مصيبه|انقذني|الحقني|ساعدني ضروري|"
         r"(?:جوالي|تلفوني|جوال(?:ي)?)\s+(?:خرب|انكسر|ضاع|طاح|انسرق|تعطل)", "najdi"),
        (r"i(?:'m| am| was| got)? in (?:an accident|the hospital|hospital|trouble|jail)|\barrested\b|emergency|help me|"
         r"my phone (?:broke|is broken|died|was stolen|got stolen)", "en"),
    ),  # fmt: skip
    _cat(
        "language.authority_impersonation", 0.8, "low",
        (rf"(?:معك|معاك|انا|نحن|هنا|من)\s+(?:\S+\s+){{0,2}}?(?:موظف|ممثل|اداره|قسم|خدمه عملاء|فريق)\s+(?:\S+\s+){{0,2}}?(?:{BANKS_AR}|{AUTH_AR}|ال?احتيال|ال?امن)", "msa"),
        (rf"(?:عميلنا|عزيزي العميل|عميلنا العزيز)\s+(?:\S+\s+){{0,6}}?(?:{BANKS_AR})", "msa"),
        (r"(?:this is|i am|we are|calling from|on behalf of)\s+(?:\S+\s+){0,2}?(?:bank|police|customs|ministry|tax|post office|"
         r"fraud (?:department|team)|security (?:department|team)|support team|courier)", "en"),
    ),  # fmt: skip
    _cat(
        "language.urgency", 0.9, "low",
        (r"\bعاجل|ضروري|فورا|فوري|حالا|بسرعه|(?:في|ب)\s*اسرع\s+وقت|خلال\s+(?:\d+|ساعه|ساعتين|دقايق|دقائق|يوم|24)|"
         r"اخر\s+(?:فرصه|موعد|مهله)|قبل\s+فوات|لا\s+تتاخر|مستعجل|الوقت\s+ضيق|قبل\s+نهايه\s+اليوم|اليوم\s+فقط", "msa"),
        (r"\burgent(?:ly)?\b|\bimmediately\b|right now|\basap\b|within \d+ (?:hours?|minutes?|days?)|act now|"
         r"last chance|final (?:notice|warning)|expires? today|(?:don'?t|do not) delay|as soon as possible|time[- ]sensitive", "en"),
    ),  # fmt: skip
)

PROTECTIVE = re.compile(normalize_pattern(
    r"(?:لا|ما|لن)\s+(?:تشارك|تعطي|ترسل|تفصح|تخبر|تعط|نطلب|يطلب|نتصل|نسال)(?:ه|ها)?(?:\s+\S+){0,6}?\s*"
    r"(?:احد|لاحد|اي شخص|اي جهه|منك|ابدا|اطلاقا)|"
    r"احذر(?:\s+\S+){0,3}?\s*(?:الاحتيال|المحتالين|الروابط)|"
    r"never (?:share|give|disclose)|(?:do not|don'?t) (?:share|give|disclose) (?:this|your|the) (?:code|otp|password|pin)|"
    r"we (?:will )?never ask"),
    re.IGNORECASE,
)
PROTECTIVE_WEIGHT = -1.5

# Combination rules: explainable interactions between indicators.
COMBOS: tuple[tuple[str, frozenset[str], frozenset[str], float], ...] = (
    # code, requires ALL of A, and ANY of B, bonus
    (
        "language.combo_institution_otp",
        frozenset({"language.authority_impersonation"}),
        frozenset({"language.otp_request", "language.credential_request", "language.personal_info_request"}),
        1.5,
    ),
    (
        "language.combo_family_impersonation",
        frozenset({"language.new_number_claim"}),
        frozenset({"language.money_transfer_request", "language.unusual_payment"}),
        1.6,
    ),
    (
        "language.combo_family_impersonation",
        frozenset({"language.emergency_claim"}),
        frozenset({"language.money_transfer_request", "language.unusual_payment"}),
        1.0,
    ),
    (
        "language.combo_pressure_payment",
        frozenset({"language.urgency"}),
        frozenset({"language.money_transfer_request", "language.unusual_payment"}),
        0.9,
    ),
    (
        "language.combo_pressure_payment",
        frozenset({"language.account_threat"}),
        frozenset({"language.link_lure", "language.credential_request", "language.personal_info_request"}),
        1.0,
    ),
    (
        # unrealistic investment promise + a way to pay / a link: investment-scam script
        "language.combo_lure_link",
        frozenset({"language.investment_lure"}),
        frozenset({"language.money_transfer_request", "language.unusual_payment", "language.link_lure"}),
        1.0,
    ),
    (
        # unexpected prize/refund + "click the link": the classic smishing script
        "language.combo_lure_link",
        frozenset({"language.prize_lure"}),
        frozenset({"language.link_lure", "language.personal_info_request", "language.money_transfer_request"}),
        1.2,
    ),
)

BIAS = -3.0  # log-odds of the empty message (prior)
