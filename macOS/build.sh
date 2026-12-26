#!/bin/bash
set -euo pipefail
umask 022

src=$(cd "$(dirname "$0")" && pwd -P)
root=$(dirname "$src")
mkdir -p "${1:?Укажите папку сборки}"
out=$(cd "$1" && pwd -P)
case "$out/" in
    /Applications/*|"$HOME/Applications/"*) echo 'Используйте отдельную папку сборки.' >&2; exit 1 ;;
esac
app="$out/Атлас.app"
if [[ -L "$app" || ( -e "$app" && ! -f "$app/Contents/MacOS/atlas-host" ) ]]; then
    echo 'Укажите пустую папку. По этому пути уже находится другая сборка.' >&2
    exit 1
fi
python=${ATLAS_PYTHON:-python3}
stage=$(mktemp -d "$out/.atlas-build.XXXXXXXX")
cleanup() {
    if [[ -d "$stage/previous.app" && ! -e "$app" ]]; then mv "$stage/previous.app" "$app"; fi
    rm -rf "$stage"
}
trap cleanup EXIT

export MACOSX_DEPLOYMENT_TARGET=14.0
export PYINSTALLER_CONFIG_DIR="$stage/cache"
export PYTHONDONTWRITEBYTECODE=1
export GOCACHE="${GOCACHE:-$stage/go-cache}"
export CLANG_MODULE_CACHE_PATH="$stage/module-cache"
cd "$root"
"$python" -m PyInstaller --clean --log-level WARN --noconfirm \
    --distpath "$stage" --workpath "$stage/work" "$src/Atlas.spec"
bundle="$stage/Атлас.app"
bin="$bundle/Contents/MacOS"
assets="$bundle/Contents/Resources/ROOT"
mkdir -p "$assets/ui"
cp "$root"/{index.html,library.html,library.js,library.css} "$assets/"
for resource in "$root"/ui/*.{js,css,png,ttf,LICENSE}; do
    [[ -f "$resource" && ! -L "$resource" ]] || { echo "Недоступен ресурс $resource" >&2; exit 1; }
    cp "$resource" "$assets/ui/"
done
git archive --format=tar HEAD examples workspace | tar -xf - -C "$assets"
cp "$src/Info.plist" "$bundle/Contents/Info.plist"
resources="$bundle/Contents/Resources"
mkdir -p "$resources"/{en,ru}.lproj
cat > "$resources/en.lproj/InfoPlist.strings" <<'EN'
"CFBundleName" = "Atlas";
"CFBundleDisplayName" = "Atlas";
"NSLocalNetworkUsageDescription" = "Connect directly to another Mac in the selected shared project.";
EN
cat > "$resources/ru.lproj/InfoPlist.strings" <<'RU'
"CFBundleName" = "Атлас";
"CFBundleDisplayName" = "Атлас";
"NSLocalNetworkUsageDescription" = "Прямой обмен с другим Mac в выбранном общем проекте.";
RU
CGO_ENABLED=0 go build -C server -mod=readonly -trimpath -buildvcs=false -o "$bin/atlas-sync" ./cmd/atlas-sync
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$stage/rust-target}"
cargo build --locked --release --manifest-path internet/Cargo.toml
install -m 755 "$CARGO_TARGET_DIR/release/atlas-internet" "$bin/atlas-internet"
xcrun --sdk macosx swiftc -swift-version 5 -O -module-cache-path "$stage/module-cache" \
    -target "$(uname -m)-apple-macos14.0" -framework AppKit -framework WebKit -framework UserNotifications \
    "$src/main.swift" -o "$bin/Atlas"

plutil -lint "$bundle/Contents/Info.plist" "$resources"/{en,ru}.lproj/InfoPlist.strings
find "$bundle/Contents" -type f \( -name '*.dylib' -o -name '*.so' -o -name Python \
    -o -name Atlas -o -name atlas-host -o -name atlas-sync -o -name atlas-internet \) -print0 |
    xargs -0 xcrun otool -arch "$(uname -m)" -l |
    awk '
        /^\// {path=$0}
        $1=="cmd" {legacy=($2=="LC_VERSION_MIN_MACOSX")}
        $1=="minos" || (legacy && $1=="version") {
            split($2, v, "[.]"); n++
            if (v[1]>14 || (v[1]==14 && (v[2]>0 || v[3]>0))) {
                print path, "требует macOS", $2 > "/dev/stderr"; bad=1
            }
        }
        END {if (bad || n<4) exit 1; print "Совместимых заголовков Mach-O:", n}
    '
for executable in "$bin/atlas-host" "$bin/atlas-sync" "$bin/atlas-internet"; do
    xcrun lipo "$executable" -verify_arch "$(uname -m)"
    codesign --force --sign - --timestamp=none "$executable"
done
codesign --force --sign - --timestamp=none "$bundle"
codesign --verify --deep --strict "$bundle"
if [[ -d "$app" ]]; then mv "$app" "$stage/previous.app"; fi
mv "$bundle" "$app"
printf '%s\n' "$app"
