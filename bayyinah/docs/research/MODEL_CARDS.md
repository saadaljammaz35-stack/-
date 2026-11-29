# Model Cards

Every model is open, run locally, pinned to an exact revision and verified by SHA-256 (`python scripts/models.py verify`). Generated from `ai/models.yaml`. Reliability priors are design hypotheses used by fusion until replaced by measured values (`ai/fusion/reliability.json`).

## `voice.xlsr-deepfake` — XLS-R-53 Large deepfake speech classifier

- **Task:** audio_deepfake_detection · **engine:** voice · **dimension:** media_authenticity
- **Source:** https://huggingface.co/Gustking/wav2vec2-large-xlsr-deepfake-audio-classification @ `f7050b586236dc910d1157f430def2d0647b02b4`
- **Licence:** apache-2.0 · **framework:** transformers · **architecture:** Wav2Vec2ForSequenceClassification (XLS-R-53 large backbone, ~315M params)
- **Labels:** `{'spoof': 'fake', 'bonafide': 'real'}` · **languages:** ['multilingual-pretraining', 'evaluated-upstream-on-en']
- **Input:** {'sample_rate_hz': 16000, 'channels': 1, 'window_seconds': 4.0, 'min_speech_seconds': 1.0}
- **Resources:** {'ram_mb': 2600, 'disk_mb': 1205, 'cpu_ok': True, 'gpu_recommended': False}
- **Upstream-reported results (not verified by us):** {'dataset': 'ASVspoof2019 evaluation subset (per model card)', 'metrics': {'accuracy': 0.9286, 'precision': 0.9999, 'recall': 0.9205, 'f1': 0.9363, 'eer': 0.0401}, 'note': 'Self-reported by the model author; training data not fully documented.'}
- **Known limitations:** ['Training data is not fully documented by the author.', 'ASVspoof-style training data is mostly English read speech; generalisation to Arabic dialects, phone-channel audio and new TTS systems is not established.', 'Scores are not calibrated probabilities until BAYYINAH calibration is applied.']
- **Reliability prior (hypothesis):** 0.55

## `voice.ast-asvspoof5` — Audio Spectrogram Transformer fine-tuned on ASVspoof 5

- **Task:** audio_deepfake_detection · **engine:** voice · **dimension:** media_authenticity
- **Source:** https://huggingface.co/MattyB95/AST-ASVspoof5-Synthetic-Voice-Detection @ `f8187e7a7e8885df82c855ae833d4cf9d6f0d816`
- **Licence:** bsd-3-clause · **framework:** transformers · **architecture:** ASTForAudioClassification (~87M params)
- **Labels:** `{'spoof': 'Spoof', 'bonafide': 'Bonafide'}` · **languages:** ['en']
- **Input:** {'sample_rate_hz': 16000, 'channels': 1, 'window_seconds': 4.0, 'min_speech_seconds': 1.0}
- **Resources:** {'ram_mb': 900, 'disk_mb': 330, 'cpu_ok': True, 'gpu_recommended': False}
- **Upstream-reported results (not verified by us):** {'dataset': 'ASVspoof 5 validation split (per model card)', 'metrics': {'accuracy': 0.8333, 'f1': 0.8892, 'precision': 0.9209, 'recall': 0.8595}, 'note': 'Self-reported, in-domain validation split.'}
- **Known limitations:** ['Trained on English ASVspoof 5 data; Arabic performance unknown until measured.', 'Spectrogram models can be sensitive to codec and channel differences.']
- **Reliability prior (hypothesis):** 0.5

## `image.communityforensics-vit` — Community Forensics ViT-S AI-generated image detector

- **Task:** synthetic_image_detection · **engine:** image · **dimension:** media_authenticity
- **Source:** https://huggingface.co/buildborderless/CommunityForensics-DeepfakeDet-ViT @ `ac6ee457bea904a373065754107451793b56db00` · paper: Park & Owens, Community Forensics: Using Thousands of Generators to Train Fake Image Detectors, CVPR 2025 (arXiv:2411.04125)
- **Licence:** mit · **framework:** transformers · **architecture:** ViTForImageClassification (ViT-Small/16, 384px, single sigmoid logit)
- **Labels:** `{'output': 'sigmoid_fake_probability'}` · **languages:** ['not-applicable']
- **Input:** {'min_side_px': 64, 'color': 'RGB'}
- **Resources:** {'ram_mb': 500, 'disk_mb': 84, 'cpu_ok': True, 'gpu_recommended': False}
- **Upstream-reported results (not verified by us):** {'dataset': 'Community Forensics evaluation (2.7M training images, 4,803 generators)', 'metrics': {}, 'note': 'See the paper for benchmark results; the checkpoint was re-uploaded upstream in July 2026 with a corrected config, which is the pinned revision.'}
- **Known limitations:** ['Detects fully or largely AI-generated imagery; it is not a face-swap detector.', 'Heavy recompression, resizing and screenshots reduce reliability.']
- **Reliability prior (hypothesis):** 0.6

