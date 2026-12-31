#!/usr/bin/env bash
# يبني ملفي اللعبة والحزم الثلاث داخل builds/.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p builds
rm -f builds/ZawalAlKhatar-{Source,Assets,Backup}.zip
lune run tools/bake
rojo build -o builds/ZawalAlKhatar.rbxl
rojo build -o builds/ZawalAlKhatar.rbxlx
CONFIG=(default.project.json rokit.toml selene.toml roblox_min.yml stylua.toml .luaurc .gitignore)
DOCS=(README.md README_AR.md CHANGELOG.md DEVELOPMENT_STATUS.md TEST_REPORT.md PROJECT_MEMORY.md)
SKIP=(-x '*__pycache__*' -x '*.pyc' -x '*.DS_Store')
zip -qr9 builds/ZawalAlKhatar-Source.zip src tools tests assets/MapSource docs "${CONFIG[@]}" "${DOCS[@]}" "${SKIP[@]}"
zip -qr9 builds/ZawalAlKhatar-Assets.zip assets docs README_AR.md "${SKIP[@]}"
zip -qr9 builds/ZawalAlKhatar-Backup.zip src tools tests assets docs builds/ZawalAlKhatar.rbxl "${CONFIG[@]}" "${DOCS[@]}" "${SKIP[@]}"
ls -la builds
