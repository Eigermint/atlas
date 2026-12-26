import AppKit
import WebKit

private func failProbe(_ message: String) -> Never {
    FileHandle.standardError.write(Data(("FAIL: " + message + "\n").utf8))
    exit(1)
}

private func waitFor(_ description: @autoclosure () -> String, _ ready: () -> Bool) {
    let deadline = ProcessInfo.processInfo.systemUptime + 10
    while !ready() {
        if ProcessInfo.processInfo.systemUptime >= deadline { failProbe(description()) }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.025))
    }
}

private func pixels(_ image: NSImage?) -> Data? {
    guard let source = image?.cgImage(forProposedRect: nil, context: nil, hints: nil),
          let space = CGColorSpace(name: CGColorSpace.sRGB),
          let bitmap = CGContext(data: nil, width: 64, height: 64, bitsPerComponent: 8, bytesPerRow: 256,
                                 space: space,
                                 bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    bitmap.draw(source, in: CGRect(x: 0, y: 0, width: 64, height: 64))
    guard let data = bitmap.data else { return nil }
    return Data(bytes: data, count: bitmap.bytesPerRow * bitmap.height)
}

private func distance(_ left: Data, _ right: Data) -> Double {
    let total = zip(left, right).reduce(0) { $0 + abs(Int($1.0) - Int($1.1)) }
    return Double(total) / Double(left.count)
}

private func iconData(_ name: String) -> Data {
    guard let url = Bundle.main.resourceURL?.appendingPathComponent("ROOT/ui/atlas-\(name).png"),
          let data = pixels(NSImage(contentsOf: url)) else { failProbe("Unreadable \(name) icon") }
    return data
}

@MainActor
func verifyIcons(_ controller: NSWindowController, start: (URL, URL?) -> Void) {
    guard ProcessInfo.processInfo.environment["ATLAS_TESTING"] == "1",
          let address = CommandLine.arguments.last, let server = URL(string: address),
          server.scheme == "http", server.host == "127.0.0.1", server.port != nil,
          let page = URL(string: "/index.html?library", relativeTo: server)?.absoluteURL else {
        failProbe("An isolated loopback server is required")
    }

    guard let view = controller.window?.contentView?.subviews.compactMap({ $0 as? WKWebView }).first,
          !view.configuration.websiteDataStore.isPersistent else { failProbe("Expected private WebKit storage") }
    let lightIcon = iconData("light")
    let darkIcon = iconData("dark")
    let separation = distance(lightIcon, darkIcon)
    guard separation > 0 else { failProbe("Duplicate icon pixels") }

    start(server, page)
    waitFor("Library did not open") { view.url == page && !view.isLoading }

    func chooseTheme(_ mode: String, dark: Bool) {
        let change = """
        const select = document.querySelector('.libappearance select[data-atlas-appearance]');
        if (!select || !select.onchange) throw Error('Missing theme control');
        select.value = mode;
        select.dispatchEvent(new Event('change', {bubbles: true}));
        return select.value;
        """
        var changed = false
        view.callAsyncJavaScript(change, arguments: ["mode": mode], in: nil, in: .page) { result in
            switch result {
            case .success(let value): changed = value as? String == mode
            case .failure(let error): failProbe(error.localizedDescription)
            }
        }
        let appearance: NSAppearance.Name? = mode == "system" ? nil : (dark ? .darkAqua : .aqua)
        let expected = dark ? darkIcon : lightIcon
        waitFor("WebKit failed to select \(mode)") { changed }
        waitFor("Wrong native appearance \(String(describing: controller.window?.appearance)) after \(mode)") {
            controller.window?.appearance?.name == appearance
        }
        // AppKit converts the PNG to a Retina snapshot in the display's color space.
        var error = Double.infinity
        waitFor("Wrong native icon after \(mode): pixel error \(error), theme separation \(separation)") {
            guard let actual = pixels(NSApp.applicationIconImage) else { return false }
            error = distance(actual, expected)
            return error < min(5, separation / 4)
        }
        print("PASS \(mode) → \(dark ? "dark" : "light"), mean pixel error \(error)")
    }

    for dark in [true, false] {
        NSApp.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        chooseTheme(dark ? "dark" : "light", dark: dark)
        chooseTheme(dark ? "light" : "dark", dark: !dark)
        chooseTheme("system", dark: dark)
    }
    controller.window?.close()
}