## `vision.deepfake-face-vit` — ViT-B face deepfake classifier (Deep-Fake-Detector v2)

- **Task:** face_manipulation_detection · **engine:** vision · **dimension:** media_authenticity
- **Source:** https://huggingface.co/prithivMLmods/Deep-Fake-Detector-v2-Model @ `3a99ae26f52c7ac7c3a53103b6cf3a8b617f7093`
- **Licence:** apache-2.0 · **framework:** transformers · **architecture:** ViTForImageClassification (ViT-Base/16, 224px)
- **Labels:** `{'spoof': 'Deepfake', 'bonafide': 'Realism'}` · **languages:** ['not-applicable']
- **Input:** {'face_crop': True, 'min_face_px': 48}
- **Resources:** {'ram_mb': 900, 'disk_mb': 330, 'cpu_ok': True, 'gpu_recommended': False}
- **Upstream-reported results (not verified by us):** {'dataset': 'Undisclosed curated real/deepfake image set (56,001 test images per model card)', 'metrics': {'accuracy': 0.9212, 'f1_macro': 0.921}, 'note': 'Self-reported; training data provenance not documented.'}
- **Known limitations:** ['Training data provenance is not documented by the author.', 'Frame-level classifier; it has no temporal model.', 'Performance on Middle-Eastern faces, low light and compressed messaging-app video is unknown until measured.']
- **Reliability prior (hypothesis):** 0.45

## `language.mdeberta-xnli` — mDeBERTa-v3 multilingual NLI (zero-shot intent classifier)

- **Task:** zero_shot_text_classification · **engine:** language · **dimension:** fraud_intent
- **Source:** https://huggingface.co/MoritzLaurer/mDeBERTa-v3-base-xnli-multilingual-nli-2mil7 @ `b5113eb38ab63efdd7f280f8c144ea8b13f978ce`
- **Licence:** mit · **framework:** transformers · **architecture:** DebertaV2ForSequenceClassification (~279M params)
- **Labels:** `{'entailment': 'entailment'}` · **languages:** ['ar', 'en', 'multilingual']
- **Input:** {'max_tokens': 512}
- **Resources:** {'ram_mb': 1500, 'disk_mb': 560, 'cpu_ok': True, 'gpu_recommended': False}
- **Upstream-reported results (not verified by us):** {'dataset': 'XNLI test (per model card)', 'metrics': {}, 'note': 'NLI accuracy is not fraud-detection accuracy; used only as a zero-shot intent signal.'}
- **Known limitations:** ['Zero-shot NLI was never trained on fraud data; it detects stated intents, not deception.', 'Dialectal Arabic (Najdi, Hijazi, Gulf) is under-represented in NLI training data.']
- **Reliability prior (hypothesis):** 0.4

## `asr.whisper-small` — Whisper small (CTranslate2 conversion for faster-whisper)

- **Task:** speech_recognition · **engine:** voice · **dimension:** none
- **Source:** https://huggingface.co/Systran/faster-whisper-small @ `536b0662742c02347bc0e980a01041f333bce120`
- **Licence:** mit · **framework:** ctranslate2 · **architecture:** Whisper small (~244M params), int8 on CPU
- **Labels:** `{}` · **languages:** ['ar', 'en', 'multilingual']
- **Input:** {'sample_rate_hz': 16000, 'channels': 1}
- **Resources:** {'ram_mb': 1000, 'disk_mb': 470, 'cpu_ok': True, 'gpu_recommended': False}
- **Upstream-reported results (not verified by us):** {'dataset': 'OpenAI Whisper paper (FLEURS/CommonVoice WER tables)', 'metrics': {}, 'note': 'Arabic dialect WER for the small model is high; use medium/large-v3 in GPU mode.'}
- **Known limitations:** ['Whisper is a transcription model, not a deepfake detector.', 'Saudi dialect transcription accuracy is limited for the small model.']
- **Reliability prior (hypothesis):** 0.0

## `vision.yunet-face` — YuNet face detector (OpenCV Zoo)

- **Task:** face_detection · **engine:** vision · **dimension:** none
- **Source:** https://huggingface.co/opencv/face_detection_yunet @ `3cc26e7f1014a5ee5d74a42acee58bafc9d0a310`
- **Licence:** mit · **framework:** opencv-dnn · **architecture:** YuNet (~75k params ONNX)
- **Labels:** `{}` · **languages:** ['not-applicable']
- **Input:** {'color': 'BGR'}
- **Resources:** {'ram_mb': 50, 'disk_mb': 1, 'cpu_ok': True, 'gpu_recommended': False}
- **Upstream-reported results (not verified by us):** {'dataset': 'WIDER Face', 'metrics': {}, 'note': 'Used only to locate faces for authenticity analysis. No identification.'}
- **Known limitations:** ['Used for face localisation only. BAYYINAH never identifies, matches or stores faces.']
- **Reliability prior (hypothesis):** 0.0
