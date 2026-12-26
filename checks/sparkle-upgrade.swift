import AppKit
import Sparkle

private func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data("FAIL: \(message)\n".utf8))
    exit(1)
}

private let app = Bundle.main
private let location = app.bundleURL.resolvingSymlinksInPath()
private let directory = location.deletingLastPathComponent()
private let identity = app.bundleIdentifier ?? ""
private let build = app.object(forInfoDictionaryKey: "CFBundleVersion") as? String

// Launch Services may reopen build 2 without inheriting build 1's environment.
guard identity.hasPrefix("local.atlas.fixture."),
      directory.lastPathComponent.hasPrefix("atlas-sparkle."),
      location.lastPathComponent == "Fixture.app",
      let target = app.object(forInfoDictionaryKey: "FixtureRoot") as? String,
      target.hasPrefix("/private/tmp/"),
      URL(fileURLWithPath: target).resolvingSymlinksInPath().path == directory.path
else { fail("Unexpected installation target") }

if build == "2" {
    let receipt = directory.appendingPathComponent("restarted")
    try "\(getpid()) \(identity)".write(to: receipt, atomically: true, encoding: .utf8)
    exit(0)
}

guard build == "1", ProcessInfo.processInfo.environment["ATLAS_TESTING"] == "1",
      let feed = URL(string: app.object(forInfoDictionaryKey: "SUFeedURL") as? String ?? ""),
      feed.scheme == "http", feed.host == "127.0.0.1", feed.port != nil,
      feed.path == "/appcast.xml"
else { fail("Expected an isolated build and local feed") }

@MainActor
private final class FixtureDriver: NSObject, SPUUserDriver {
    private let expectedDMG: URL
    init(feed: URL) {
        expectedDMG = feed.deletingLastPathComponent().appendingPathComponent("Fixture.dmg")
    }

    func show(_ request: SPUUpdatePermissionRequest) async -> SUUpdatePermissionResponse {
        fail("Automatic update checks must be disabled")
    }
    func showUserInitiatedUpdateCheck(cancellation: @escaping () -> Void) {}
    func showUpdateFound(with item: SUAppcastItem, state: SPUUserUpdateState) async -> SPUUserUpdateChoice {
        guard item.versionString == "2", item.signingValidationStatus == .succeeded,
              item.fileURL == expectedDMG
        else { fail("Unexpected or unsigned update") }
        return .install
    }
    func showUpdateReleaseNotes(with downloadData: SPUDownloadData) {}
    func showUpdateReleaseNotesFailedToDownloadWithError(_ error: Error) { fail(error.localizedDescription) }
    func showUpdateNotFoundWithError(_ error: Error) async { fail(error.localizedDescription) }
    func showUpdaterError(_ error: Error) async { fail(String(describing: error)) }
    func showDownloadInitiated(cancellation: @escaping () -> Void) {}
    func showDownloadDidReceiveExpectedContentLength(_ length: UInt64) {}
    func showDownloadDidReceiveData(ofLength length: UInt64) {}
    func showDownloadDidStartExtractingUpdate() {}
    func showExtractionReceivedProgress(_ progress: Double) {}
    func showReadyToInstallAndRelaunch() async -> SPUUserUpdateChoice { .install }
    func showInstallingUpdate(withApplicationTerminated terminated: Bool, retryTerminatingApplication: @escaping () -> Void) {}
    func showUpdateInstalledAndRelaunched(_ relaunched: Bool) async {}
    func dismissUpdateInstallation() {}
}

try MainActor.assumeIsolated {
    let application = NSApplication.shared
    application.setActivationPolicy(.accessory)
    application.finishLaunching()
    let driver = FixtureDriver(feed: feed)
    let updater = SPUUpdater(hostBundle: app, applicationBundle: app, userDriver: driver, delegate: nil)
    try updater.start()
    updater.checkForUpdates()
    withExtendedLifetime(updater) { application.run() }
}
