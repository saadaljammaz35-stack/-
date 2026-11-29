"""Protected brands for look-alike detection.

Each brand lists registrable domains believed to be official and the keywords
impostors tend to embed. IMPORTANT: this list is maintained by hand. It must
be re-verified against each organisation's published channels before any
production use; an entry here only tunes look-alike detection - a match with
an official domain is shown as "matches a known official domain", never as
"safe".

Government services are additionally covered by a structural rule: anything
presenting itself as governmental must sit under the registry-controlled
`gov.sa` suffix.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Brand:
    key: str
    name_en: str
    name_ar: str
    domains: tuple[str, ...]  # registrable domains (eTLD+1)
    keywords: tuple[str, ...]  # tokens that impostors embed in hostnames/paths
    government: bool = False


BRANDS: tuple[Brand, ...] = (
    Brand("alrajhi", "Al Rajhi Bank", "مصرف الراجحي", ("alrajhibank.com.sa",), ("alrajhi", "rajhi", "alrajhibank")),
    Brand("snb", "Saudi National Bank (AlAhli)", "البنك الأهلي السعودي", ("alahli.com",), ("alahli", "ahli", "snb")),
    Brand("riyadbank", "Riyad Bank", "بنك الرياض", ("riyadbank.com",), ("riyadbank", "riyad-bank")),
    Brand("alinma", "Alinma Bank", "مصرف الإنماء", ("alinma.com",), ("alinma",)),
    Brand("albilad", "Bank Albilad", "بنك البلاد", ("bankalbilad.com",), ("albilad", "bankalbilad")),
    Brand("sab", "Saudi Awwal Bank (SAB)", "البنك السعودي الأول", ("sab.com",), ("sabb",)),
    Brand("bsf", "Banque Saudi Fransi", "البنك السعودي الفرنسي", ("alfransi.com.sa",), ("alfransi", "fransi")),
    Brand("anb", "Arab National Bank", "البنك العربي الوطني", ("anb.com.sa",), ("anb-bank", "arabnationalbank")),
    Brand("aljazira", "Bank AlJazira", "بنك الجزيرة", ("bankaljazira.com",), ("aljazira", "bankaljazira")),
    Brand("saib", "Saudi Investment Bank", "البنك السعودي للاستثمار", ("saib.com.sa",), ("saib",)),
    Brand("stc", "stc", "اس تي سي", ("stc.com.sa",), ("stc-sa", "stcsa", "mystc")),
    Brand("stcpay", "stc pay", "اس تي سي باي", ("stcpay.com.sa",), ("stcpay", "stc-pay")),
    Brand("mobily", "Mobily", "موبايلي", ("mobily.com.sa",), ("mobily",)),
    Brand("zain", "Zain KSA", "زين", ("zain.com",), ("zain-sa", "zainksa")),
    Brand("absher", "Absher", "أبشر", ("absher.sa",), ("absher",), government=True),
    Brand("moi", "Ministry of Interior", "وزارة الداخلية", ("moi.gov.sa",), ("moi-sa", "moisa"), government=True),
    Brand("mygov", "Saudi National Portal", "المنصة الوطنية الموحدة", ("my.gov.sa",), ("mygov",), government=True),
    Brand(
        "sama", "Saudi Central Bank (SAMA)", "البنك المركزي السعودي", ("sama.gov.sa",), ("sama-gov", "samagov"), government=True
    ),
    Brand("zatca", "ZATCA", "هيئة الزكاة والضريبة والجمارك", ("zatca.gov.sa",), ("zatca",), government=True),
    Brand("spl", "Saudi Post (SPL)", "سبل - البريد السعودي", ("splonline.com.sa",), ("splonline", "saudipost", "spl-sa")),
    Brand("aramex", "Aramex", "أرامكس", ("aramex.com",), ("aramex",)),
    Brand("smsa", "SMSA Express", "سمسا", ("smsaexpress.com",), ("smsa",)),
    Brand("amazon", "Amazon", "أمازون", ("amazon.sa", "amazon.com"), ("amazon",)),
    Brand("apple", "Apple", "أبل", ("apple.com", "icloud.com"), ("apple", "icloud", "appleid")),
    Brand("google", "Google", "جوجل", ("google.com",), ("google", "gmail")),
    Brand(
        "microsoft", "Microsoft", "مايكروسوفت", ("microsoft.com", "live.com", "office.com"), ("microsoft", "office365", "outlook")
    ),
    Brand("paypal", "PayPal", "باي بال", ("paypal.com",), ("paypal",)),
    Brand("netflix", "Netflix", "نتفليكس", ("netflix.com",), ("netflix",)),
    Brand("whatsapp", "WhatsApp", "واتساب", ("whatsapp.com",), ("whatsapp",)),
    Brand("dhl", "DHL", "دي إتش إل", ("dhl.com",), ("dhl",)),
)

GOV_HINTS = ("gov", "absher", "moi", "nafath", "tawakkalna", "zatca", "sama", "muqeem", "najiz", "balady")

URL_SHORTENERS = frozenset(
    {
        "bit.ly", "tinyurl.com", "t.co", "goo.gl", "is.gd", "cutt.ly", "rebrand.ly", "ow.ly", "buff.ly",
        "rb.gy", "shorturl.at", "s.id", "t.ly", "tiny.cc", "v.gd", "bl.ink", "short.io", "lnkd.in",
        "qrco.de", "shorturl.asia", "u.to", "clck.ru", "tinu.be", "rotf.lol",
    }
)  # fmt: skip

# Weak signal only: TLDs that public abuse reports (e.g. Interisle, Spamhaus)
# repeatedly rank among the most abused for phishing. Legitimate sites use
# them too, so this carries a small weight.
SUSPICIOUS_TLDS = frozenset(
    {"zip", "mov", "top", "xyz", "click", "link", "gq", "tk", "ml", "cf", "ga", "buzz", "rest", "cfd",
     "sbs", "icu", "cyou", "monster", "quest", "lol", "bond", "support", "live", "shop"}
)  # fmt: skip

# Lure words that phishing kits put in the registrable domain name itself (matched as whole tokens).
BAIT_TOKENS = frozenset({"secure", "security", "account", "accounts", "verify", "verification", "login", "signin",
                         "update", "confirm", "auth", "wallet", "billing", "recover", "unlock", "validate", "refund",
                         "suspend", "suspended", "otp", "reward", "prize", "gift", "bonus"})  # fmt: skip
LOGIN_WORDS = ("login", "log-in", "signin", "sign-in", "verify", "verification", "update", "secure", "account",
               "wallet", "confirm", "unlock", "suspend", "billing", "refund", "otp", "auth")  # fmt: skip
