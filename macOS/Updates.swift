import AppKit
import Sparkle

struct AtlasRelease: Codable, Equatable {
    let version: String
    let build: Int
    let en: [String]
    let ru: [String]

    #if arch(arm64)
    static let arch = "arm64"
    #else
    static let arch = "x86_64"
    #endif
    static let releases = "https://github.com/washka20/atlas/releases"

    var page: URL { URL(string: Self.releases + "/tag/v" + version)! }
    var download: String { Self.releases + "/download/v\(version)/Atlas-\(version)-macOS-\(Self.arch).dmg" }
    func notes(_ language: String) -> String {
        (language == "ru" ? ru : en).map { "• " + $0 }.joined(separator: "\n\n")
    }
    func newer(than current: AtlasRelease) -> Bool {
        build > current.build && version.range(of: #"^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$"#,
                                                options: .regularExpression) != nil &&
        version.compare(current.version, options: .numeric) != .orderedAscending
    }
    static func published(_ item: SUAppcastItem) -> AtlasRelease? {
        guard item.signingValidationStatus == .succeeded, item.minimumOperatingSystemVersionIsOK,
              item.maximumOperatingSystemVersionIsOK, item.minimumUpdateVersionIsOK,
              item.arm64HardwareRequirementIsOK, item.isMacOsUpdate, !item.isDeltaUpdate,
              !item.isInformationOnlyUpdate, item.installationType == "application",
              let number = Int(item.versionString), number > 0 else { return nil }
        func lines(_ text: String?) -> [String] {
            String((text ?? "").prefix(12000)).components(separatedBy: "\n")
                .map { $0.trimmingCharacters(in: CharacterSet.whitespaces.union(CharacterSet(charactersIn: "•"))) }
                .filter { !$0.isEmpty }
        }
        let notes = lines(item.itemDescription)
        let ru = lines(item.propertiesDictionary["atlas:notesRU"] as? String)
        let result = AtlasRelease(version: item.displayVersionString, build: number, en: notes, ru: ru.isEmpty ? notes : ru)
        guard item.fileURL?.absoluteString == result.download else { return nil }
        return result
    }
}

final class AtlasUpdates: NSObject, SPUUpdaterDelegate {
    private static let candidateKey = "AtlasSignedRelease"
    private static let interval: TimeInterval = 12 * 60 * 60
    private let defaults: UserDefaults?
    private let current: AtlasRelease
    private var candidate: AtlasRelease?
    private var timer: Timer?
    private var controller: SPUStandardUpdaterController?
    private var checking = false
    private var installing: Int?
    private var failure = ""
    var changed: (() -> Void)?

