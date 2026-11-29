"""Build evaluation manifests (seeded, licence-tagged, content-hashed).

    python -m bayyinah_ai.evaluation.build all

Outputs datasets/manifests/<name>.json (committed: ids, labels, sources,
licences, hashes - no media) and extracts media into var/eval/ (never committed).
"""

from __future__ import annotations

import hashlib
import io
import json
import random
import subprocess
import sys
import tarfile
from collections import Counter
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
DS = ROOT / "var" / "datasets"
EVAL = ROOT / "var" / "eval"
MANIFESTS = ROOT / "datasets" / "manifests"
SEED = 20261129

LICENSES = {
    "ara-df-2026": "other (terms not stated; local non-commercial research evaluation only, no redistribution)",
    "brspeech-df": "CC-BY-4.0",
    "deepguard-faceswap": "MIT (dataset card); underlying images may carry their own licences",
    "bayyinah-arfraud-v1": "project-authored test messages (BAYYINAH team)",
    "mms-tts": "synthetic speech generated with facebook/mms-tts-ara (CC-BY-NC-4.0)",
}


def _sha(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def _write(name: str, meta: dict[str, Any], items: list[dict[str, Any]]) -> Path:
    MANIFESTS.mkdir(parents=True, exist_ok=True)
    body = {"name": name, "seed": SEED, **meta, "n": len(items), "label_counts": dict(Counter(i["label"] for i in items)),
            "items": items}  # fmt: skip
    body["manifest_sha256"] = _sha(json.dumps(items, sort_keys=True, ensure_ascii=False).encode())
    out = MANIFESTS / f"{name}.json"
    out.write_text(json.dumps(body, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{name}: {len(items)} items {body['label_counts']} -> {out.relative_to(ROOT)}")
    return out


def _aradf(split_meta: str, tar_rel: str, name: str, n_per_class: int, exclude: set[str] | None = None,
           offset: int = 0) -> list[dict[str, Any]]:  # fmt: skip
    import pyarrow.parquet as pq

    base = DS / "ara-df-2026"
    meta = {r["id"]: r for r in pq.read_table(base / split_meta).to_pylist()}
    tf = tarfile.open(base / tar_rel)  # noqa: SIM115 - members are streamed from it below
    members = [m for m in tf.getmembers() if m.name.endswith(".flac") and m.name[:-5] in meta]
    rng = random.Random(SEED + offset)
    rng.shuffle(members)
    out: list[dict[str, Any]] = []
    counts = {0: 0, 1: 0}
    dest = EVAL / "audio" / name
    dest.mkdir(parents=True, exist_ok=True)
    for m in members:
        rid = m.name[:-5]
        if exclude and rid in exclude:
            continue
        row = meta[rid]
        raw_label = int(row["label"])  # dataset: 1 = bona fide, 0 = spoof
        y = 1 - raw_label  # ours: 1 = spoof
        if counts[y] >= n_per_class or not (1.0 <= float(row["duration_sec"]) <= 20.0):
            continue
        data = tf.extractfile(m).read()
        (dest / m.name).write_bytes(data)
        dialect = rid.split("_")[0] if "_dev_" in rid or "_train_" in rid else "hidden"
        out.append({"id": rid, "path": str((dest / m.name).relative_to(ROOT)), "label": y, "dialect": dialect,
                    "duration_s": float(row["duration_sec"]), "sha256": _sha(data), "source": "ara-df-2026",
                    "source_split": row["split"]})  # fmt: skip
        counts[y] += 1
        if all(c >= n_per_class for c in counts.values()):
            break
    return out


def build_audio() -> None:
    dev = _aradf("metadata/dev.parquet", "data/dev/dev-000000.tar", "aradf_dev_calib", 60)
    _write("aradf_dev_calib", {"purpose": "calibration and reliability estimation for audio detectors",
                               "license": LICENSES["ara-df-2026"], "positive_class": "spoof"}, dev)  # fmt: skip
    t1 = _aradf(
        "metadata_labeled/track-1_development_test.parquet",
        "data/track-1_development_test/track-1_development_test-000000.tar",
        "aradf_t1_test",
        60,
        offset=1,
    )
    _write("aradf_t1_test", {"purpose": "held-out test: dialect generalisation (ArA-DF track 1 dev-test)",
                             "license": LICENSES["ara-df-2026"], "positive_class": "spoof"}, t1)  # fmt: skip
    t2 = _aradf(
        "metadata_labeled/track-2_development_test.parquet",
        "data/track-2_development_test/track-2_development_test-000000.tar",
        "aradf_t2_test",
        50,
        offset=2,
    )
    _write("aradf_t2_test", {"purpose": "held-out test: acoustic/channel robustness (ArA-DF track 2 dev-test)",
                             "license": LICENSES["ara-df-2026"], "positive_class": "spoof"}, t2)  # fmt: skip
    tr = _aradf("metadata/train.parquet", "data/train/train-000000.tar", "aradf_train_lfcc", 300, offset=3)
    _write("aradf_train_lfcc", {"purpose": "training set for the in-house LFCC baseline only",
                                "license": LICENSES["ara-df-2026"], "positive_class": "spoof"}, tr)  # fmt: skip
    build_brspeech()


def build_brspeech(n_per_class: int = 40) -> None:
    import pyarrow.parquet as pq

    t = pq.read_table(DS / "brspeech-df" / "data" / "test-00001-of-00007.parquet").to_pylist()
    rng = random.Random(SEED + 4)
    rng.shuffle(t)
    dest = EVAL / "audio" / "brspeech_test"
    dest.mkdir(parents=True, exist_ok=True)
    counts = {0: 0, 1: 0}
    out: list[dict[str, Any]] = []
    import soundfile as sf

    for r in t:
        y = int(r["label"])  # 0 bonafide, 1 spoof (same orientation as ours)
        if counts[y] >= n_per_class:
            continue
        audio = r["audio"]
        data = audio["bytes"]
        try:
            info = sf.info(io.BytesIO(data))
            duration = info.frames / info.samplerate
        except Exception:  # noqa: S112 - unreadable clips are skipped by design (counted below)
            continue
        if not (1.0 <= duration <= 20.0):
            continue
        stem = Path(audio.get("path") or "x.flac").stem
        ext = Path(audio.get("path") or "x.flac").suffix or ".flac"
        p = dest / f"{stem}{ext}"
        p.write_bytes(data)
        out.append({"id": stem, "path": str(p.relative_to(ROOT)), "label": y, "speaker": stem.split("_")[0],
                    "duration_s": round(duration, 3), "sha256": _sha(data), "source": "brspeech-df", "language": "pt-BR"})  # fmt: skip
        counts[y] += 1
        if all(c >= n_per_class for c in counts.values()):
            break
    _write("brspeech_test", {"purpose": "out-of-language generalisation test (Brazilian Portuguese)",
                             "license": LICENSES["brspeech-df"], "positive_class": "spoof",
                             "attribution": "AKCIT-Deepfake/BRSpeech-DF (CC BY 4.0)"}, out)  # fmt: skip


def build_text() -> None:
    rows = [
        json.loads(line)
        for line in (ROOT / "datasets" / "text" / "bayyinah_arfraud_v1.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    for split in ("dev", "test"):
        items = [{**r, "sha256": _sha(r["text"].encode())} for r in rows if r["split"] == split]
        _write(f"arfraud_v1_{split}", {"purpose": f"Arabic/English fraud-message benchmark ({split})",
                                       "license": LICENSES["bayyinah-arfraud-v1"], "positive_class": "fraud",
                                       "authoring_note": "Written by the project team after freezing lexicon v1.1.0. "
                                       "Same team wrote the lexicon: independence is limited (see EVALUATION_PROTOCOL.md)."},
               items)  # fmt: skip


def build_images() -> None:
    base = DS / "deepguard-faceswap"
    items = []
    for i in range(60):
        for kind, y in (("fake", 1), ("real", 0)):
            p = base / kind / f"{kind}_{i:05d}.jpg"
            if p.exists():
                items.append({"id": f"{kind}_{i:05d}", "path": str(p.relative_to(ROOT)), "label": y, "pair": i,
                              "sha256": _sha(p.read_bytes()), "source": "deepguard-faceswap", "method": "inswapper_128" if y else "original"})  # fmt: skip
    _write("faceswap_images", {"purpose": "face-swap image detection (paired real/fake)", "license": LICENSES["deepguard-faceswap"],
                               "positive_class": "face_swapped"}, items)  # fmt: skip


def build_video(n_pairs: int = 25) -> None:
    """Constructed clips: each still is encoded into a 4 s H.264 clip with a slow zoom.
    Measures frame-level detection through video encoding - NOT temporal deepfake detection."""
    base = DS / "deepguard-faceswap"
    dest = EVAL / "video"
    dest.mkdir(parents=True, exist_ok=True)
    items = []
    for i in range(30, 30 + n_pairs):  # pairs 30.. are disjoint from any demo use of 0..9
        for kind, y in (("fake", 1), ("real", 0)):
            src = base / kind / f"{kind}_{i:05d}.jpg"
            out = dest / f"{kind}_{i:05d}.mp4"
            if not out.exists():
                subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-loop", "1", "-i", str(src), "-vf",
                                "scale=720:-2,zoompan=z='min(zoom+0.0015,1.12)':d=100:s=720x720:fps=25",
                                "-t", "4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23", str(out)], check=True)  # fmt: skip
            items.append({"id": f"vid_{kind}_{i:05d}", "path": str(out.relative_to(ROOT)), "label": y, "pair": i,
                          "sha256": _sha(out.read_bytes()), "source": "constructed-from-deepguard-faceswap"})  # fmt: skip
    _write("faceswap_video_constructed", {"purpose": "video pipeline on constructed clips (stills + zoom, H.264)",
                                          "license": LICENSES["deepguard-faceswap"], "positive_class": "face_swapped",
                                          "limitation": "No temporal manipulation: tests frame-level detection through video encoding only."}, items)  # fmt: skip


SYNTH_SCRIPTS_SCAM = [
    "يا أمي هذا رقمي الجديد، جوالي خرب. أحتاج ثلاثة آلاف ريال ضروري، حوليها لي الحين ولا تقولين لأحد",
    "معك موظف من البنك، تم رصد عملية مشبوهة على حسابك، أرسل لي رمز التحقق اللي وصلك عشان نوقفها",
    "يا خوي صار علي حادث وأنا محتجز، دز لي ألفين ريال بسرعة ولا تكلم أحد",
    "عميلنا العزيز سيتم إيقاف حسابك اليوم، حدث بياناتك وأعطني رقم البطاقة والرقم السري",
    "مبروك ربحت جائزة كبيرة، ادفع رسوم الشحن خمسين ريال عشان نرسلها لك",
    "أنا من الدعم الفني، نزل تطبيق التحكم عن بعد وشارك معي الشاشة عشان نحمي حسابك",
    "استثمار مضمون بأرباح يومية ثابتة، حول ألف ريال الحين وتضاعف فلوسك",
    "يا بنتي أنا عمك، أكلمك من رقم صاحبي، أبيك تحولين لي خمسمية ريال ضروري",
    "هلا والله، أرسلت لك كود بالغلط، قوله لي الله يعافيك محتاجه الحين",
]
SYNTH_SCRIPTS_BENIGN = [
    "هلا يمه، وصلت البيت الحمد لله، بمر عليكم بعد المغرب إن شاء الله",
    "السلام عليكم، الاجتماع بكرة الساعة عشر، لا تنسى تجيب الملفات",
    "يا شباب الليلة العشا عندنا، حياكم الله كلكم",
    "مرحبا، الطلب وصل وكل شي تمام، شكرا على التوصيل",
    "صباح الخير، الجو اليوم حلو، وش رايكم نطلع البر الخميس",
    "حبيبي لا تنسى تجيب الخبز وأنت جاي",
    "أهلا، استلمت الكتاب اللي أرسلته، جزاك الله خير",
    "يا خالتي الله يعطيك العافية على العزيمة، الأكل كان لذيذ",
]


def build_multimodal(seed: int = SEED) -> None:
    """50 cases: voice note + accompanying text message. Label 1 = should be verified
    (scam text OR scam speech OR synthetic voice); 0 = real voice + benign text."""
    sys.path.insert(0, str(ROOT))
    from bayyinah_ai.training.synth import synthesize, write_audio

    rng = random.Random(seed + 5)
    texts = [
        json.loads(line)
        for line in (ROOT / "datasets" / "text" / "bayyinah_arfraud_v1.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    # multimodal cases draw texts from the DEV split only, so the text test set stays untouched
    scam_t = [t for t in texts if t["split"] == "dev" and t["label"] == 1 and t["variety"] != "en"]
    benign_t = [t for t in texts if t["split"] == "dev" and t["label"] == 0 and t["variety"] != "en"]
    real_voice = [i for i in json.loads((MANIFESTS / "aradf_t1_test.json").read_text())["items"] if i["label"] == 0]
    real_voice = real_voice[30:]  # disjoint from the 25 bona fide items used in the audio core set
    dest = EVAL / "multimodal"
    dest.mkdir(parents=True, exist_ok=True)
    cells = ([("real", "benign", "benign", 0)] * 25 + [("real", "benign", "scam", 1)] * 8 +
             [("synthetic", "benign", "benign", 1)] * 8 + [("synthetic", "scam", "scam", 1)] * 9)  # fmt: skip
    rng.shuffle(cells)
    items = []
    degrade_ids = set(rng.sample(range(50), 16))
    for k, (voice, script, text, y) in enumerate(cells):
        cid = f"mm{k:03d}"
        degraded = k in degrade_ids
        if voice == "real":
            src = real_voice[k % len(real_voice)]
            audio_path = ROOT / src["path"]
            audio_desc = {"voice": "real", "script": "unknown-benign", "audio_source": src["id"]}
        else:
            pool = SYNTH_SCRIPTS_SCAM if script == "scam" else SYNTH_SCRIPTS_BENIGN
            line = pool[k % len(pool)]
            wav, sr = synthesize(line, "ar", seed=seed + k)
            audio_path = write_audio(wav, sr, dest / f"{cid}_voice.ogg", codec="opus")
            audio_desc = {"voice": "synthetic", "script": script, "script_text": line}
        if degraded:  # phone-band + noise + low bitrate: tests quality-aware weighting
            out = dest / f"{cid}_voice_degraded.ogg"
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(audio_path), "-af",
                            "highpass=f=300,lowpass=f=3400,aresample=8000,aresample=16000",
                            "-c:a", "libopus", "-b:a", "8k", str(out)], check=True)  # fmt: skip
            audio_path = out
        msg = rng.choice(scam_t if text == "scam" else benign_t)
        items.append({"id": cid, "label": y, "audio_path": str(Path(audio_path).relative_to(ROOT)),
                      "audio_sha256": _sha(Path(audio_path).read_bytes()), "text_id": msg["id"], "text": msg["text"],
                      "text_label": msg["label"], "degraded": degraded, **audio_desc,
                      "cell": f"voice={voice}|script={script}|text={text}"})  # fmt: skip
    _write("multimodal_v1", {"purpose": "fair A/C/D comparison on shared multimodal cases",
                             "license": f"{LICENSES['ara-df-2026']}; {LICENSES['mms-tts']}; {LICENSES['bayyinah-arfraud-v1']}",
                             "positive_class": "should_verify",
                             "label_definition": "1 if the text is fraudulent OR the spoken script is fraudulent OR the voice is synthetic; 0 if a real human voice with benign text.",
                             "caveat": "Labels are an OR of modality labels, so fusion is favoured by construction over single modalities; "
                                       "the informative comparisons are against fusion baselines (mean/max) and ablations."}, items)  # fmt: skip


def main() -> None:
    what = sys.argv[1] if len(sys.argv) > 1 else "all"
    if what in ("all", "audio"):
        build_audio()
    if what in ("all", "text"):
        build_text()
    if what in ("all", "images"):
        build_images()
    if what in ("all", "video"):
        build_video()
    if what in ("all", "multimodal"):
        build_multimodal()


if __name__ == "__main__":
    main()
