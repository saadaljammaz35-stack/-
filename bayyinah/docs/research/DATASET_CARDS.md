# Dataset Cards

Manifests are committed (ids, labels, licences, hashes); media is **not**. Fetch with `python scripts/datasets.py fetch <name>` (some require `--accept-terms`). No minors' data; no cloned voices of real people (synthetic speech comes from MMS-TTS voices).

## `aradf_dev_calib`

- **Items:** 120 · **labels:** {1: 60, 0: 60}
- **name:** aradf_dev_calib
- **seed:** 20261129
- **purpose:** calibration and reliability estimation for audio detectors
- **license:** other (terms not stated; local non-commercial research evaluation only, no redistribution)
- **positive_class:** spoof
- **n:** 120
- **manifest_sha256:** d83c013610e351c32c5d8afe3c0b33c86c65677c1492de526655a364218a1567

## `aradf_t1_test`

- **Items:** 120 · **labels:** {1: 60, 0: 60}
- **name:** aradf_t1_test
- **seed:** 20261129
- **purpose:** held-out test: dialect generalisation (ArA-DF track 1 dev-test)
- **license:** other (terms not stated; local non-commercial research evaluation only, no redistribution)
- **positive_class:** spoof
- **n:** 120
- **manifest_sha256:** 8a8a800a6cb18aef1feb5854e699a06ee10e65e516c141f9285ccd8387a0927d

## `aradf_t2_test`

- **Items:** 100 · **labels:** {1: 50, 0: 50}
- **name:** aradf_t2_test
- **seed:** 20261129
- **purpose:** held-out test: acoustic/channel robustness (ArA-DF track 2 dev-test)
- **license:** other (terms not stated; local non-commercial research evaluation only, no redistribution)
- **positive_class:** spoof
- **n:** 100
- **manifest_sha256:** 6f084ebfdac7b9aaf4e751800e57dff9bde025af038ed4ceb4282907ef6f7b8e

## `aradf_train_lfcc`

- **Items:** 600 · **labels:** {1: 300, 0: 300}
- **name:** aradf_train_lfcc
- **seed:** 20261129
- **purpose:** training set for the in-house LFCC baseline only
- **license:** other (terms not stated; local non-commercial research evaluation only, no redistribution)
- **positive_class:** spoof
- **n:** 600
- **manifest_sha256:** 487f5727dec455ac0003c22b508f900f6334c5abdc45f37a5fefef4b4edde82a

## `arfraud_v1_dev`

- **Items:** 50 · **labels:** {1: 25, 0: 25}
- **name:** arfraud_v1_dev
- **seed:** 20261129
- **purpose:** Arabic/English fraud-message benchmark (dev)
- **license:** project-authored test messages (BAYYINAH team)
- **positive_class:** fraud
- **authoring_note:** Written by the project team after freezing lexicon v1.1.0. Same team wrote the lexicon: independence is limited (see EVALUATION_PROTOCOL.md).
- **n:** 50
- **manifest_sha256:** 74865f5737189795aa80be20c1533ee4efbaf424eb908650e3f5429dc2f317a5

## `arfraud_v1_test`

- **Items:** 50 · **labels:** {1: 25, 0: 25}
- **name:** arfraud_v1_test
- **seed:** 20261129
- **purpose:** Arabic/English fraud-message benchmark (test)
- **license:** project-authored test messages (BAYYINAH team)
- **positive_class:** fraud
- **authoring_note:** Written by the project team after freezing lexicon v1.1.0. Same team wrote the lexicon: independence is limited (see EVALUATION_PROTOCOL.md).
- **n:** 50
- **manifest_sha256:** 62ff2b8bc086759bea69d9ab6164c6b91d6c5c0f2b3e59f22d014a56cf278261

## `brspeech_test`

- **Items:** 80 · **labels:** {1: 40, 0: 40}
- **name:** brspeech_test
- **seed:** 20261129
- **purpose:** out-of-language generalisation test (Brazilian Portuguese)
- **license:** CC-BY-4.0
- **positive_class:** spoof
- **attribution:** AKCIT-Deepfake/BRSpeech-DF (CC BY 4.0)
- **n:** 80
- **manifest_sha256:** 158a731d5183b5752dc1c4fc118af5a51577e01a165e09e9a26106fb05bfb2ff

## `faceswap_images`

- **Items:** 120 · **labels:** {1: 60, 0: 60}
- **name:** faceswap_images
- **seed:** 20261129
- **purpose:** face-swap image detection (paired real/fake)
- **license:** MIT (dataset card); underlying images may carry their own licences
- **positive_class:** face_swapped
- **n:** 120
- **manifest_sha256:** 8841824c6859904cd630137f84387a914526a19cbe533a23ff02ae9a731a88cc

## `faceswap_video_constructed`

- **Items:** 50 · **labels:** {1: 25, 0: 25}
- **name:** faceswap_video_constructed
- **seed:** 20261129
- **purpose:** video pipeline on constructed clips (stills + zoom, H.264)
- **license:** MIT (dataset card); underlying images may carry their own licences
- **positive_class:** face_swapped
- **limitation:** No temporal manipulation: tests frame-level detection through video encoding only.
- **n:** 50
- **manifest_sha256:** 89169cd37216b046d2dd7804f8b7708deb8c283ca98938a474a90d997b711a97
