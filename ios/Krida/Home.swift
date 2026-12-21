import SwiftUI

enum BrowseSection: String, CaseIterable {
    case home = "Home"
    case movies = "Movies"
    case shows = "TV Shows"
    case anime = "Anime"
    var link: String { self == .shows ? "shows" : rawValue.lowercased() }

    func contains(_ film: Film) -> Bool {
        switch self {
        case .home: true
        case .movies: film.type == "movie"
        case .shows: film.type == "series"
        case .anime: film.anime
        }
    }
}

extension Shelf {
    var displayTitle: String {
        switch title {
        case "Trending movies this week": "Top Chart: Movies"
        case "Trending shows this week": "Top Chart: TV Shows"
        case "Trending anime": "Trending Anime"
        case "All-time favourite anime": "All-Time Favorite Anime"
        case "This season’s anime": "This Season’s Anime"
        default:
            title.capitalized.replacingOccurrences(of: " On ", with: " on ")
                .replacingOccurrences(of: "Shows", with: "TV Shows")

        }
    }
    var chart: Bool { title.contains("this week") || title.hasPrefix("Top 10") }
}

// Build the four feeds once per response, away from scrolling and search keystrokes.
struct BrowseCatalog {
    let all: [Film]
    private let feeds: [BrowseSection: BrowseFeed]
    let trending: [Film]

    subscript(_ section: BrowseSection) -> BrowseFeed {
        feeds[section] ?? BrowseFeed(section: section, rows: [])
    }

    init(rows: [Shelf] = []) {
        all = rows.flatMap(\.items).unique
        let groups = Dictionary(
            uniqueKeysWithValues: BrowseSection.allCases.map {
                ($0, BrowseFeed(section: $0, rows: rows))
            })
        feeds = groups
        let weekly = rows.filter { $0.title.contains("this week") }
        let mixed = (0..<10).flatMap { i in
            weekly.compactMap { $0.items.indices.contains(i) ? $0.items[i] : nil }
        }
        trending = Array(mixed.unique.prefix(10))
    }
}

struct BrowseFeed {
    var shelves: [Shelf]
    var featured: [Film]
    var picks: [Film]
    init(section: BrowseSection, rows: [Shelf]) {
        let priority = [
            "Trending movies this week", "Trending shows this week", "Trending anime", "Popular movies",
            "Popular shows",
        ]
        let relevant = rows.compactMap { row -> Shelf? in
            let films = row.items.filter(section.contains).unique
            guard !films.isEmpty else { return nil }
            return Shelf(key: row.key, title: row.title, items: films)
        }
        shelves = relevant.sorted {
            (priority.firstIndex(of: $0.title) ?? 5) < (priority.firstIndex(of: $1.title) ?? 5)
        }
        // Alternate services and kinds instead of starting every tab with the same title.
        let popular = relevant.filter { $0.title.hasPrefix("Popular") }
        let hitRows = relevant.filter { $0.chart }
        let anime = relevant.filter { $0.title.contains("anime") }
        let leading: [Film]
        switch section {
        case .home: leading = popular.compactMap { $0.items.first }
        case .movies: leading = hitRows.reversed().compactMap { $0.items.first }
        case .shows: leading = popular.compactMap { $0.items.first }
        case .anime: leading = anime.reversed().compactMap { $0.items.first }
        }
        let selection = leading + anime.compactMap { $0.items.first } + (shelves.first?.items ?? [])
        featured = Array(selection.unique.prefix(9))
        let hits = hitRows.flatMap { $0.items.prefix(5) }.filter { !$0.anime }
        let titles = leading + hits + popular.flatMap { $0.items.prefix(7) }
        picks = Array(titles.unique.filter { !$0.anime && $0.id != leading.first?.id }.prefix(15))
    }
}

struct Home: View {
    @Binding var section: BrowseSection
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(Store.self) private var store
    @Environment(\.verticalSizeClass) private var vertical
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var scrolled = false
    @State private var visible = false
    var body: some View {
        let feed = store.browse[section]
        let saved = store.saved.filter(section.contains)
        GeometryReader { geo in
            if feed.featured.isEmpty {
                if !store.browse.all.isEmpty && !store.loading {
                    ContentUnavailableView {
                        Label("No titles in this category", systemImage: "film")
                    } actions: {
                        Button("Show all titles") { section = .home }.buttonStyle(.glass)
                    }
                } else if store.failed {
                    ContentUnavailableView {
                        Label("Catalog Unavailable", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text("Check your connection and try again.")
                    } actions: {
                        Button("Try Again") { Task { await store.refresh() } }.buttonStyle(.glass)
                        Button("Open Krida") { store.site = Destination("") }.buttonStyle(.glass)
                    }
                } else {
                    VStack(spacing: 24) {
                        Brand()
                        ProgressView()
                    }.frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            } else {
                let screen = geo.size.height + geo.safeAreaInsets.top + geo.safeAreaInsets.bottom
                let height = max(typeSize.isAccessibilitySize ? 710 : 510, min(795, screen * 0.705))
                let leading = vertical == .compact ? geo.safeAreaInsets.leading : 0
                let trailing = vertical == .compact ? geo.safeAreaInsets.trailing : 0
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 24) {
                        Featured(
                            films: feed.featured,
                            height: vertical == .compact
                                ? max(typeSize.isAccessibilitySize ? 480 : 350, screen) : height,
                            sideInset: max(leading, trailing),
                            active: visible && !scrolled && store.site == nil
                        )
                        .id("featured-\(section.rawValue)")
                        .transition(.opacity)
                        .backgroundExtensionEffect()
                        .padding(.leading, -leading).padding(.trailing, -trailing)
                        .padding(.bottom, -12)
                        MediaPicker(selection: $section)
                        if store.failed {
                            Label("Showing the last catalog", systemImage: "wifi.slash").foregroundStyle(
                                .secondary
                            ).padding(.horizontal)
                        }
                        if !saved.isEmpty {
                            Rail(title: "Plan to watch", items: saved)
                        }
                        if section == .home && !feed.picks.isEmpty {
                            Rail(title: "What to Watch", items: feed.picks)
                        }
                        ForEach(feed.shelves) { shelf in
                            Rail(
                                title: shelf.displayTitle, items: shelf.items,
                                style: shelf.chart
                                    ? .ranked : shelf.items.first?.anime == true ? .poster : .landscape)
                        }.id(section)
                    }
                    .animation(reduce ? nil : .easeOut(duration: 0.24), value: section)
                    .padding(.leading, leading).padding(.trailing, trailing).padding(.bottom, 32)
                }
                .onScrollGeometryChange(for: Bool.self) { geo in
                    geo.contentOffset.y + geo.contentInsets.top > 115
                } action: { _, value in
                    scrolled = value
                }
                .refreshable { await store.refresh() }
                .scrollIndicators(.hidden)
                .scrollEdgeEffectHidden(!scrolled, for: .top)
                .ignoresSafeArea(edges: vertical == .compact ? [.top, .horizontal] : .top)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .canvas()
        .onAppear { visible = true }
        .onDisappear { visible = false }
    }
}
