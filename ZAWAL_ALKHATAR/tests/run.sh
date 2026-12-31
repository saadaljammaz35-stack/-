#!/usr/bin/env bash
# يشغّل كل الفحوص الممكنة بدون Roblox Studio، أربعة بالتوازي كحد أقصى.
#   tests/run.sh          كل شي (حوالي دقيقتين)
#   tests/run.sh quick    بدون لعب القصة كاملة
# النتائج: tmp/tests/<الاسم>.txt ، والخلاصة تنطبع في النهاية.
set -u
cd "$(dirname "$0")/.."
OUT="$PWD/tmp/tests"
rm -rf "$OUT" && mkdir -p "$OUT/ui"
for tool in rojo lune selene stylua luau-lsp; do
	command -v "$tool" >/dev/null || { echo "الأداة ناقصة: $tool (الإصدارات في rokit.toml)"; exit 2; }
done
TYPES="${LUAU_TYPES:-tmp/globalTypes.d.luau}"
[ -s "$TYPES" ] || curl -fsSL -o "$TYPES" \
	https://raw.githubusercontent.com/JohnnyMorganz/luau-lsp/main/scripts/globalTypes.d.luau || exit 2

lune run tools/bake >"$OUT/bake.txt" 2>&1 || { cat "$OUT/bake.txt"; exit 1; }
rojo build -o builds/ZawalAlKhatar.rbxl >"$OUT/build.txt" 2>&1 || { cat "$OUT/build.txt"; exit 1; }
rojo sourcemap default.project.json -o "$OUT/sourcemap.json" --include-non-scripts >/dev/null 2>&1

# فحص الأنواع. نتجاهل إنذارًا كاذبًا واحدًا معروفًا في المحلل: استدعاء قيمة من نوع ~(false?).
types() {
	luau-lsp analyze --definitions="$1" --sourcemap="$2/sourcemap.json" --base-luaurc=.luaurc \
		--ignore="tools/**" --ignore="tests/**" src 2>&1 | grep -v '^\[' |
		perl -0pe 's|[^\n]*Cannot call a value of type ~\(false\?\) in union:\n[^\n]*\n||g' >"$2/types.raw"
	cat "$2/types.raw"
	[ ! -s "$2/types.raw" ]
}
export -f types

JOBS=(
	"types|types $TYPES $OUT"
	"lint|selene src"
	"format|stylua --check src tools tests"
	"smoke|lune run tests/smoke"
	"unit|lune run tests/unit"
	"looks|lune run tests/looks"
	"map|lune run tests/map"
	"save|lune run tests/save"
	"world|lune run tests/world"
)
for part in phone cars missions service touch doors endurance; do
	JOBS+=("play-$part|lune run tests/freeroam $part")
done
for screen in "desktop 1280 720" "desktop 1920 1080" "touch 844 390" "touch 1180 820" "gamepad 1280 720"; do
	JOBS+=("ui-${screen// /-}|lune run tests/ui $OUT/ui $screen")
done
if [ "${1:-}" != quick ]; then
	for ending in "good 1-8" "bad 1-8" "11 1-8" "good 1-4 --rejoin" "good 5-8 --rejoin"; do
		name="${ending// /-}"
		JOBS=("story-${name//--/-}|lune run tests/story $ending" "${JOBS[@]}")
	done
fi

one() {
	name="${1%%|*}"
	began=$SECONDS
	if timeout 300 bash -c "${1#*|}" >"$2/$name.txt" 2>&1; then state=pass; else state=FAIL; fi
	printf '%-28s %-5s %4ss\n' "$name" "$state" "$((SECONDS - began))" | tee "$2/$name.state"
}
export -f one
printf '%s\0' "${JOBS[@]}" | xargs -0 -P 4 -I{} bash -c 'one "$1" "$2"' _ {} "$OUT"

if command -v node >/dev/null && node -e 'require("playwright")' 2>/dev/null; then
	node tests/ui/render.cjs "$OUT/ui" >"$OUT/ui-layout.txt" 2>&1
	if grep -q '^ui layout: 0 problems' "$OUT/ui-layout.txt"; then state=pass; else state=FAIL; fi
else
	state=skip # يحتاج Node و Playwright
fi
printf '%-28s %-5s\n' ui-layout "$state" | tee "$OUT/ui-layout.state"

failed=$(cat "$OUT"/*.state | grep -c FAIL)
echo "الفحوص: $(cat "$OUT"/*.state | wc -l) ، فشل: $failed"
exit $((failed > 0))
