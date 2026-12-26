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
    guard view.allowsBackForwardNavigationGestures else { failProbe("Library history gestures disabled") }
    for (mode, menu) in [("ru","Файл"), ("en","File"), ("ru","Файл")] {
        var changed = false
        view.callAsyncJavaScript("window.atlasLanguage.set(mode); return document.documentElement.lang;",
                                 arguments: ["mode": mode], in: nil, in: .page) { result in
            if case .success(let value) = result { changed = value as? String == mode }
        }
        waitFor("Language or native menu did not change") {
            changed && NSApp.mainMenu?.items.contains(where: { $0.submenu?.title == menu }) == true
        }
    }
    let resume = """
    let practice;
    while (!(practice = document.querySelector('#atlasSetup[open] #intro-note')))
        await new Promise(done=>setTimeout(done,30));
    if (practice.value !== 'Resume here') throw Error('Lesson not restored');
    return true;
    """
    var resumed = false
    view.callAsyncJavaScript(resume, arguments: [:], in: nil, in: .page) { result in
        switch result {
        case .success(let value): resumed = value as? Bool == true
        case .failure(let error): failProbe(String(describing:error))
        }
    }
    waitFor("Native WebKit failed to resume the lesson") { resumed }
    print("PASS native WebKit resumed a saved lesson at the pin editor")
    let sample = server.appendingPathComponent("examples/live.html")
    start(server, sample)
    waitFor("Sample canvas did not open") { view.url == sample && !view.isLoading }
    guard !view.allowsBackForwardNavigationGestures else { failProbe("Browser history consumes horizontal pan") }
    // WebKit throttles rendering in hidden windows. Verify native input handling here.
    // checks/gestures.cjs covers the rendered transforms and frame timings in both engines.
    let verify = """
    const stage = document.querySelector('#stage'), world = document.querySelector('#world');
    const matrix = () => new DOMMatrix([camera.k,0,0,camera.k,camera.x,camera.y]);
    while (!world.querySelector('.card .shield') || document.documentElement.classList.contains('atlas-loading'))
        await new Promise(done=>setTimeout(done,30));
    const state = await new Promise(resolve=>{
      window.addEventListener('atlas-update', e=>resolve(e.detail), {once:true});
      window.webkit.messageHandlers.atlasUpdates.postMessage('state');
    });
    if(!state.version || !state.notes || state.available || state.automatic) throw Error('Invalid offline update state');
    window.dispatchEvent(new Event('atlas-update-open'));
    const changes=document.querySelector('#atlasUpdateDialog[open]');
    if(!changes?.textContent.includes(state.version)) throw Error('Release notes unavailable');
    changes.close();
    const tabs = ['chat', 'jobs', 'canvas'];
    for (const key of tabs) {
        document.querySelector('#mode-' + key).click();
        if (document.body.dataset.mode !== key) throw Error('Could not switch to ' + key);
    }
    const place = stage.getBoundingClientRect();
    const before = matrix(), pos = {clientX: place.left+220, clientY: place.top+170, bubbles:true, cancelable:true};
    const move = new WheelEvent('wheel', {...pos,deltaX:47,deltaY:-26});
    world.querySelector('.card .shield').dispatchEvent(move);
    const after = matrix();
    if(!move.defaultPrevented || Math.abs(after.e-before.e+47)>.02 || Math.abs(after.f-before.f-26)>.02 || after.a!==before.a) throw Error('Pan changed scale or direction');
    for (const [type,scale] of [['gesturestart',1],['gesturechange',1.25],['gestureend',1.25]]) {
      const e = new Event(type,pos);
      Object.assign(e,{scale,clientX:pos.clientX,clientY:pos.clientY});
      stage.dispatchEvent(e);
    }
    const zoomed=matrix();
    if(Math.abs(zoomed.a/after.a-1.25)>.001 || Math.abs((220-after.e)/after.a-(220-zoomed.e)/zoomed.a)>.05 ||
       Math.abs((170-after.f)/after.d-(170-zoomed.f)/zoomed.d)>.05) throw Error('Pinch moved the anchor');
    return true;
    """
    var verified = false
    view.callAsyncJavaScript(verify, arguments: [:], in: nil, in: .page) { result in
        switch result {
        case .success(let value): verified = value as? Bool == true
        case .failure(let error): failProbe(String(describing:error))
        }
    }
    waitFor("Native WebKit gesture check timed out") { verified }
    print("PASS native menu languages, offline release notes, canvas history guard, WebKit pan and anchored pinch")
    controller.window?.close()
}
