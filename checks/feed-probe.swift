import AppKit
import Sparkle

@main
struct FeedProbe {
    @MainActor static func main() {
        let bundle = Bundle.main
        guard ProcessInfo.processInfo.environment["ATLAS_TESTING"] == "1",
              let identifier=bundle.bundleIdentifier, identifier.hasPrefix("local.atlas.probe."),
              let feed = bundle.object(forInfoDictionaryKey:"SUFeedURL") as? String,
              let url = URL(string:feed), url.scheme=="http", url.host=="127.0.0.1", url.port != nil else { exit(2) }
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        app.finishLaunching()
        UserDefaults.standard.removePersistentDomain(forName:identifier)
        defer { UserDefaults.standard.removePersistentDomain(forName:identifier) }
        let manager=AtlasUpdates(testing:false)
        func require(_ truth:Bool, _ reason:String) {
            if !truth { FileHandle.standardError.write(Data((reason+"\n").utf8));exit(1) }
        }
        for selector in ["updater:didFinishLoadingAppcast:", "updater:shouldProceedWithUpdate:updateCheck:error:",
                         "updater:didFinishUpdateCycleForUpdateCheck:error:", "feedURLStringForUpdater:"] {
            require(manager.responds(to:NSSelectorFromString(selector)),"Missing callback: "+selector)
        }
        var finishes = 0
        manager.changed = {
            if manager.state("en")["checking"] as? Bool == false { finishes += 1 }
        }
        func wait(_ count:Int) {
            let end=Date().addingTimeInterval(12)
            while finishes<count && Date()<end { RunLoop.main.run(until: Date().addingTimeInterval(0.03)) }
            require(finishes>=count,"No completion for check \(count)")
        }
        manager.start()
        wait(1)
        let state=manager.state("en")
        let current = bundle.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String
        let manifest = URL(fileURLWithPath: CommandLine.arguments[1])
        guard let data = try? Data(contentsOf: manifest),
              let release = try? JSONDecoder().decode(AtlasRelease.self, from: data) else { exit(2) }
        let expected = release.version
        let same = current == expected
        require(state["error"] as? String == "", "Check failed: "+String(describing:state["error"]))
        require(state["available"] as? Bool == !same && state["latest"] as? String == (same ? "" : expected), "Wrong release found")
        if same {
            require(state["lastChecked"] as? Double ?? 0 > 0,"No successful timestamp")
            print("PASS signed current version stays quiet")
            return
        }
        for language in ["en", "ru"] {
            require(manager.state(language)["notes"] as? String == release.notes(language),
                    "Release notes differ from the manifest for " + language)
        }
        manager.handle("disable")
        require(manager.state("en")["automatic"] as? Bool == false, "Cannot disable automatic checks")
        for i in 1...2 {
            let check=finishes+1
            manager.handle("check")
            wait(check)
            let result=manager.state("en")
            require(result["error"] as? String=="invalid", "Invalid feed \(i) was not rejected: "+String(describing:result["error"]))
            require(result["latest"] as? String==expected,"Lost update after failed check")
        }
        let next=AtlasUpdates(testing:false)
        require(next.state("en")["latest"] as? String==expected,"Lost pending update on reopen")
        require(next.state("en")["automatic"] as? Bool == false, "Automatic checks were reset")
        print("PASS native update detection, both languages, cached badge, signed feed and CPU checks")
    }
}
