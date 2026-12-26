# Atlas for macOS

Atlas runs on macOS 14 or later. Each build targets one CPU architecture. Use an arm64 build for Apple silicon or an x86_64 build for Intel. The app includes its local library service, Python runtime, and native relay helper. You do not need Python, Go, or Docker on the computer running the app.

## Install from a disk image

1. Obtain `Atlas.dmg` from a trusted source. Check the release digest if one is available. You can also run `hdiutil verify Atlas.dmg` to check the disk image for damage.
2. Open the image in Finder and drag `Атлас.app` to Applications. Finder may display the app as Atlas in English. Eject the image and open the copy in Applications.
3. Choose a language and appearance in the app. The initial language follows macOS, with English as the fallback. Application menus, toolbar labels and tooltips update without reopening your board. Parts of the system file chooser and privacy dialogs follow macOS language settings.
4. Work locally or join a project with an invitation. The [Linux service](linux.md) is optional for local work. [Model connections](providers.md) are configured separately on each Mac.

**Signing.** The build scripts use ad hoc signatures. They check bundle integrity, but they do not establish developer identity. These builds do not have a Developer ID signature or [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution). [Gatekeeper](https://support.apple.com/en-us/102445) may block a downloaded copy. Use a trusted local build when a notarized release is unavailable. Leave system security controls enabled.

## Local notifications

Choose **Window → Enable Notifications…** to opt in on this Mac. Only this menu action can request [notification permission](https://developer.apple.com/documentation/usernotifications/asking-permission-to-use-notifications). If permission was denied, allow Atlas in System Settings → Notifications and enable it again from the Window menu.

An eligible update can show a generic alert while Atlas is running. It excludes message contents, names, and invitation tokens. Clicking it opens the project in a separate window. Access still depends on project membership. Quit Atlas to stop receiving new events or select **Window → Disable Notifications** to keep using the app without alerts. No permission prompts or notifications run in the test profile.

## Update and rollback

Quit Atlas before making a backup. Keep a copy of the previous app and the entire `~/Library/Application Support/AtlasCanvas/` directory, including any SQLite companion files. Preserve any older workspace separately. Keep the backup private. An application folder backup does not include credentials stored in Keychain.

Replace only the application bundle. The local library remains in Application Support. To roll back, quit Atlas, preserve the current library separately, and restore the previous application together with its matching library snapshot. Restoring an older snapshot without preserving recent changes may discard unsynchronized edits.

## Build from a trusted checkout

Use a Mac with Xcode Command Line Tools, Git, Go as specified in `server/go.mod`, and Python 3.11 or later. Python 3.13 is a suitable choice if its embedded runtime and native wheels support macOS 14. A package manager can supply a newer runtime that requires the build machine’s OS version, even if the Swift executable targets macOS 14.

From the repository root, create a private build environment and a fresh output directory.

```sh
work=$(mktemp -d)
python3.13 -m venv "$work/venv"
"$work/venv/bin/python" -m pip install -r requirements-build.txt
export ATLAS_PYTHON="$work/venv/bin/python"
out="$work/release"
macOS/build.sh "$out"
macOS/dmg.sh "$out"
```

The first script compiles the Swift shell and Go helper, collects the local service and dependencies with [PyInstaller](https://pyinstaller.org/en/stable/usage.html), and verifies the signatures and minimum OS versions of the Mach-O files. The second packages the app with an Applications shortcut and verifies the image. Neither script installs the app.

For a reproducible architecture choice, run the build under the intended CPU architecture with matching Python, Swift, and Go tools. Use an isolated output directory. A repeat build replaces the previous generated bundle and image there.

### Bundle layout

| Location under `Атлас.app/Contents/` | Purpose |
|---|---|
| `MacOS/Atlas` | Native AppKit window and WebKit navigation |
| `MacOS/atlas-host` | Local service launched over a private process pipe |
| `MacOS/atlas-sync` | Native relay executable passed as `ATLAS_RELAY_BINARY` |
| `Frameworks/` | Embedded Python runtime, native modules, and PyInstaller links |
| `Resources/ROOT/` | Packaged viewer, library, UI assets, and demonstration files |

The build takes the demo workspace and examples from the Git revision at `HEAD`. It excludes the user's working library, local database, exports, artifacts, and generated catalog. Package links must be preserved during copying. Distribute the verified disk image instead of uploading a bare app directory.

## Smoke test with an isolated library

Launch the built executable directly with a fresh temporary state directory. This uses a random loopback port, in-memory website data, and the testing profile. Keep test credentials and invitations separate from real accounts.

```sh
state=$(mktemp -d)
ATLAS_TESTING=1 ATLAS_STATE_DIR="$state" "$out/Атлас.app/Contents/MacOS/Atlas"
```

Open the library, import a test HTML file with Command-O, and return with Command-1. Confirm that two-finger gestures pan the canvas while browser history gestures remain available in the library. Change the language twice and verify menu shortcuts, labels, and tooltips. Quit Atlas and restart with the same test state to verify persistence. Then check the distribution files.

```sh
codesign --verify --deep --strict "$out/Атлас.app"
codesign --verify "$out/Atlas.dmg"
hdiutil verify "$out/Atlas.dmg"
```

The custom URLs `atlas://invite#…` and `atlas://frame#…` route to the local viewer. Their payload stays in the URL fragment. Treat invitation links as confidential. Do not paste them into logs, bug reports, or screenshots. When testing several installed versions, the OS may send a custom URL to another registered copy.
