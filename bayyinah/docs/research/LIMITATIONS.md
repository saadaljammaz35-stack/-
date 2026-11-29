# Limitations

* **Small evaluations.** 50–300 items per benchmark; wide confidence intervals. Not evidence of field performance.
* **Voice detectors generalise poorly** across datasets/languages (see results); compressed phone-band audio is harder.
* **Author-written Arabic text set** (100 messages) may share the authors' biases; dialect coverage is partial.
* **No real-time call protection.** The app cannot listen to cellular, WhatsApp or FaceTime calls; users upload recordings.
* **No in-app recording or OS share-sheet on mobile** in this version (web has consented recording).
* **Thresholds are uncalibrated priors** (0.35 / 0.65) until calibration on a larger dev set.
* **Lip-sync analysis** is not implemented (reported as unavailable).
* **C2PA** absence is common and is never treated as evidence of fakery; verification depends on trust lists.
* **CPU-only** inference here: a voice note takes seconds to tens of seconds; video longer.
* **Unsigned iOS build**: installing on iPhone requires signing with the operator's Apple Developer account.
* **No external security audit or penetration test** yet; no app-store publication; no official endorsement or patent.
