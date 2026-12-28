// A small browser for one site: Instagram, with the Enough extension loaded on top by WebKit. Needs macOS 15.4.
import AppKit
import UniformTypeIdentifiers
import UserNotifications
import WebKit

let home = URL(string: "https://www.instagram.com/")!

// One window is one tab, as far as the extension can tell. macOS groups the windows into tabs by itself.
@MainActor
final class Browser: NSObject, WKWebExtensionTab, WKWebExtensionWindow, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, NSWindowDelegate {
    let web: WKWebView
    let window: NSWindow
    unowned let app: App
    private var titleWatch: NSKeyValueObservation?

    init(app: App, configuration: WKWebViewConfiguration) {
        self.app = app
        web = WKWebView(frame: .zero, configuration: configuration)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 800),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        super.init()
        window.isReleasedWhenClosed = false
        window.tabbingMode = .preferred
        window.contentView = web
        window.title = "Enough"
        window.delegate = self
        if !window.setFrameUsingName("Enough") { window.center() }
        window.setFrameAutosaveName("Enough")
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        titleWatch = web.observe(\.title) { [weak self] web, _ in
            MainActor.assumeIsolated { self?.window.title = web.title.flatMap { $0.isEmpty ? nil : $0 } ?? "Enough" }
        }
    }

    // MARK: what the extension sees

    func webView(for context: WKWebExtensionContext) -> WKWebView? { web }
    func window(for context: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { self }
    func tabs(for context: WKWebExtensionContext) -> [any WKWebExtensionTab] { [self] }
    func activeTab(for context: WKWebExtensionContext) -> (any WKWebExtensionTab)? { self }
    func activate(for context: WKWebExtensionContext, completionHandler: @escaping ((any Error)?) -> Void) {
        window.makeKeyAndOrderFront(nil)
        completionHandler(nil)
    }

    // MARK: window

    func windowDidBecomeKey(_ notification: Notification) { app.context?.didFocusWindow(self) }
    func windowWillClose(_ notification: Notification) { app.closed(self) }

    // MARK: pages

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        action.shouldPerformDownload ? .download : .allow
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        app.context?.didChangeTabProperties([.loading, .URL, .title], for: self)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url, ["http", "https"].contains(url.scheme) else { return nil }
        if url.host()?.hasSuffix("instagram.com") == true { app.open(url) } else { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        _ = await ask(message, buttons: ["OK"])
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await ask(message, buttons: ["OK", "Cancel"])
    }
    private func ask(_ message: String, buttons: [String]) async -> Bool {
        let alert = NSAlert()
        alert.messageText = message
        buttons.forEach { alert.addButton(withTitle: $0) }
        return await alert.beginSheetModal(for: window) == .alertFirstButtonReturn
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        return await panel.beginSheetModal(for: window) == .OK ? panel.urls : nil
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else { return nil }
        try? FileManager.default.removeItem(at: url) // the save panel already asked about replacing it
        return url
    }
}

