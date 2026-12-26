#!/bin/bash
# Opt-in macOS GUI check. Pass a verified Sparkle distribution directory.
set -euo pipefail
umask 077
[[ "$OSTYPE" == darwin* && "${ATLAS_TESTING:-0}" == 1 ]] || { echo "Requires macOS with ATLAS_TESTING=1" >&2; exit 1; }
sparkle=$(cd "$1" && pwd -P)
tmp=$(cd "$TMPDIR" && pwd -P)
[[ "$tmp/" == /private/tmp/* ]] || { echo "Choose a temporary root under /private/tmp" >&2; exit 1; }
ident="local.atlas.fixture.$(uuidgen | tr -d '-' | tr '[:upper:]' '[:lower:]')"
prefs="$HOME/Library/Preferences/$ident.plist"
cache="$HOME/Library/Caches/$ident"
[[ ! -e "$prefs" && ! -L "$prefs" && ! -e "$cache" && ! -L "$cache" ]]
work=$(mktemp -d "$tmp/atlas-sparkle.XXXXXXXX")
lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
cleanup() {
    local status=$? app="$work/Fixture.app"
    export TMPDIR="$tmp"
    rm -rf "$work" || status=1
    # The installer and relaunch via Launch Services can use the login user's cache.
    if [[ -f "$prefs" ]]; then
        defaults delete "$ident" || status=1
        rm -f "$prefs" || status=1
    fi
    rm -rf "$cache" || status=1
    for target in "$app" "$app/Contents/Frameworks/Sparkle.framework/Versions/B/Updater.app"; do
        if "$lsregister" -dump | grep -F "$target (" >/dev/null; then
            "$lsregister" -u "$target" || status=1
        fi
    done
    exit "$status"
}
trap cleanup EXIT
mkdir "$work/home"
export TMPDIR="$work"
xcrun --sdk macosx swiftc -swift-version 5 -target "$(uname -m)-apple-macos14.0" \
  -module-cache-path "$work/modules" -F "$sparkle" -framework Sparkle \
  -Xlinker -rpath -Xlinker @executable_path/../Frameworks \
  "$(dirname "$0")/sparkle-upgrade.swift" -o "$work/Fixture"

HOME="$work/home" CFFIXED_USER_HOME="$work/home" "${ATLAS_PYTHON:-python3}" -B - "$work" "$sparkle" "$ident" <<'PY'
import base64, http.server, plistlib, shutil, subprocess, sys, threading, time
from pathlib import Path
from nacl.signing import SigningKey

root, sparkle = map(Path, sys.argv[1:3])
ident = sys.argv[3]
key = SigningKey.generate()
public = base64.b64encode(bytes(key.verify_key)).decode()
image = root / 'Fixture.dmg'
feed = root / 'appcast.xml'
app = root / 'Fixture.app'
receipt = root / 'restarted'
requested = set()

class LocalRelease(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.partition('?')[0]
        source = {'/appcast.xml': feed, '/Fixture.dmg': image}.get(path)
        if source is None:
            self.send_error(404)
            return
        requested.add(path)
        self.send_response(200)
        self.send_header('Content-Type', 'application/xml' if source == feed else 'application/x-apple-diskimage')
        self.send_header('Content-Length', str(source.stat().st_size))
        self.end_headers()
        with source.open('rb') as stream:
            shutil.copyfileobj(stream, self.wfile)

def sign(path):
    # The disposable signing seed travels through a pipe, never the keychain.
    return subprocess.check_output([sparkle/'bin/sign_update', '--ed-key-file', '-', '-p', path],
                                   input=base64.b64encode(bytes(key))+b'\n', timeout=10).decode().strip()

def make_bundle(path, build, base):
    contents = path / 'Contents'
    (contents/'MacOS').mkdir(parents=True)
    shutil.copy2(root/'Fixture', contents/'MacOS/Fixture')
    shutil.copytree(sparkle/'Sparkle.framework', contents/'Frameworks/Sparkle.framework', symlinks=True)
    info = dict(CFBundleIdentifier=ident, CFBundleExecutable='Fixture', CFBundleName='Fixture',
                CFBundlePackageType='APPL', CFBundleVersion=str(build), CFBundleShortVersionString=f'1.{build}',
                FixtureRoot=str(root), LSUIElement=True, NSAppTransportSecurity={'NSAllowsLocalNetworking': True},
                SUFeedURL=base+'/appcast.xml', SUPublicEDKey=public, SUEnableAutomaticChecks=False,
                SUVerifyUpdateBeforeExtraction=True, SURequireSignedFeed=True, SURequireFeedBundleIdentifier=True)
    (contents/'Info.plist').write_bytes(plistlib.dumps(info))
    subprocess.run(['codesign','--sign','-','--timestamp=none',path], check=True)

with http.server.ThreadingHTTPServer(('127.0.0.1', 0), LocalRelease) as server:
    base = f'http://127.0.0.1:{server.server_port}'
    make_bundle(app, 1, base)
    make_bundle(root/'delivery/Fixture.app', 2, base)
    subprocess.run(['hdiutil','create','-quiet','-format','UDZO','-fs','HFS+','-volname',ident,
                    '-srcfolder',root/'delivery',image], check=True, timeout=60)
    feed.write_text(f'''<?xml version="1.0" encoding="utf-8"?>
<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" version="2.0">
<channel><title>Fixture</title><sparkle:bundleIdentifier>{ident}</sparkle:bundleIdentifier>
<item><title>Fixture 1.2</title><sparkle:version>2</sparkle:version>
<sparkle:shortVersionString>1.2</sparkle:shortVersionString>
<enclosure url="{base}/Fixture.dmg" type="application/octet-stream" length="{image.stat().st_size}"
sparkle:edSignature="{sign(image)}"/></item></channel></rss>
''')
    sign(feed)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with subprocess.Popen([app/'Contents/MacOS/Fixture'], cwd=root) as child:
        try:
            if child.wait(timeout=55) != 0:
                raise RuntimeError('Test application exited before upgrade')
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()
    limit = time.monotonic() + 25
    while not receipt.exists() and time.monotonic() < limit:
        time.sleep(0.1)
    if not receipt.exists():
        raise RuntimeError('Replacement was not relaunched')
    pid, restarted_id = receipt.read_text().split()
    if int(pid) == child.pid or restarted_id != ident or requested != {'/appcast.xml', '/Fixture.dmg'}:
        raise RuntimeError('Unexpected update path')
    info = plistlib.loads((app/'Contents/Info.plist').read_bytes())
    if info['CFBundleVersion'] != '2' or info['CFBundleIdentifier'] != ident:
        raise RuntimeError('Expected an in-place replacement of the original fixture')
    subprocess.run(['codesign','--verify','--deep','--strict',app], check=True)
    print('PASS signed loopback Sparkle appcast and DMG, in-place update and relaunch of build 2')
PY
