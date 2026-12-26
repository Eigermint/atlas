#!/bin/bash
# Keep the release tools and the embedded framework on the same verified distribution.
set -euo pipefail
out=${1:?Pass an empty Sparkle staging directory}
version=2.11.1
sha256=d1ab0b72bb04127d1bc3c530a65521a69399149c772d18937e4b5a18a73ade98
mkdir -p "$out"
if [[ -n "${ATLAS_SPARKLE_ARCHIVE:-}" ]]; then
    archive="$ATLAS_SPARKLE_ARCHIVE"
else
    archive="$out/Sparkle-$version.tar.xz"
    curl --proto '=https' --proto-redir '=https' --fail --location --silent --show-error --retry 3 \
        "https://github.com/sparkle-project/Sparkle/releases/download/$version/Sparkle-$version.tar.xz" -o "$archive"
fi
printf '%s  %s\n' "$sha256" "$archive" | shasum -a 256 -c -
tar -xf "$archive" -C "$out" ./Sparkle.framework ./LICENSE ./bin/sign_update ./bin/generate_keys
codesign --verify --deep --strict "$out/Sparkle.framework"
codesign --verify --strict "$out/bin/sign_update"
codesign --verify --strict "$out/bin/generate_keys"
