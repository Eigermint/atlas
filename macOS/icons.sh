#!/bin/bash
set -euo pipefail
umask 022

src=$(cd "$(dirname "$0")" && pwd -P)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$src"
for tone in light dark; do
    art=icon.svg
    if [[ $tone == dark ]]; then art=icon-dark.svg; fi
    rsvg-convert -w 1024 "$art" -o "../ui/atlas-$tone.png"
done
setdir="$tmp/Atlas.iconset"
mkdir "$setdir"
for side in 16 32 128 256 512; do
    rsvg-convert -w "$side" icon.svg -o "$setdir/icon_${side}x${side}.png"
    rsvg-convert -w "$((2*side))" icon.svg -o "$setdir/icon_${side}x${side}@2x.png"
done
iconutil -c icns "$setdir" -o "$tmp/Atlas.icns"
cp "$tmp/Atlas.icns" Atlas.icns
