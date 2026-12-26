import AppKit
import WebKit
import UniformTypeIdentifiers

private let appName = "Атлас"

final class AtlasApp: NSObject, NSApplicationDelegate {
    private var service: Process?
    private var lifetime: Pipe?
    private var stopping = false
    private var origin: URL?
    private var windows: [AtlasWindow] = []

    static func launch() {
        let app = NSApplication.shared
        let delegate = AtlasApp()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        newWindow()
        startService()
    }

    @objc func newWindow() { openWindow(nil) }

    func openWindow(_ url: URL?) {
        let controller = AtlasWindow(owner: self)
        windows.append(controller)
        controller.showWindow(nil)
        if let origin { controller.start(origin: origin, page: url) }
    }

    func closed(_ controller: AtlasWindow) {
        windows.removeAll { $0 === controller }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { newWindow() }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationWillTerminate(_ notification: Notification) {
        stopping = true
        try? lifetime?.fileHandleForWriting.close()
        if let service, service.isRunning { service.terminate() }
    }

    private func startService() {
        guard let helper = Bundle.main.url(forResource: "host", withExtension: "py") else {
            showFailure("В пакете приложения отсутствует локальный модуль библиотеки."); return
        }
        let root = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("ArtifactCanvas")
        let state = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("AtlasCanvas")
        let child = Process(), input = Pipe(), output = Pipe()
        child.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        child.arguments = ["-B", helper.path, "--root", root.path, "--state", state.path]
        child.standardInput = input
        child.standardOutput = output
        child.terminationHandler = { [weak self] task in
            DispatchQueue.main.async {
                guard let self, self.service === task, !self.stopping else { return }
                self.service = nil; self.origin = nil
                self.showFailure("Локальная библиотека остановилась. Проверьте папку ~/ArtifactCanvas и наличие системного Python 3.")
            }
        }
        service = child; lifetime = input
        do { try child.run() } catch {
            service = nil; showFailure(error.localizedDescription); return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let bytes = output.fileHandleForReading.availableData
            guard let text = String(data: bytes, encoding: .utf8),
                  let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
                  url.scheme == "http", url.host == "127.0.0.1", url.port != nil else { return }
            DispatchQueue.main.async {
                guard self.service === child, !self.stopping else { return }
                self.origin = url
                for window in self.windows { window.start(origin: url, page: nil) }
            }
        }
    }

    private func showFailure(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "Не удалось открыть библиотеку"
        alert.informativeText = message
        alert.addButton(withTitle: "Повторить"); alert.addButton(withTitle: "Выйти")
        if alert.runModal() == .alertFirstButtonReturn { startService() }
        else { NSApp.terminate(nil) }
    }

    private func buildMenu() {
        let bar = NSMenu()
        func submenu(_ title: String) -> NSMenu {
            let item = NSMenuItem(), menu = NSMenu(title: title)
            item.submenu = menu; bar.addItem(item); return menu
        }
        let app = submenu(appName)
        app.addItem(withTitle: "Скрыть Атлас", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Выйти из Атласа", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = submenu("Файл")
        file.addItem(withTitle: "Новое окно", action: #selector(newWindow), keyEquivalent: "n").target = self
        file.addItem(withTitle: "Импортировать HTML…", action: #selector(AtlasWindow.importHTML), keyEquivalent: "o")
        file.addItem(withTitle: "Закрыть окно", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = submenu("Правка")
        for (title,action,key) in [("Отменить","undo:","z"),("Вырезать","cut:","x"),("Скопировать","copy:","c"),("Вставить","paste:","v"),("Выделить всё","selectAll:","a")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        let view = submenu("Вид")
        view.addItem(withTitle: "Библиотека", action: #selector(AtlasWindow.home), keyEquivalent: "1")
        view.addItem(withTitle: "Открыть в браузере", action: #selector(AtlasWindow.inBrowser), keyEquivalent: "b").keyEquivalentModifierMask = [.command,.shift]
        view.addItem(withTitle: "Скопировать ссылку", action: #selector(AtlasWindow.copyLink), keyEquivalent: "l").keyEquivalentModifierMask = [.command,.shift]
        let window = submenu("Окно"); NSApp.windowsMenu = window
        window.addItem(withTitle: "Свернуть",action:#selector(NSWindow.performMiniaturize(_:)),keyEquivalent:"m")
        NSApp.mainMenu = bar
    }
}

final class AtlasWindow: NSWindowController, NSWindowDelegate, NSToolbarDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
    private weak var atlas: AtlasApp?
    private let web = WKWebView(frame: .zero)
    private var origin: URL?
    private let loading = NSTextField(labelWithString: "Открываем библиотеку…")
    private var observations: [NSKeyValueObservation] = []
    private var toolbarItems: [String:NSToolbarItem] = [:]

    init(owner: AtlasApp) {
        self.atlas = owner
        let win = NSWindow(contentRect: NSRect(x:0,y:0,width:1180,height:790), styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        super.init(window: win)
        win.delegate = self; win.isReleasedWhenClosed = false
        win.minSize = NSSize(width:560,height:380)
        win.title = appName; win.toolbarStyle = .unified
        win.center(); win.setFrameAutosaveName("Atlas.Library.Window")
        let container = NSView()
        win.contentView = container
        for child in [web as NSView,loading] { child.translatesAutoresizingMaskIntoConstraints = false; container.addSubview(child) }
        loading.textColor = .secondaryLabelColor
        NSLayoutConstraint.activate([web.topAnchor.constraint(equalTo:container.topAnchor),web.bottomAnchor.constraint(equalTo:container.bottomAnchor),web.leadingAnchor.constraint(equalTo:container.leadingAnchor),web.trailingAnchor.constraint(equalTo:container.trailingAnchor),loading.centerXAnchor.constraint(equalTo:container.centerXAnchor),loading.centerYAnchor.constraint(equalTo:container.centerYAnchor)])
        web.configuration.userContentController.add(self, name:"atlasAppearance")
        web.navigationDelegate = self; web.uiDelegate = self; web.allowsBackForwardNavigationGestures = true
        let toolbar = NSToolbar(identifier:"AtlasNavigation")
        toolbar.delegate = self; toolbar.displayMode = .iconOnly; win.toolbar = toolbar
        observations = [web.observe(\.canGoBack,options:[.new]){[weak self] _,_ in self?.updateTools()},web.observe(\.canGoForward,options:[.new]){[weak self] _,_ in self?.updateTools()},web.observe(\.title,options:[.new]){[weak self] view,_ in self?.window?.title = view.title ?? appName}]
    }
    required init?(coder: NSCoder) { fatalError() }
    func start(origin: URL,page: URL?) {
        self.origin = origin; web.load(URLRequest(url:page ?? origin.appendingPathComponent("library.html"))); updateTools()
    }
    private func local(_ url: URL) -> Bool {
        guard let origin else { return false }
        return url.scheme==origin.scheme && url.host==origin.host && url.port==origin.port
    }
    private var currentPage: URL? { guard let url=web.url,local(url) else{return nil};return url }
    @objc func home(){
        guard let origin else {return}
        web.evaluateJavaScript("document.body.classList.contains('library') || Boolean(document.getElementById('libraryHome') && (document.getElementById('libraryHome').click(), true))"){ [weak self] value, _ in
            if value as? Bool != true {self?.web.load(URLRequest(url:origin.appendingPathComponent("library.html")))}
        }
    }
    @objc func backward(){web.goBack()}
    @objc func forward(){web.goForward()}
    @objc func inBrowser(){if let url=currentPage{NSWorkspace.shared.open(url)}}
    @objc func copyLink(){if let url=currentPage{NSPasteboard.general.clearContents();NSPasteboard.general.setString(url.absoluteString,forType:.string)}}
    @objc func importHTML(){
        guard currentPage != nil else {return}
        let panel=NSOpenPanel();panel.allowedContentTypes=[.html];panel.allowsMultipleSelection=true
        guard let window else{return}
        panel.beginSheetModal(for:window){[weak self] response in
            guard response == .OK,let self else{return}
            do{
                let files=try panel.urls.map { ["name":$0.lastPathComponent,"text":try String(contentsOf:$0,encoding:.utf8)] }
                let publicImport="""
                const list=files.map(f=>new File([f.text],f.name,{type:'text/html'}));
                if(document.body.classList.contains('library')) await window.atlasImportIntoLibrary(list);
                else await importFiles(list);
                """
                self.web.callAsyncJavaScript(publicImport,arguments:["files":files],in:nil,in:.page){ result in
                    if case let .failure(err)=result {self.errorPanel(err.localizedDescription)}
                }
            }catch{self.errorPanel(error.localizedDescription)}
        }
    }
    private func errorPanel(_ text:String){
        guard let window else{return};let a=NSAlert();a.messageText="Атлас";a.informativeText=text;a.beginSheetModal(for:window)
    }
    private func updateTools(){
        toolbarItems["back"]?.isEnabled=web.canGoBack;toolbarItems["forward"]?.isEnabled=web.canGoForward
        for id in ["library","browser","copy","import"]{toolbarItems[id]?.isEnabled=origin != nil}
    }
    func toolbarAllowedItemIdentifiers(_ toolbar:NSToolbar)->[NSToolbarItem.Identifier]{toolbarDefaultItemIdentifiers(toolbar)}
    func toolbarDefaultItemIdentifiers(_ toolbar:NSToolbar)->[NSToolbarItem.Identifier]{[.init("back"),.init("forward"),.init("library"),.flexibleSpace,.init("import"),.init("browser"),.init("copy")]}
    func toolbar(_ toolbar:NSToolbar,itemForItemIdentifier id:NSToolbarItem.Identifier,willBeInsertedIntoToolbar flag:Bool)->NSToolbarItem?{
        let commands:[String:(String,String,Selector)] = [
            "back":("Назад","chevron.left",#selector(backward)), "forward":("Вперёд","chevron.right",#selector(forward)),
            "library":("Библиотека","square.grid.2x2",#selector(home)), "import":("Импортировать HTML","square.and.arrow.down",#selector(importHTML)),
            "browser":("Открыть в браузере","safari",#selector(inBrowser)), "copy":("Скопировать ссылку","link",#selector(copyLink))]
        guard let cmd=commands[id.rawValue] else{return nil}
        let item=NSToolbarItem(itemIdentifier:id);item.label=cmd.0;item.toolTip=cmd.0
        item.image=NSImage(systemSymbolName:cmd.1,accessibilityDescription:cmd.0);item.target=self;item.action=cmd.2;item.autovalidates=false
        toolbarItems[id.rawValue]=item;updateTools();return item
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "atlasAppearance", message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url, local(url), let mode = message.body as? String else { return }
        switch mode {
        case "light": window?.appearance = NSAppearance(named: .aqua)
        case "dark": window?.appearance = NSAppearance(named: .darkAqua)
        case "system": window?.appearance = nil
        default: break
        }
    }
    func windowWillClose(_ notification:Notification){
        web.configuration.userContentController.removeScriptMessageHandler(forName:"atlasAppearance")
        observations.removeAll();atlas?.closed(self)
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){loading.isHidden=true;updateTools()}
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error){
        if (error as NSError).code != NSURLErrorCancelled {loading.stringValue="Не удалось загрузить библиотеку";loading.isHidden=false}
    }
    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
        guard let url=action.request.url else{decisionHandler(.cancel);return}
        if action.shouldPerformDownload && (local(url)||url.scheme=="blob"){decisionHandler(.download);return}
        if action.targetFrame?.isMainFrame==false {
            decisionHandler((local(url)||["about","data","blob"].contains(url.scheme ?? "")) ? .allow:.cancel);return
        }
        decisionHandler(local(url) ? .allow:.cancel)
    }
    func webView(_ webView:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,for action:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView?{
        if action.sourceFrame.isMainFrame,action.targetFrame==nil,let u=action.request.url,local(u){atlas?.openWindow(u)};return nil
    }
    func webView(_ webView:WKWebView,runOpenPanelWith parameters:WKOpenPanelParameters,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping([URL]?)->Void){
        guard frame.isMainFrame,let window else{completionHandler(nil);return}
        let panel=NSOpenPanel();panel.allowsMultipleSelection=parameters.allowsMultipleSelection
        panel.canChooseDirectories=parameters.allowsDirectories;panel.canChooseFiles = !parameters.allowsDirectories
        panel.beginSheetModal(for:window){response in completionHandler(response == .OK ? panel.urls:nil)}
    }
    func webView(_ webView:WKWebView,runJavaScriptConfirmPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping(Bool)->Void){
        guard frame.isMainFrame,let window else{completionHandler(false);return}
        let a=NSAlert();a.messageText=appName;a.informativeText=message;a.addButton(withTitle:"Продолжить");a.addButton(withTitle:"Отмена")
        a.beginSheetModal(for:window){completionHandler($0 == .alertFirstButtonReturn)}
    }
    func webView(_ webView:WKWebView,navigationAction:WKNavigationAction,didBecome download:WKDownload){download.delegate=self}
    func download(_ download:WKDownload,decideDestinationUsing response:URLResponse,suggestedFilename:String,completionHandler:@escaping(URL?)->Void){
        guard let window else{completionHandler(nil);return}
        let save=NSSavePanel();save.nameFieldStringValue=(suggestedFilename as NSString).lastPathComponent
        save.beginSheetModal(for:window){r in completionHandler(r == .OK ? save.url:nil)}
    }
}


AtlasApp.launch()
