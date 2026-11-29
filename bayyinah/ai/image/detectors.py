"""Shared visual detectors (used by Image and Vision Intelligence).

Faces are located only to crop them for manipulation analysis. BAYYINAH never
identifies faces, never computes identity embeddings, never compares faces
across files or with the internet, and stores no face data.
"""

from __future__ import annotations

import time
from typing import Any

import numpy as np
from PIL import Image

from bayyinah_inference import runtime

SYNTH_ID = "image.communityforensics-vit"
FACE_ID = "vision.deepfake-face-vit"
YUNET_ID = "vision.yunet-face"


def synthetic_scores(images: list[Image.Image], batch: int = 8) -> tuple[list[float], float]:
    """P(AI-generated) per image from the Community Forensics ViT (sigmoid output)."""
    import torch

    lm = runtime.get(SYNTH_ID, runtime.load_hf_image_classifier)
    proc, model = lm.obj
    out: list[float] = []
    t0 = time.perf_counter()
    with torch.inference_mode():
        for i in range(0, len(images), batch):
            inputs = proc(images=[im.convert("RGB") for im in images[i : i + batch]], return_tensors="pt")
            inputs = {k: v.to(lm.device) for k, v in inputs.items()}
            logits = model(**inputs).logits.float()
            out.extend(float(p) for p in torch.sigmoid(logits[:, 0]))
    return out, (time.perf_counter() - t0) * 1000


def face_scores(crops: list[Image.Image], batch: int = 8) -> tuple[list[float], float]:
    """P(manipulated) per face crop."""
    import torch

    lm = runtime.get(FACE_ID, runtime.load_hf_image_classifier)
    proc, model = lm.obj
    spoof_label = runtime.spec(FACE_ID).labels["spoof"]
    idx = next(int(i) for i, n in model.config.id2label.items() if n == spoof_label)
    out: list[float] = []
    t0 = time.perf_counter()
    with torch.inference_mode():
        for i in range(0, len(crops), batch):
            inputs = proc(images=[c.convert("RGB") for c in crops[i : i + batch]], return_tensors="pt")
            inputs = {k: v.to(lm.device) for k, v in inputs.items()}
            probs = torch.softmax(model(**inputs).logits.float(), dim=-1)[:, idx]
            out.extend(float(p) for p in probs)
    return out, (time.perf_counter() - t0) * 1000


def detect_faces(rgb: np.ndarray, min_size: int = 48, max_faces: int = 8) -> list[dict[str, Any]]:
    """Face boxes (x, y, w, h in original pixel coordinates) with detector confidence."""
    import cv2

    lm = runtime.get(YUNET_ID, runtime.load_yunet)
    h, w = rgb.shape[:2]
    scale = min(1.0, 1024 / max(h, w))
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    if scale < 1.0:
        bgr = cv2.resize(bgr, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    det = lm.obj
    det.setInputSize((bgr.shape[1], bgr.shape[0]))
    _, faces = det.detect(bgr)
    boxes: list[dict[str, Any]] = []
    if faces is None:
        return boxes
    for f in faces:
        x, y, fw, fh = (float(v) / scale for v in f[:4])
        if min(fw, fh) < min_size:
            continue
        boxes.append({"x": int(max(0, x)), "y": int(max(0, y)), "w": int(fw), "h": int(fh), "confidence": round(float(f[-1]), 3)})
    boxes.sort(key=lambda b: -(b["w"] * b["h"]))
    return boxes[:max_faces]


def crop_face(img: Image.Image, box: dict[str, Any], margin: float = 0.3) -> Image.Image:
    x, y, w, h = box["x"], box["y"], box["w"], box["h"]
    mx, my = int(w * margin), int(h * margin)
    return img.crop((max(0, x - mx), max(0, y - my), min(img.width, x + w + mx), min(img.height, y + h + my)))


def tiles(img: Image.Image, grid: int = 3) -> list[tuple[tuple[int, int, int, int], Image.Image]]:
    """Overlapping grid tiles (each 1/2 of the side) for region-level scoring."""
    W, H = img.size
    tw, th = W // 2, H // 2
    out = []
    for gy in range(grid):
        for gx in range(grid):
            x0 = int(gx * (W - tw) / (grid - 1)) if grid > 1 else 0
            y0 = int(gy * (H - th) / (grid - 1)) if grid > 1 else 0
            box = (x0, y0, x0 + tw, y0 + th)
            out.append((box, img.crop(box)))
    return out
