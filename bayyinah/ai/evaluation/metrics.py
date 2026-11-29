"""Evaluation metrics with bootstrap confidence intervals (numpy only).

Conventions: y = 1 is the positive class (spoof / fraud / suspicious);
scores are risk scores (higher = more likely positive).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np


def roc_auc(y: np.ndarray, s: np.ndarray) -> float | None:
    """Mann-Whitney U formulation (ties count 1/2)."""
    pos, neg = s[y == 1], s[y == 0]
    if len(pos) == 0 or len(neg) == 0:
        return None
    order = np.argsort(np.concatenate([pos, neg]), kind="mergesort")
    ranks = np.empty(len(order))
    allv = np.concatenate([pos, neg])[order]
    i = 0
    r = np.empty(len(allv))
    while i < len(allv):  # average ranks for ties
        j = i
        while j + 1 < len(allv) and allv[j + 1] == allv[i]:
            j += 1
        r[i : j + 1] = (i + j) / 2 + 1
        i = j + 1
    ranks[order] = r
    rank_pos = ranks[: len(pos)].sum()
    return float((rank_pos - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg)))


def roc_curve(y: np.ndarray, s: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    thr = np.unique(s)[::-1]
    thr = np.concatenate([[np.inf], thr, [-np.inf]])
    P, N = max(1, int((y == 1).sum())), max(1, int((y == 0).sum()))
    tpr = np.array([((s >= t) & (y == 1)).sum() / P for t in thr])
    fpr = np.array([((s >= t) & (y == 0)).sum() / N for t in thr])
    return fpr, tpr, thr


def eer(y: np.ndarray, s: np.ndarray) -> tuple[float | None, float | None]:
    """Equal error rate and the threshold where FPR == FNR (interpolated)."""
    if len(np.unique(y)) < 2:
        return None, None
    fpr, tpr, thr = roc_curve(y, s)
    fnr = 1 - tpr
    d = fpr - fnr
    idx = np.where(np.diff(np.sign(d)) != 0)[0]
    if len(idx) == 0:
        k = int(np.argmin(np.abs(d)))
        return float((fpr[k] + fnr[k]) / 2), float(thr[k])
    k = int(idx[0])
    # linear interpolation between k and k+1
    a, b = d[k], d[k + 1]
    w = a / (a - b) if a != b else 0.5
    e = fpr[k] + w * (fpr[k + 1] - fpr[k])
    t = thr[k] if np.isinf(thr[k + 1]) else thr[k] + w * (thr[k + 1] - thr[k])
    return float(e), float(t) if np.isfinite(t) else None


def average_precision(y: np.ndarray, s: np.ndarray) -> float | None:
    if (y == 1).sum() == 0:
        return None
    order = np.argsort(-s, kind="mergesort")
    ys = y[order]
    tp = np.cumsum(ys)
    precision = tp / np.arange(1, len(ys) + 1)
    return float((precision * ys).sum() / ys.sum())


def at_threshold(y: np.ndarray, s: np.ndarray, t: float) -> dict[str, float | int | None]:
    p = (s >= t).astype(int)
    tp = int(((p == 1) & (y == 1)).sum())
    tn = int(((p == 0) & (y == 0)).sum())
    fp = int(((p == 1) & (y == 0)).sum())
    fn = int(((p == 0) & (y == 1)).sum())
    prec = tp / (tp + fp) if tp + fp else None
    rec = tp / (tp + fn) if tp + fn else None
    f1 = 2 * prec * rec / (prec + rec) if prec and rec else (0.0 if prec is not None and rec is not None else None)
    return {
        "threshold": t, "tp": tp, "tn": tn, "fp": fp, "fn": fn,
        "accuracy": (tp + tn) / len(y) if len(y) else None, "precision": prec, "recall": rec, "f1": f1,
        "fpr": fp / (fp + tn) if fp + tn else None, "fnr": fn / (fn + tp) if fn + tp else None,
    }  # fmt: skip


def brier(y: np.ndarray, p: np.ndarray) -> float:
    return float(np.mean((p - y) ** 2))


def ece(y: np.ndarray, p: np.ndarray, bins: int = 10) -> float:
    edges = np.linspace(0, 1, bins + 1)
    total = 0.0
    for lo, hi in zip(edges[:-1], edges[1:], strict=True):
        m = (p >= lo) & ((p < hi) if hi < 1 else (p <= hi))
        if m.any():
            total += m.mean() * abs(p[m].mean() - y[m].mean())
    return float(total)


def bootstrap_ci(fn: Any, y: np.ndarray, s: np.ndarray, n: int = 1000, seed: int = 20261129, alpha: float = 0.05) -> tuple[float | None, float | None]:
    rng = np.random.default_rng(seed)
    vals = []
    idx = np.arange(len(y))
    for _ in range(n):
        b = rng.choice(idx, size=len(idx), replace=True)
        if len(np.unique(y[b])) < 2:
            continue
        v = fn(y[b], s[b])
        if isinstance(v, tuple):
            v = v[0]
        if v is not None:
            vals.append(v)
    if len(vals) < n * 0.5:
        return None, None
    return float(np.quantile(vals, alpha / 2)), float(np.quantile(vals, 1 - alpha / 2))


@dataclass
class Summary:
    n: int
    n_pos: int
    auc: float | None
    auc_ci: tuple[float | None, float | None]
    eer: float | None
    eer_ci: tuple[float | None, float | None]
    eer_threshold: float | None
    ap: float | None
    at_05: dict[str, Any]
    brier: float
    ece: float
    abstained: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items()}


def summarize(y: list[int] | np.ndarray, s: list[float] | np.ndarray, threshold: float = 0.5, ci: bool = True) -> Summary:
    y_ = np.asarray(y, dtype=int)
    s_ = np.asarray(s, dtype=float)
    e, et = eer(y_, s_)
    return Summary(
        n=len(y_), n_pos=int(y_.sum()),
        auc=roc_auc(y_, s_), auc_ci=bootstrap_ci(roc_auc, y_, s_) if ci else (None, None),
        eer=e, eer_ci=bootstrap_ci(eer, y_, s_) if ci else (None, None), eer_threshold=et,
        ap=average_precision(y_, s_), at_05=at_threshold(y_, s_, threshold),
        brier=brier(y_, np.clip(s_, 0, 1)), ece=ece(y_, np.clip(s_, 0, 1)),
    )  # fmt: skip


def platt_fit(scores: np.ndarray, y: np.ndarray) -> tuple[float, float]:
    """Fit p = sigmoid(a * logit(s) + b) by regularised logistic regression."""
    from sklearn.linear_model import LogisticRegression

    eps = 1e-6
    x = np.log(np.clip(scores, eps, 1 - eps) / (1 - np.clip(scores, eps, 1 - eps))).reshape(-1, 1)
    lr = LogisticRegression(C=1.0).fit(x, y)
    return float(lr.coef_[0][0]), float(lr.intercept_[0])


def platt_apply(scores: np.ndarray, a: float, b: float) -> np.ndarray:
    eps = 1e-6
    x = np.log(np.clip(scores, eps, 1 - eps) / (1 - np.clip(scores, eps, 1 - eps)))
    return 1 / (1 + np.exp(-(a * x + b)))
