// A small browser for one site: Instagram, with the Enough extension loaded on top by WebKit. Needs macOS 15.4.
import AppKit
import UniformTypeIdentifiers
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
        window.center()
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
final class App: NSObject, NSApplicationDelegate, WKWebExtensionControllerDelegate {
    // A fixed id, so logins and drafts are found again after a restart.
    lazy var controller = WKWebExtensionController(configuration: .init(identifier: UUID(uuidString: "6B1F0C52-3E0B-4B7E-9C55-0E0A9B7B1D10")!))
    var context: WKWebExtensionContext?
    var browsers: [Browser] = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = menu()
        Task {
            do {
                try await loadExtension()
                if CommandLine.arguments.contains("--check") { await check() } else { open(home); NSApp.activate() }
            } catch {
                print("FAIL \(error)")
                if CommandLine.arguments.contains("--check") { exit(1) }
                NSAlert(error: error).runModal()
                NSApp.terminate(nil)
            }
        }
    }

    func loadExtension() async throws {
        // WebKit crashes unless this is a complete file address with a final slash. Bundle.resourceURL is a relative one.
        let folder = URL(filePath: Bundle.main.bundlePath, directoryHint: .isDirectory).absoluteURL
            .appending(path: "Contents/Resources/extension", directoryHint: .isDirectory)
        if CommandLine.arguments.contains("--check") { print("note extension at \(folder.relativeString), base \(String(describing: folder.baseURL))") }
        let found = try await WKWebExtension(resourceBaseURL: folder)
        let context = WKWebExtensionContext(for: found)
        context.uniqueIdentifier = "enough"
        // The extension ships inside the app, so what its manifest asks for is granted here.
        for permission in found.requestedPermissions { context.setPermissionStatus(.grantedExplicitly, for: permission) }
        for pattern in found.allRequestedMatchPatterns { context.setPermissionStatus(.grantedExplicitly, for: pattern) }
        controller.delegate = self
        try controller.load(context)
        self.context = context
    }

    @discardableResult
    func open(_ url: URL?) -> Browser {
        var configuration = WKWebViewConfiguration()
        if let url, let context, url.scheme == context.baseURL.scheme, let own = context.webViewConfiguration { configuration = own }
        configuration.webExtensionController = controller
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

    // MARK: app

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { !CommandLine.arguments.contains("--check") }
    @objc func newTab() { open(home) }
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
        add("File", [("New Tab", #selector(newTab), "t"), ("Close", #selector(NSWindow.performClose(_:)), "w")])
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
        func visit(_ path: String) async -> [String: Any] {
            browser.web.loadSimulatedRequest(URLRequest(url: URL(string: path, relativeTo: home)!), responseHTML: "<body><main>stand-in</main></body>")
            try? await Task.sleep(for: .seconds(5))
            let look = """
            const ui = document.querySelector('outbox-ui');
            return { ui: Boolean(ui), text: ui?.shadowRoot?.textContent || '', blocked: document.documentElement.hasAttribute('data-outbox-blocked'),
              tap: XMLHttpRequest.prototype.open.toString().includes('addEventListener') };
            """
            return (try? await browser.web.callAsyncJavaScript(look, contentWorld: .page)) as? [String: Any] ?? [:]
        }
        let login = await visit("/")
        expect("content scripts run", login["ui"] as? Bool == true, login)
        expect("background answers, login page is open", login["blocked"] as? Bool == false, login)
        expect("page script runs", login["tap"] as? Bool == true, login)
        let explore = await visit("/explore/")
        expect("Explore is blocked", explore["blocked"] as? Bool == true, explore)
        expect("start screen is drawn", (explore["text"] as? String)?.contains("Log in to Instagram") == true, explore)
        for error in context?.errors ?? [] { print("note \(error.localizedDescription)") }
        exit(failed ? 1 : 0)
    }
}

setvbuf(stdout, nil, _IONBF, 0)
let app = MainActor.assumeIsolated { App() }
NSApplication.shared.delegate = app
NSApplication.shared.setActivationPolicy(.regular)
NSApplication.shared.run()
