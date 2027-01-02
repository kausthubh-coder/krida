import SwiftUI
import WebKit

// A visible launcher supplies its own return target. Deep links and dismissed
// sheets use the standard presentation when no on-screen source is available.
struct SiteButton<Content: View>: View {
    let url: URL
    var artwork: Film? = nil
    var showParty = false
    @ViewBuilder var content: () -> Content
    @Namespace private var source
    @Environment(Store.self) private var store

    var body: some View {
        Button {
            store.site = Destination(url, source: source, artwork: artwork, showParty: showParty)
        } label: {
            content().matchedTransitionSource(id: "krida", in: source)
        }
    }
}

struct KridaWeb: View {
    let url: URL
    var episode: Episode? = nil
    var artwork: Film? = nil
    var showParty = false
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.dismiss) var dismiss
    @State private var player = false
    @State private var playing = false
    @State private var loading = true
    @State private var failed = false
    @State private var attempt = 0
    @Environment(\.scenePhase) var phase
    var body: some View {
        ZStack(alignment: .topTrailing) {
            Browser(
                url: url, episode: episode, showParty: showParty, loading: $loading, failed: $failed,
                player: $player, playing: $playing
            )
            .id(attempt).ignoresSafeArea().allowsHitTesting(!loading && !failed)
            .accessibilityHidden(loading || failed)
            if failed {
                ContentUnavailableView {
                    Label("Krida couldn’t connect", systemImage: "wifi.exclamationmark")
                } actions: {
                    Button("Try again") {
                        failed = false
                        loading = true
                        attempt += 1
                    }.buttonStyle(.glass)
                }.canvas()
            } else if loading {
                ZStack {
                    Color.black
                    if let artwork {
                        Art(sources: artwork.artSources, resolution: 1920) { Color.black }
                        LinearGradient(
                            colors: [.black.opacity(0.28), .black.opacity(0.7)], startPoint: .top,
                            endPoint: .bottom)
                    }
                    VStack(spacing: 24) {
                        if let artwork {
                            TitleArt(film: artwork).frame(maxWidth: 246).frame(height: 90)
                        } else {
                            Brand()
                        }
                        ProgressView().tint(.white).accessibilityLabel("Loading Krida")
                    }
                }
                .ignoresSafeArea()
                .transition(.opacity)
            }
            if !player {
                Button("Close Krida", systemImage: "xmark") { dismiss() }
                    .labelStyle(.iconOnly).buttonStyle(.glass).buttonBorderShape(.circle).tint(.white)
                    .controlSize(.large)
                    .padding(.trailing, 16).padding(.top, 5).transition(.scale.combined(with: .opacity))
            }
        }
        .animation(reduce ? nil : .easeOut(duration: 0.22), value: loading)
        .interactiveDismissDisabled(player)
        .canvas().statusBarHidden(player).persistentSystemOverlays(player ? .hidden : .automatic)
        .onChange(of: playing) { _, on in UIApplication.shared.isIdleTimerDisabled = on && phase == .active }
        .onChange(of: phase) { _, phase in UIApplication.shared.isIdleTimerDisabled = playing && phase == .active }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
    }
}

private struct Browser: UIViewRepresentable {
    let url: URL
    let episode: Episode?
    let showParty: Bool
    @Binding var loading: Bool
    @Binding var failed: Bool
    @Binding var player: Bool
    @Binding var playing: Bool
    static let world = WKContentWorld.world(name: "KridaUI")
    // Only integer episode coordinates enter the isolated content world.
    private var episodeSelection: String {
        guard let season = episode?.season, let number = episode?.episode else { return "" }
        return "\nrevealKridaEpisode(\(season), \(number));"
    }
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.allowsAirPlayForMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        if let script = Bundle.main.url(forResource: "Bridge", withExtension: "js"),
            let source = try? String(contentsOf: script, encoding: .utf8)
        {
            config.userContentController.add(context.coordinator, contentWorld: Self.world, name: "kridaUI")
            config.userContentController.addUserScript(
                WKUserScript(
                    source: source + episodeSelection + (showParty ? "\nrevealKridaParty();" : ""),
                    injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: Self.world)
            )
        }
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.allowsBackForwardNavigationGestures = true
        view.load(URLRequest(url: url))
        return view
    }
    func updateUIView(_ view: WKWebView, context: Context) { context.coordinator.parent = self }
    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(
            forName: "kridaUI", contentWorld: world)
        view.navigationDelegate = nil
        view.stopLoading()
        view.pauseAllMediaPlayback()
    }
    class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        var parent: Browser
        init(_ parent: Browser) { self.parent = parent }
        func trusted(_ url: URL) -> Bool {
            let origin = Service.origin
            return url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port
        }
        func webView(
            _ view: WKWebView, decidePolicyFor action: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = action.request.url else {
                decisionHandler(.cancel)
                return
            }
            if action.targetFrame?.isMainFrame == false {
                decisionHandler(.allow)
                return
            }
            if trusted(url) {
                if action.targetFrame == nil {
                    decisionHandler(.cancel)
                    view.load(action.request)
                } else {
                    decisionHandler(.allow)
                }
                return
            }
            decisionHandler(.cancel)
            if url.scheme == "https", action.navigationType == .linkActivated || action.targetFrame == nil {
                UIApplication.shared.open(url)
            }
        }
        func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
            // A script-free error or maintenance page can still finish loading.
            // Normal pages signal readiness after their first controls have rendered.
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
                self?.parent.loading = false
            }
        }
        func webView(
            _ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error
        ) { fail(error) }
        func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail(error) }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail(URLError(.unknown)) }
        func fail(_ error: Error) {
            guard (error as NSError).code != NSURLErrorCancelled else { return }
            parent.player = false
            parent.playing = false
            parent.failed = true
            parent.loading = false
        }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url, trusted(url),
                let event = message.body as? String
            else { return }
            switch event {
            case "ready": parent.loading = false
            case "tap": UISelectionFeedbackGenerator().selectionChanged()
            case "playing", "paused", "browsing":
                parent.playing = event == "playing"
                withAnimation(UIAccessibility.isReduceMotionEnabled ? nil : .snappy) {
                    parent.player = event != "browsing"
                }
            default: break
            }
        }
    }
}