    init(testing: Bool) {
        let bundle = Bundle.main
        let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        let build = Int(bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0
        let notes = bundle.url(forResource: "ReleaseNotes", withExtension: "json")
            .flatMap { try? Data(contentsOf: $0) }
            .flatMap { try? JSONDecoder().decode(AtlasRelease.self, from: $0) }
        current = notes?.version == version && notes?.build == build ? notes! :
            AtlasRelease(version: version, build: build, en: [], ru: [])
        defaults = testing ? nil : .standard
        super.init()
        if let defaults {
            if let previous = defaults.string(forKey: "AtlasInstalledVersion"), previous != version {
                defaults.set(previous, forKey: "AtlasPreviousVersion")
            }
            defaults.set(version, forKey: "AtlasInstalledVersion")
            if let data = defaults.data(forKey: Self.candidateKey),
               let cached = try? JSONDecoder().decode(AtlasRelease.self, from: data), cached.newer(than: current) {
                candidate = cached
            } else {
                defaults.removeObject(forKey: Self.candidateKey)
            }
        }
    }

    private var automatic: Bool { !(defaults?.bool(forKey: "AtlasDisableUpdateChecks") ?? true) }
    private var lastChecked: Double { defaults?.double(forKey: "AtlasLastUpdateCheck") ?? 0 }
    func state(_ language: String) -> [String: Any] {
        ["version":current.version,"build":current.build,"automatic":automatic,
         "checking":checking,"installing":installing != nil,"available":candidate != nil,
         "latest":candidate?.version ?? "","notes":(candidate ?? current).notes(language),
         "lastChecked":lastChecked,"error":failure,
         "previousVersion":defaults?.string(forKey:"AtlasPreviousVersion") ?? ""]
    }

    func start() {
        guard defaults != nil, controller == nil else { return }
        let driver = SPUStandardUpdaterController(startingUpdater:false,updaterDelegate:self,userDriverDelegate:nil)
        do {
            try driver.updater.start()
            controller = driver
            schedule()
        } catch {
            failure = "unavailable"
            changed?()
        }
    }

    private func schedule() {
        timer?.invalidate()
        guard automatic, controller != nil else { return }
        let next = Date(timeIntervalSince1970: lastChecked / 1000).addingTimeInterval(Self.interval)
        let timer = Timer(fire: max(Date(),next),interval: Self.interval,repeats:true) { [weak self] _ in
            self?.begin(install:false)
        }
        timer.tolerance = 120
        self.timer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    func handle(_ action: String) {
        switch action {
        case "state": break
        case "check": begin(install:false); return
        case "install":
            guard candidate != nil else { return }
            begin(install:true); return
        case "release":
            if defaults != nil { NSWorkspace.shared.open((candidate ?? current).page) }
            return
        case "enable","disable":
            defaults?.set(action == "disable",forKey:"AtlasDisableUpdateChecks")
            schedule()
        case "seen": defaults?.removeObject(forKey:"AtlasPreviousVersion")
        default: return
        }
        changed?()
    }

    private func begin(install: Bool) {
        guard let updater = controller?.updater else { failure="unavailable"; changed?();return }
        guard !checking, installing == nil, !updater.sessionInProgress, updater.canCheckForUpdates else {
            changed?();return
        }
        failure = ""
        if install { installing = candidate?.build } else { checking = true }
        changed?()
        if install { updater.checkForUpdates() } else { updater.checkForUpdateInformation() }
    }

    func feedURLString(for updater: SPUUpdater) -> String? {
        Bundle.main.object(forInfoDictionaryKey:"SUFeedURL") as? String
    }

    func updater(_ updater: SPUUpdater, didFinishLoading appcast: SUAppcast) {
        guard appcast.signingValidationStatus == .succeeded, !appcast.items.isEmpty else {
            failure = "invalid"; return
        }
        let releases = appcast.items.compactMap(AtlasRelease.published)
        guard let next = releases.max(by: { $0.build < $1.build }) else { failure = "invalid"; return }
        defaults?.set(Date().timeIntervalSince1970 * 1000,forKey:"AtlasLastUpdateCheck")
        if next.newer(than: current), next.build >= (candidate?.build ?? 0) {
            candidate=next
            defaults?.set(try? JSONEncoder().encode(next),forKey:Self.candidateKey)
        }
    }

    func updater(_ updater: SPUUpdater, shouldProceedWithUpdate item: SUAppcastItem, updateCheck: SPUUpdateCheck) throws {
        guard let next = AtlasRelease.published(item), next.newer(than: current),
              next.build >= (candidate?.build ?? 0),
              updateCheck == .updateInformation || next.build == installing else {
            failure = "invalid"
            throw NSError(domain:"local.artifactcanvas.Atlas",code:1,
                          userInfo:[NSLocalizedDescriptionKey:"Recheck the signed Atlas release before installing."])
        }
    }

    func updater(_ updater: SPUUpdater, didFinishUpdateCycleFor updateCheck: SPUUpdateCheck, error: Error?) {
        if let error = error as NSError?, failure.isEmpty {
            if error.domain == SUSparkleErrorDomain {
                switch error.code {
                case 1001,4007,4008: break
                case 1003,1005,4012: failure="readOnly"
                case 1000,3001,3002,4006,4009: failure="invalid"
                case 1002,2001: failure="offline"
                default: failure="unavailable"
                }
            } else { failure = error.domain == NSURLErrorDomain ? "offline" : "unavailable" }
        }
        checking=false;installing=nil
        changed?()
    }
}
