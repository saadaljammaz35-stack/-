#!/usr/bin/env bash
# Runs the whole BAYYINAH research-lab pipeline. Every step is resumable:
# re-running after an interruption continues where it stopped.
set -uo pipefail
cd "$(dirname "$0")/.."
. .venv/bin/activate
export BAYYINAH_INFERENCE_THREADS="${BAYYINAH_INFERENCE_THREADS:-3}"
LOG=var/eval/research_lab.log
mkdir -p var/eval
step() { echo "=== $(date -u +%H:%M:%S) $*" | tee -a "$LOG"; }
step "audio";        python -m bayyinah_ai.evaluation.run audio        >> "$LOG" 2>&1 || step "audio FAILED"
step "lfcc";         python -m bayyinah_ai.evaluation.run lfcc         >> "$LOG" 2>&1 || step "lfcc FAILED"
step "text";         python -m bayyinah_ai.evaluation.run text         >> "$LOG" 2>&1 || step "text FAILED"
step "external_sms"; python -m bayyinah_ai.evaluation.run external_sms >> "$LOG" 2>&1 || step "external_sms FAILED"
step "images";       python -m bayyinah_ai.evaluation.run images       >> "$LOG" 2>&1 || step "images FAILED"
step "build video";  python -m bayyinah_ai.evaluation.build video      >> "$LOG" 2>&1 || step "build video FAILED"
step "video";        python -m bayyinah_ai.evaluation.run video        >> "$LOG" 2>&1 || step "video FAILED"
step "build multimodal"; [ -f datasets/manifests/multimodal_v1.json ] || python -m bayyinah_ai.evaluation.build multimodal >> "$LOG" 2>&1 || step "build multimodal FAILED"
step "multimodal";   python -m bayyinah_ai.evaluation.run multimodal   >> "$LOG" 2>&1 || step "multimodal FAILED"
step "done"
