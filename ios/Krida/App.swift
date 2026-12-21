import AVFoundation
import SwiftUI

@MainActor @Observable final class QuickActions {
    static let shared = QuickActions()
    var shortcut: String?
}
final class LaunchDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication, configurationForConnecting session: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        if let shortcut = options.shortcutItem { QuickActions.shared.shortcut = shortcut.type }
        let config = UISceneConfiguration(name: nil, sessionRole: session.role)
        config.delegateClass = ShortcutDelegate.self
        return config
    }
}
final class ShortcutDelegate: NSObject, UIWindowSceneDelegate {
    func windowScene(
        _ windowScene: UIWindowScene, performActionFor item: UIApplicationShortcutItem,
        completionHandler: @escaping (Bool) -> Void
    ) {
        QuickActions.shared.shortcut = item.type
        completionHandler(true)
    }
}

private enum AppTab: Hashable {
    case home, library, party, profile, search
    case saved(SavedSection)
}

@main struct KridaApp: App {
    @UIApplicationDelegateAdaptor(LaunchDelegate.self) var launchDelegate
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var store = Store()
    @State private var tab: AppTab = .home
    @State private var section: BrowseSection = .home
    @State private var query = ""
    @State private var resets: [AppTab: Int] = [:]
    private var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    var body: some Scene {
        WindowGroup {
            TabView(selection: $tab) {
                Tab("Home", systemImage: "house.fill", value: .home) {
                    NavigationStack { Home(section: $section) }.id(resets[.home])
                }
                Tab("Library", systemImage: "square.stack.fill", value: .library) {
                    NavigationStack { Library() }.id(resets[.library])
                }
                Tab("Party", systemImage: "person.2.wave.2.fill", value: .party) {
                    NavigationStack { Party() }.id(resets[.party])
                }
                Tab("Profile", systemImage: "person.crop.circle.fill", value: .profile) {
                    NavigationStack { Profile() }.id(resets[.profile])
                }
                Tab("Search", systemImage: "magnifyingglass", value: .search, role: .search) {
                    NavigationStack { Search(query: $query) }
                        .searchable(
                            text: $query,
                            placement: isPad ? .navigationBarDrawer(displayMode: .always) : .automatic,
                            prompt: "Titles, people, genres"
                        )
                        .searchPresentationToolbarBehavior(isPad ? .avoidHidingContent : .automatic)
                        .autocorrectionDisabled()
                        .id(resets[.search])
                }
                if isPad {
                    TabSection("On This iPad") {
                        ForEach(SavedSection.allCases, id: \.self) { collection in
                            Tab(
                                collection.rawValue, systemImage: collection.icon,
                                value: AppTab.saved(collection)
                            ) {
                                NavigationStack { SavedCollection(section: collection) }
                            }
                        }
                    }.defaultVisibility(.hidden, for: .tabBar)
                }
            }
            .tabViewStyle(.sidebarAdaptable)
            .tabViewSidebarHeader {
                Brand().frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 12)
            }
            .tabBarMinimizeBehavior(.onScrollDown)
            .sensoryFeedback(.selection, trigger: tab)
            .fullScreenCover(item: $store.site) { site in
                KridaWeb(url: site.url, episode: site.episode, artwork: site.artwork, showParty: site.showParty)
                    .cardZoom(from: "krida", in: site.source, reduceMotion: reduce)
            }
            .environment(store)
            .defaultAppStorage(DeviceLibrary.storage)
            .preferredColorScheme(.dark)
            .tint(.blue)
            .task {
                try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
                await store.refresh()
            }
            .onChange(of: QuickActions.shared.shortcut, initial: true) { _, value in
                guard let value else { return }
                if value == "search" { query = "" }
                open(value == "search" ? .search : .library)
                QuickActions.shared.shortcut = nil
            }
            .onOpenURL(perform: route)
        }
    }

    // Shortcuts should reach the tab root even when there is a title pushed over it.
    private func open(_ target: AppTab) {
        resets[target, default: 0] += 1
        tab = target
    }

    private func route(_ url: URL) {
        guard url.scheme == "krida", let host = url.host else { return }
        let link = URLComponents(url: url, resolvingAgainstBaseURL: false)
        switch host {
        case "library": open(.library)
        case "party": open(.party)
        case "profile": open(.profile)
        case "home", "movies", "shows", "anime":
            section = BrowseSection.allCases.first { $0.link == host } ?? .home
            open(.home)
        case "search":
            query = link?.queryItems?.first { $0.name == "q" }?.value ?? ""
            open(.search)
        case "title", "join", "remote", "settings", "files", "watch", "person":
            var parts = URLComponents(url: Service.origin, resolvingAgainstBaseURL: false)!
            parts.path = "/" + host + url.path
            parts.queryItems = link?.queryItems
            parts.percentEncodedFragment = link?.percentEncodedFragment
            if let target = parts.url { store.site = Destination(target) }
        default: break
        }
    }
}

struct Profile: View {
    @AppStorage("autoplayPreviews") private var autoplay = true

    var body: some View {
        List {
            Section {
                SiteButton(url: Service.origin) {
                    HStack(spacing: 16) {
                        Image(systemName: "person.crop.circle.fill")
                            .font(.system(size: 58))
                            .symbolRenderingMode(.palette)
                            .foregroundStyle(.white, .indigo.gradient)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 4) {
                            Text("My Krida").font(.title3.bold())
                            Text("Open or switch profiles").font(.subheadline).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Image(systemName: "chevron.right").font(.subheadline.bold()).foregroundStyle(.tertiary)
                    }.padding(.vertical, 8).contentShape(.rect)
                }.buttonStyle(.plain).accessibilityLabel("My Krida")
            }
            Section("Krida account") {
                action("Synced library", "books.vertical", "library")
                action("My files", "folder", "files")
                action("TV remote", "appletvremote.gen4", "remote")
                action("Settings", "gearshape", "settings")
            }
            Section {
                Toggle(isOn: $autoplay) { Label("Autoplay Previews", systemImage: "play.rectangle") }.tint(
                    .green)
            } header: {
                Text("On this device")
            } footer: {
                Text("Muted previews play on unmetered Wi-Fi. Low Power Mode and Reduce Motion pause them.")
            }
        }
        .scrollContentBackground(.hidden)
        .canvas()
        .toolbar(.hidden, for: .navigationBar)
    }

    private func action(_ title: String, _ symbol: String, _ path: String) -> some View {
        SiteButton(url: Service.origin.appending(path: path)) {
            HStack {
                Label(title, systemImage: symbol)
                Spacer()
                Image(systemName: "chevron.right").font(.subheadline.bold()).foregroundStyle(.tertiary)
            }.contentShape(.rect)
        }.buttonStyle(.plain)
    }
}

struct Brand: View {
    var body: some View {
        HStack(spacing: 6) {
            ZStack {
                Image(systemName: "play.fill").opacity(0.4).offset(x: -5)
                Image(systemName: "play.fill").offset(x: 5)
            }.font(.system(size: 19, weight: .heavy)).padding(.horizontal, 5)
            Text("krida").font(.system(size: 28, weight: .bold)).tracking(-1.3)
        }.shadow(radius: 8)
    }
}
