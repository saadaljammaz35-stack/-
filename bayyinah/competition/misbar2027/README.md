# BAYYINAH × ZAYD — MISBAR 2027 visual package

Eight independent 4K posters (3840 × 2160 PNG, 16:9, Arabic-first with English) for the
بَيِّنة | BAYYINAH submission by فريق زَيْد | ZAYD Innovation Team.

| File | Content |
|---|---|
| `01_BAYYINAH_Cover.png` | Official cover: original BAYYINAH logo, team name, title, slogan, category |
| `02_Problem_and_Solution.png` | Illustrative scenario (labelled), six threats, five solution steps — no statistics |
| `03_System_Workflow.png` | Input → Analysis → Fusion → Output, each component marked implemented / partial / planned |
| `04_BAEFP_Innovation.png` | BAYYINAH Adaptive Evidence Fusion Protocol: five layers, the exact equations from `ai/fusion/engine.py`, traditional vs. adaptive fusion with measured AUCs |
| `05_Application_Interface.png` | Real screenshots of the running web app (desktop + phone) |
| `06_Voice_Analysis.png` | Real engine output on a synthetic test voice note: waveform, windows, transcript, quality, indicators |
| `07_Video_Analysis.png` | Real engine output on a team-made test clip (no real people): frames, region scores, audio track, fusion |
| `08_Scientific_Evaluation.png` | Test plan vs. executed, Accuracy/Precision/Recall/F1/FPR/AUC/latency for five systems, honest findings, expected impact |

## Honesty rules applied
* Every number comes from files produced by the running system or the research lab
  (`assets/data/*_evidence.json`, `datasets/results/`); `scripts/build_data.py` regenerates them.
* Illustrative content is labelled ("سيناريو تمثيلي"); planned items use dashed outlines.
* Region scores on poster 07 are the image model's per-tile outputs, not an explanation heatmap.
* No patent, "world first", official endorsement or proven impact is claimed; impact is labelled "expected".
* No real people: the voice is synthetic (facebook/mms-tts-ara, **CC BY-NC 4.0**) reading a script written by the
  team; the video is computer-rendered by `scripts/make_test_video.mjs`.
* The BAYYINAH logo is the original uploaded file, unmodified, on a plate of its own background colour (#F9FBFD).

## ZAYD logo
No ZAYD logo file was provided, so a plain typographic team name is shown (no logo was designed).
Put the official file at `assets/brand/zayd-logo.png` and re-render: it replaces the text automatically.

## Re-render
```bash
# stack running (API + worker + web) for fresh screenshots/results:
node competition/misbar2027/scripts/make_test_video.mjs      # test clip (synthetic voice + rendered frames)
node competition/misbar2027/scripts/capture_app.mjs          # real analyses + screenshots via Playwright
.venv/bin/python competition/misbar2027/scripts/build_data.py # data for the posters
node competition/misbar2027/scripts/render_posters.mjs        # → output/BAYYINAH_MISBAR_2027/*.png
```
Fonts: IBM Plex Sans Arabic / IBM Plex Sans (SIL OFL). Icons: Lucide (ISC).
