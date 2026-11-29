"""In-house baseline: LFCC statistics + logistic regression (CPU, minutes).

LFCC front-ends are the classic ASVspoof baseline family. This model is
trained by BAYYINAH on ArA-DF-2026 train shard 0 (Egyptian Arabic) and saved
as plain JSON coefficients (no pickle -> no unsafe deserialisation).
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

ARTIFACT = Path(__file__).resolve().parent / "artifacts" / "lfcc_lr_v1.json"


def train_and_save(X: np.ndarray, y: np.ndarray, seed: int = 20261129) -> dict[str, float]:
    from sklearn.linear_model import LogisticRegressionCV
    from sklearn.preprocessing import StandardScaler

    scaler = StandardScaler().fit(X)
    clf = LogisticRegressionCV(Cs=10, cv=5, max_iter=5000, random_state=seed, scoring="roc_auc").fit(scaler.transform(X), y)
    ARTIFACT.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "model": "lfcc_lr_v1", "features": "LFCC(20) mean/std + delta mean/std (80 dims)",
        "train_set": "datasets/manifests/aradf_train_lfcc.json", "n_train": int(len(y)), "seed": seed,
        "mean": scaler.mean_.tolist(), "scale": scaler.scale_.tolist(),
        "coef": clf.coef_[0].tolist(), "intercept": float(clf.intercept_[0]), "C": float(clf.C_[0]),
        "cv_auc": float(np.max(np.mean(clf.scores_[1], axis=0))),
    }  # fmt: skip
    ARTIFACT.write_text(json.dumps(payload), encoding="utf-8")
    print(f"LFCC baseline trained: C={payload['C']:.4g} cv_auc={payload['cv_auc']:.3f} -> {ARTIFACT}")
    return {"cv_auc": payload["cv_auc"]}


def predict(features: np.ndarray) -> np.ndarray:
    p = json.loads(ARTIFACT.read_text(encoding="utf-8"))
    z = (np.atleast_2d(features) - np.array(p["mean"])) / np.array(p["scale"])
    logit = z @ np.array(p["coef"]) + p["intercept"]
    return 1 / (1 + np.exp(-logit))
