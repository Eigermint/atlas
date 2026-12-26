#!/bin/sh
set -eu
src=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
out=$1
app="$out/Атлас.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
xcrun --sdk macosx swiftc -swift-version 5 -O -module-cache-path "$out/module-cache" -target "$(uname -m)-apple-macos14.0" -framework AppKit -framework WebKit "$src/main.swift" -o "$app/Contents/MacOS/Atlas"
cp "$src/host.py" "$src/atlas-host.js" "$src/atlas-review.js" "$src/atlas-review.css" "$src/reviews.py" "$src/projects.py" "$src/variants.py" "$app/Contents/Resources/"
cp "$src/Info.plist" "$app/Contents/Info.plist"
if [ -f "$src/Atlas.icns" ]; then cp "$src/Atlas.icns" "$app/Contents/Resources/"; fi
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict "$app"