@MainActor
final class App: NSObject, NSApplicationDelegate, WKWebExtensionControllerDelegate, UNUserNotificationCenterDelegate {
    // Fixed ids, so logins and drafts are found again after a restart. The self-check has its own and never sees real ones.
    static let checking = CommandLine.arguments.contains("--check")
    static let profile = UUID(uuidString: checking ? "0C3A7E1B-5D0B-4C5B-8A37-2D9B8E2F6A11" : "6B1F0C52-3E0B-4B7E-9C55-0E0A9B7B1D10")!
    let store = WKWebsiteDataStore(forIdentifier: profile)
    lazy var controller = {
        let configuration = WKWebExtensionController.Configuration(identifier: Self.profile)
        configuration.defaultWebsiteDataStore = store
        return WKWebExtensionController(configuration: configuration)
    }()
    var context: WKWebExtensionContext?
    var browsers: [Browser] = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = menu()
        UNUserNotificationCenter.current().delegate = self // before launch ends, or a click that starts the app is lost
        Task {
            do {
                try await loadExtension()
                if Self.checking { await check() } else { open(clicked ?? home); NSApp.activate() }
            } catch {
                print("FAIL \(error)")
                if Self.checking { exit(1) }
                NSAlert(error: error).runModal()
                NSApp.terminate(nil)
            }
        }
    }

    func loadExtension() async throws {
        // WebKit crashes unless this is a complete file address with a final slash. Bundle.resourceURL is a relative one.
        let folder = URL(filePath: Bundle.main.bundlePath, directoryHint: .isDirectory).absoluteURL
            .appending(path: "Contents/Resources/extension", directoryHint: .isDirectory)
        if Self.checking { print("note extension at \(folder.relativeString), base \(String(describing: folder.baseURL))") }
        let found = try await WKWebExtension(resourceBaseURL: folder)
        let context = WKWebExtensionContext(for: found)
        context.uniqueIdentifier = "enough"
        // The extension ships inside the app, so what its manifest asks for is granted here.
        for permission in found.requestedPermissions { context.setPermissionStatus(.grantedExplicitly, for: permission) }
        for pattern in found.allRequestedMatchPatterns { context.setPermissionStatus(.grantedExplicitly, for: pattern) }
        controller.delegate = self
        try controller.load(context)
        try await context.loadBackgroundContent() // a page that opens before this is ready gets no answer and stays blank
        self.context = context
    }

    @discardableResult
    func open(_ url: URL?) -> Browser {
        let configuration: WKWebViewConfiguration
        if let url, let context, url.scheme == context.baseURL.scheme, let own = context.webViewConfiguration {
            configuration = own // Enough's own pages come fully set up, and WebKit refuses changes
        } else {
            configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = store
            configuration.webExtensionController = controller
        }
        configuration.applicationNameForUserAgent = "Version/18.4 Safari/605.1.15" // without a version, sites treat WebKit as unsupported
        let browser = Browser(app: self, configuration: configuration)
        let front = NSApp.keyWindow
        browsers.append(browser)
        context?.didOpenWindow(browser)
        context?.didOpenTab(browser)
        if let front, front !== browser.window { front.addTabbedWindow(browser.window, ordered: .above) }
        browser.window.makeKeyAndOrderFront(nil)
        if let url { browser.web.load(URLRequest(url: url)) }
        return browser
    }

    func closed(_ browser: Browser) {
        context?.didCloseTab(browser, windowIsClosing: true)
        context?.didCloseWindow(browser)
        browsers.removeAll { $0 === browser }
    }

    // MARK: what the extension asks for

    func webExtensionController(_ controller: WKWebExtensionController, openWindowsFor context: WKWebExtensionContext) -> [any WKWebExtensionWindow] { browsers }
    func webExtensionController(_ controller: WKWebExtensionController, focusedWindowFor context: WKWebExtensionContext) -> (any WKWebExtensionWindow)? {
        browsers.first { $0.window.isKeyWindow } ?? browsers.last
    }
    func webExtensionController(_ controller: WKWebExtensionController, openNewTabUsing configuration: WKWebExtension.TabConfiguration, for context: WKWebExtensionContext, completionHandler: @escaping ((any WKWebExtensionTab)?, (any Error)?) -> Void) {
        completionHandler(open(configuration.url), nil)
    }

    // MARK: reminders. macOS keeps them, so they appear even when Enough is closed.

    static let reminderPrefix = checking ? "check." : "reminder."
    var reminders: [UNNotificationRequest] = []
    var clicked: URL? // a reminder that started the app, opened once the extension is ready
    var saidOff = false

    func webExtensionController(_ controller: WKWebExtensionController, sendMessage message: Any, toApplicationWithIdentifier application: String?, for context: WKWebExtensionContext, replyHandler: @escaping (Any?, (any Error)?) -> Void) {
        if (message as? [String: Any])?["take"] != nil { return replyHandler(nextDropped(), nil) }
        let list = (message as? [String: Any])?["reminders"] as? [[String: Any]] ?? []
        reminders = list.compactMap { item in
            guard let id = item["id"] as? String, let at = item["at"] as? Double else { return nil }
            let content = UNMutableNotificationContent()
            content.title = item["title"] as? String ?? "Time to post"
            content.body = item["message"] as? String ?? ""
            content.sound = .default
            content.userInfo = ["draft": id]
            let when = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: Date(timeIntervalSince1970: at / 1000))
            return UNNotificationRequest(identifier: Self.reminderPrefix + id, content: content, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false))
        }
        let due = (message as? [String: Any])?["due"] as? Int ?? 0
        NSApp.dockTile.badgeLabel = due > 0 ? String(due) : nil
        replyHandler(true, nil) // saving a draft shouldn't wait for the permission question
        Task { await schedule() }
    }

    private func schedule() async {
        let center = UNUserNotificationCenter.current()
        if !reminders.isEmpty {
            // Provisional needs no answer, so the self-check can use it.
            let allowed = (try? await center.requestAuthorization(options: Self.checking ? [.alert, .sound, .provisional] : [.alert, .sound])) ?? false
            if !allowed && !saidOff && !Self.checking {
                saidOff = true
                let alert = NSAlert()
                alert.messageText = "Reminders are turned off"
                alert.informativeText = "To be told when it’s time to post, allow notifications for Enough in System Settings, under Notifications."
                alert.runModal()
            }
        }
        let old = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(Self.reminderPrefix) }
        center.removePendingNotificationRequests(withIdentifiers: old)
        for request in reminders { center.add(request) { if let error = $0 { print("note reminder not set: \(error)") } } }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .list, .sound] }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard let id = response.notification.request.content.userInfo["draft"] as? String, let url = URL(string: "https://www.instagram.com/#outbox=\(id)") else { return }
        show(url)
    }

    private func show(_ url: URL) {
        if context?.isLoaded == true && !browsers.isEmpty { open(url); NSApp.activate() } else { clicked = url }
    }

    // MARK: photos dropped on the Dock icon, or opened with Enough from Finder

    static let post = URL(string: "https://www.instagram.com/#outbox-new")!
    var dropped: [URL] = []

    func application(_ application: NSApplication, open urls: [URL]) {
        dropped += urls.filter(\.isFileURL)
        if !dropped.isEmpty { show(Self.post) }
    }

    // One at a time, since messages have a size limit. Anything the page may not know, such as HEIC, becomes a JPEG.
    private func nextDropped() -> [String: Any] {
        while !dropped.isEmpty {
            let url = dropped.removeFirst(), type = UTType(filenameExtension: url.pathExtension)
            if type == .jpeg || type == .png, let data = try? Data(contentsOf: url) {
                return ["name": url.lastPathComponent, "type": type!.preferredMIMEType!, "data": data.base64EncodedString()]
            }
            if let tiff = NSImage(contentsOf: url)?.tiffRepresentation, let data = NSBitmapImageRep(data: tiff)?.representation(using: .jpeg, properties: [.compressionFactor: 0.93]) {
                return ["name": url.lastPathComponent, "type": "image/jpeg", "data": data.base64EncodedString()]
            }
        }
        return [:]
    }

    // MARK: app

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { !Self.checking }
    @objc func newTab() { open(home) }
    @objc func newPost() { show(Self.post) }
    @objc func openItem(_ item: NSMenuItem) { if let url = item.representedObject as? URL { show(url) } }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        for (title, path) in [("New Post", "/#outbox-new"), ("Favourites", "/?variant=favorites"), ("Messages", "/direct/inbox/")] {
            let item = menu.addItem(withTitle: title, action: #selector(openItem(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = URL(string: path, relativeTo: home)?.absoluteURL
        }
        return menu
    }
    @objc func goHome() { browsers.first { $0.window.isKeyWindow }?.web.load(URLRequest(url: home)) }
    @objc func reload() { browsers.first { $0.window.isKeyWindow }?.web.reload() }

    private func menu() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [(String, Selector, String)]) {
            let menu = NSMenu(title: title), item = NSMenuItem()
            items.forEach { menu.addItem(withTitle: $0.0, action: $0.1, keyEquivalent: $0.2) }
            item.submenu = menu
            bar.addItem(item)
        }
        add("Enough", [("Hide Enough", #selector(NSApplication.hide(_:)), "h"), ("Quit Enough", #selector(NSApplication.terminate(_:)), "q")])
        add("File", [("New Post", #selector(newPost), "n"), ("New Tab", #selector(newTab), "t"), ("Close", #selector(NSWindow.performClose(_:)), "w")])
        add("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"), ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"),
                     ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
        add("View", [("Start Screen", #selector(goHome), "1"), ("Reload", #selector(reload), "r")])
        return bar
    }

    // MARK: self-check, run with --check. Uses a stand-in page at Instagram's address, so nothing is fetched.

    private func check() async {
        var failed = false
        func expect(_ name: String, _ ok: Bool, _ detail: Any? = nil) {
            print(ok ? "ok   \(name)" : "FAIL \(name) \(detail ?? "")")
            if !ok { failed = true }
        }
        for error in context?.errors ?? [] { print("note \(error.localizedDescription)") }
        let browser = open(nil)
        // The first launch on a slow machine can take a while, so keep looking until it is right or time is up.
        func visit(_ path: String, until right: ([String: Any]) -> Bool) async -> [String: Any] {
            browser.web.loadSimulatedRequest(URLRequest(url: URL(string: path, relativeTo: home)!), responseHTML: "<body><main>stand-in</main></body>")
            let look = """
            const ui = document.querySelector('outbox-ui');
            return { ui: Boolean(ui), text: ui?.shadowRoot?.textContent || '', blocked: document.documentElement.hasAttribute('data-outbox-blocked'),
              tap: XMLHttpRequest.prototype.open.toString().includes('addEventListener') };
            """
            var seen: [String: Any] = [:]
            for _ in 0..<60 {
                try? await Task.sleep(for: .milliseconds(500))
                seen = (try? await browser.web.callAsyncJavaScript(look, contentWorld: .page)) as? [String: Any] ?? [:]
                if right(seen) { break }
            }
            return seen
        }
        let login = await visit("/") { $0["ui"] as? Bool == true && $0["blocked"] as? Bool == false }
        expect("content scripts run", login["ui"] as? Bool == true, login)
        expect("background answers, login page is open", login["blocked"] as? Bool == false, login)
        expect("page script runs", login["tap"] as? Bool == true, login)
        let explore = await visit("/explore/") { ($0["text"] as? String)?.contains("Log in to Instagram") == true }
        expect("Explore is blocked", explore["blocked"] as? Bool == true, explore)
        expect("start screen is drawn", (explore["text"] as? String)?.contains("Log in to Instagram") == true, explore)
        browser.window.close() // so that switching accounts below has no Instagram tab to send anywhere

        dropped = [Bundle.main.url(forResource: "Enough", withExtension: "icns")!]
        let own = open(context!.baseURL.appending(path: "lock.html"))
        try? await Task.sleep(for: .seconds(3))
        do {
            let found = try await own.web.callAsyncJavaScript(try String(contentsOf: Bundle.main.url(forResource: "check", withExtension: "js")!, encoding: .utf8), contentWorld: .page) as? [[Any]] ?? []
            expect("Enough's own page answers", !found.isEmpty)
            for row in found where row[0] as? String == "kept" { print(row[1] as? Bool == true ? "note saved data kept" : "note no saved data yet") }
            for row in found where row[0] as? String != "kept" { expect(row[0] as? String ?? "?", row[1] as? Bool == true, row[2]) }
        } catch { expect("Enough's own page runs", false, error) }
        let center = UNUserNotificationCenter.current()
        var pending: [String] = []
        for _ in 0..<20 where pending != ["check.kept"] {
            try? await Task.sleep(for: .milliseconds(500))
            pending = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("check.") }
        }
        expect("macOS holds the reminder, and not the deleted one", pending == ["check.kept"], pending)
        center.removePendingNotificationRequests(withIdentifiers: pending)
        let delivered = await center.deliveredNotifications().map(\.request.identifier)
        expect("a due reminder is shown", delivered.contains("check.soon"), delivered)
        center.removeDeliveredNotifications(withIdentifiers: ["check.soon"])
        for error in context?.errors ?? [] { print("note \(error.localizedDescription)") }
        exit(failed ? 1 : 0)
    }
}

setvbuf(stdout, nil, _IONBF, 0)
let app = MainActor.assumeIsolated { App() }
NSApplication.shared.delegate = app
NSApplication.shared.setActivationPolicy(.regular)
NSApplication.shared.run()
