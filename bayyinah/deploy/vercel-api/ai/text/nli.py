"""Zero-shot intent detection with a multilingual NLI model.

Each sentence (premise) is tested against intent hypotheses. Hypotheses are
in English; the mDeBERTa-v3 XNLI model is trained for cross-lingual NLI, so an
Arabic premise with an English hypothesis is a supported configuration.

The model detects *stated intents* ("asks for a verification code"), never
deception itself. Probabilities come from the full 3-way NLI softmax (see the
comment in analyze()). Its output is one signal among several, with a low
reliability prior until the research lab measures it.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

from bayyinah_inference import runtime

MODEL_ID = "language.mdeberta-xnli"

# label -> (hypothesis, severity factor used in the noisy-OR aggregate)
HYPOTHESES: dict[str, tuple[str, float]] = {
    "otp_request": ("This message asks the reader to share a verification code.", 0.9),
    "credential_request": ("This message asks for a password, a PIN or bank card details.", 0.9),
    "money_request": ("This message asks the reader to send or transfer money.", 0.6),
    "secrecy": ("This message tells the reader not to tell anyone or not to contact the bank.", 0.7),
    "account_threat": ("This message threatens that an account will be suspended or blocked.", 0.6),
    "impersonation": ("The sender claims to work for a bank or a government agency.", 0.4),
    "prize": ("This message says the reader won a prize or will receive a refund.", 0.5),
    "urgency": ("This message pressures the reader to act immediately.", 0.35),
}
LABELS_AR = {
    "otp_request": "طلب رمز تحقق",
    "credential_request": "طلب كلمة مرور أو بيانات بطاقة",
    "money_request": "طلب تحويل مال",
    "secrecy": "طلب السرية ومنع التحقق",
    "account_threat": "تهديد بإيقاف الحساب",
    "impersonation": "ادعاء تمثيل جهة رسمية",
    "prize": "إغراء بجائزة أو استرداد",
    "urgency": "ضغط واستعجال",
}
REPORT_THRESHOLD = 0.75


@dataclass
class NliResult:
    score: float
    label_probs: dict[str, float]
    best_sentence: dict[str, tuple[int, int]]
    latency_ms: float
    device: str
    pairs: int
    hits: list[tuple[str, float, tuple[int, int]]] = field(default_factory=list)


def _load():
    return runtime.get(MODEL_ID, runtime.load_hf_nli)


def available() -> tuple[bool, str | None]:
    try:
        runtime.ensure_available(MODEL_ID)
        return True, None
    except runtime.ModelUnavailable as exc:
        return False, exc.reason


def analyze(text: str, sentence_spans: list[tuple[int, int]], batch_size: int = 16) -> NliResult:
    import torch

    lm = _load()
    tok, model = lm.obj
    ent = model.config.label2id.get("entailment", 0)

    spans = [s for s in sentence_spans if text[s[0] : s[1]].strip()][:24]  # bound cost
    pairs: list[tuple[int, str]] = []
    for si, _ in enumerate(spans):
        for label in HYPOTHESES:
            pairs.append((si, label))

    t0 = time.perf_counter()
    probs: dict[tuple[int, str], float] = {}
    with torch.inference_mode():
        for i in range(0, len(pairs), batch_size):
            chunk = pairs[i : i + batch_size]
            premises = [text[spans[si][0] : spans[si][1]][:600] for si, _ in chunk]
            hyps = [HYPOTHESES[label][0] for _, label in chunk]
            enc = tok(premises, hyps, return_tensors="pt", padding=True, truncation=True, max_length=256)
            enc = {k: v.to(lm.device) for k, v in enc.items()}
            logits = model(**enc).logits
            # Full 3-way softmax (entailment / neutral / contradiction). The common
            # zero-shot "multi_label" recipe drops `neutral` and renormalises
            # entailment vs contradiction; we measured that it assigns >0.9
            # entailment to unrelated hypotheses on benign Arabic text, so the
            # neutral mass must stay in the denominator.
            p_ent = torch.softmax(logits.float(), dim=1)[:, ent].tolist()
            for (si, label), p in zip(chunk, p_ent, strict=True):
                probs[(si, label)] = float(p)
    latency = (time.perf_counter() - t0) * 1000

    label_probs: dict[str, float] = {}
    best: dict[str, tuple[int, int]] = {}
    hits: list[tuple[str, float, tuple[int, int]]] = []
    for label in HYPOTHESES:
        cand = [(probs[(si, label)], si) for si in range(len(spans))]
        if not cand:
            continue
        p, si = max(cand)
        label_probs[label] = round(p, 4)
        best[label] = spans[si]
        if p >= REPORT_THRESHOLD:
            hits.append((label, p, spans[si]))

    # noisy-OR over intents; probabilities below 0.5 are treated as no evidence
    survive = 1.0
    for label, (_, factor) in HYPOTHESES.items():
        p = label_probs.get(label, 0.0)
        strength = max(0.0, (p - 0.5) / 0.5)
        survive *= 1.0 - factor * strength
    return NliResult(
        score=1.0 - survive,
        label_probs=label_probs,
        best_sentence=best,
        latency_ms=latency,
        device=lm.device,
        pairs=len(pairs),
        hits=hits,
    )
