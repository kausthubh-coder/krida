import SwiftUI

struct Search: View {
    @Binding var query: String
    @Environment(Store.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduce
    @AppStorage("recentSearches") private var history = Data()
    @State private var submitted: String?
    @State private var termShown = ""
    @State private var results: [Film] = []
    @State private var named: [Film] = []
    @State private var person: Matches.Person?
    @State private var filters: SearchFilters?
    @State private var heading: String?
    @State private var scope: BrowseSection = .home
    @State private var cursor: Cursor?
    @State private var busy = false
    @State private var error = false
    @State private var decade: SearchFilters.Years?
    @State private var request: UUID?
    @State private var position = ScrollPosition(edge: .top)

    private var term: String { String(query.trimmingCharacters(in: .whitespacesAndNewlines).prefix(100)) }
    private var recent: [String] { (try? JSONDecoder().decode([String].self, from: history)) ?? [] }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 20) {
                if term.isEmpty {
                    if !recent.isEmpty { recentLine }
                    Explore(decade: $decade, apply: apply)
                } else if term == termShown {
                    resultsContent
                } else {
                    progress
                }
            }
            .padding(.top, 16).padding(.bottom, 28)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollPosition($position)
        .onChange(of: term) {
            if submitted != term { submitted = nil }
            position.scrollTo(edge: .top)
        }
        .onSubmit(of: .search) {
            submitted = term
            rememberSearch()
        }
        .onDisappear { rememberSearch() }
        .onChange(of: decade) { _, selection in
            if selection != nil, term.isEmpty {
                withAnimation(reduce ? nil : .smooth) { position.scrollTo(edge: .top) }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        // iPad hosts the system search field in the navigation toolbar.
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(UIDevice.current.userInterfaceIdiom == .pad ? .visible : .hidden, for: .navigationBar)
        .canvas()
        .animation(reduce ? nil : .easeOut(duration: 0.2), value: term.isEmpty)
        .task(id: term) {
            // Coming back from a title must keep the user's loaded pages and filters.
            if term == termShown && !busy && !results.isEmpty { return }
            request = nil
            termShown = term
            results = []
            named = []
            cursor = nil
            person = nil
            if filters?.query != term { filters = nil }
            heading = nil
            error = false
            scope = .home
            busy = !term.isEmpty
            guard busy else { return }
            decade = nil
            do { try await Task.sleep(for: .milliseconds(290)) } catch { return }
            await load(nil)
        }
        .task(id: request) {
            guard let pending = request, !busy, term == termShown, !term.isEmpty, error || cursor != nil else {
                return
            }
            await load(cursor)
            if pending == request { request = nil }
        }
    }

    // A live search can finish between keystrokes. Save only a submitted
    // search, a chosen filter, or the results the user leaves to open a title.
    private func rememberSearch() {
        guard term == termShown, !term.isEmpty, !error, !results.isEmpty || !named.isEmpty else { return }
        let earlier = recent.filter { $0.caseInsensitiveCompare(term) != .orderedSame }
        history = (try? JSONEncoder().encode(Array(([term] + earlier).prefix(8)))) ?? history
    }

    private var recentLine: some View {
        HStack(spacing: 4) {
            ScrollView(.horizontal) {
                HStack(spacing: 16) {
                    ForEach(recent, id: \.self) { item in
                        Button {
                            submitted = item
                            query = item
                        } label: {
                            Label(item, systemImage: "clock.arrow.circlepath").lineLimit(1)
                                .frame(maxWidth: 210, minHeight: 44)
                        }.buttonStyle(.plain)
                    }
                }.padding(.leading, 20)
            }.scrollIndicators(.hidden)
            Button("Clear") { history = Data() }
                .accessibilityLabel("Clear recent searches").frame(minHeight: 44).padding(.trailing, 20)
        }.font(.subheadline).foregroundStyle(.secondary)
    }

    @ViewBuilder private var resultsContent: some View {
        let items = results.filter(scope.contains)
        let top =
            filters == nil && person == nil
            ? items.prefix(3).first {
                $0.name.localizedStandardCompare(term) == .orderedSame
            } : nil
        let others = items.filter { $0.id != top?.id }
        if let filters {
            FilterBar(filters: filters, apply: apply)
        }
        MediaPicker(selection: mediaSelection, includeAnime: filters == nil)
        if let person {
            HStack(spacing: 12) {
                Art(sources: [person.photo], resolution: 200) {
                    Image(systemName: "person.fill").frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(.quaternary)
                }.frame(width: 48, height: 48).clipShape(.circle)
                VStack(alignment: .leading) {
                    Text(person.name).font(.title2.bold())
                    if let role = person.role { Text(role).font(.subheadline).foregroundStyle(.secondary) }
                }
            }.padding(.horizontal, 20)
        }
        if let heading { Text(heading).font(.title2.bold()).padding(.horizontal, 20) }
        if let top {
            SearchHighlight(film: top).padding(.horizontal, 20)
        }
        if !others.isEmpty {
            if top != nil {
                Text("More results").font(.title3.bold()).padding(.horizontal, 20)
            }
            GridPage(items: others)
        }
        let sameName = named.filter(scope.contains)
        if !sameName.isEmpty { Rail(title: "Titles with this name", items: sameName) }
        if busy {
            progress
        } else if error {
            VStack(spacing: 12) {
                Text(
                    results.isEmpty
                        ? "Search couldn’t connect."
                        : cursor == nil
                            ? "Showing matches from this device." : "Couldn’t load more results."
                )
                .font(.subheadline).foregroundStyle(.secondary)
                Button("Retry search", systemImage: "arrow.clockwise") { request = UUID() }.buttonStyle(.glass)
            }.frame(maxWidth: .infinity).padding()
        } else {
            if items.isEmpty && sameName.isEmpty {
                ContentUnavailableView.search(text: term)
                if mediaSelection.wrappedValue != .home {
                    Button("Show all types") { mediaSelection.wrappedValue = .home }
                        .buttonStyle(.glass).frame(maxWidth: .infinity)
                }
            }
            if cursor != nil {
                Button("More results") { request = UUID() }
                    .buttonStyle(.glass).frame(maxWidth: .infinity)
            }
        }
    }

    private var progress: some View {
        ProgressView("Searching…").frame(maxWidth: .infinity).padding(.vertical, 32)
    }

    // For discovery, change the service query so paging and the visible
    // filter agree. A title search can filter the returned titles directly.
    private var mediaSelection: Binding<BrowseSection> {
        guard var tags = filters else { return $scope }
        let value: BrowseSection = tags.type == "movie" ? .movies : tags.type == "series" ? .shows : .home
        return Binding(
            get: { value },
            set: { category in
                tags.type = category == .movies ? "movie" : category == .shows ? "series" : nil
                apply(tags)
            })
    }

    private func apply(_ selection: SearchFilters) {
        query = selection.genres.isEmpty && selection.languages.isEmpty ? "" : selection.query
        submitted = term
        filters = query.isEmpty ? nil : selection
        if query.isEmpty { decade = selection.years }
    }

    private func load(_ next: Cursor?) async {
        busy = true
        let search = term
        var params = ["q": search]
        params["cursor"] = next?.value
        do {
            let found: Matches = try await Service.fetch(
                Service.api(next == nil ? "search" : "search-page", params))
            guard !Task.isCancelled, termShown == search, next?.value == cursor?.value else { return }
            if next == nil {
                filters = found.tags
                if filters != nil { scope = .home }
                heading = found.genre?.title
                person = found.person
                if let genre = found.genre {
                    results = genre.results.unique
                    let ids = Set(results.map(\.id))
                    named = found.results.unique.filter { !ids.contains($0.id) }
                } else {
                    results = ((found.person?.titles ?? []) + found.all).unique
                }
            } else {
                results = (results + found.all).unique
            }
            cursor = found.nextCursor
            error = false
            if next == nil, submitted == search { rememberSearch() }
        } catch {
            guard !Task.isCancelled, termShown == search else { return }
            if next == nil {
                results = (store.library.recent + store.all).unique.filter {
                    $0.name.localizedStandardContains(search)
                        || $0.genres?.contains(where: { $0.caseInsensitiveCompare(search) == .orderedSame })
                            == true
                }
            }
            self.error = true
        }
        busy = false
    }
}

private struct Explore: View {
    @Binding var decade: SearchFilters.Years?
    let apply: (SearchFilters) -> Void
    @Environment(Store.self) private var store
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.accessibilityReduceMotion) private var reduce

    private func columns(regular: Int) -> [GridItem] {
        let count =
            typeSize.isAccessibilitySize
            ? (width == .regular ? 2 : 1) : (width == .regular ? regular : 2)
        return Array(repeating: GridItem(.flexible(), spacing: 12), count: count)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Browse by genre").font(.title2.bold())
                Spacer()
                if let decade {
                    Button(decade.label, systemImage: "xmark") { self.decade = nil }.buttonStyle(.glass)
                        .accessibilityLabel("Clear decade")
                }
            }.padding(.horizontal, 20)
            LazyVGrid(columns: columns(regular: 4), spacing: 12) {
                ForEach(SearchFilters.tiles, id: \.name) { tile in
                    Button {
                        apply(SearchFilters(genres: [tile.name], years: decade))
                    } label: {
                        GenreTile(title: tile.name, artwork: tile.art, color: tile.tint)
                    }.buttonStyle(PressedTile()).accessibilityLabel(tile.name)
                }
            }.padding(.horizontal, 20)
        }
        VStack(alignment: .leading, spacing: 12) {
            Text("Languages").font(.title2.bold())
            LazyVGrid(columns: columns(regular: 3), spacing: 12) {
                ForEach(SearchFilters.languagesOffered, id: \.0) { code, script in
                    let name = SearchFilters.language(code)
                    Button {
                        apply(SearchFilters(languages: [code], years: decade))
                    } label: {
                        VStack(alignment: .leading, spacing: 8) {
                            Text(script).font(.title2.bold())
                            Text(name).font(.subheadline).foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                        .background(.white.opacity(0.085)).cardShape(16)
                    }.buttonStyle(PressedTile()).accessibilityLabel(name)
                }
            }
        }.padding(.horizontal, 20)
        VStack(alignment: .leading, spacing: 8) {
            Text("Decades").font(.title2.bold()).padding(.horizontal, 20)
            ScrollView(.horizontal) {
                GlassEffectContainer(spacing: 6) {
                    HStack(spacing: 8) {
                        ForEach(SearchFilters.decades, id: \.self) { start in
                            let span = SearchFilters.Years(from: start, to: start + 9)
                            Button(span.label) {
                                withAnimation(reduce ? nil : .snappy) { decade = decade == span ? nil : span }
                            }.buttonStyle(.glass).tint(decade == span ? .blue : nil)
                                .accessibilityAddTraits(decade == span ? .isSelected : [])
                        }
                    }.controlSize(.large)
                }.padding(.horizontal, 20).padding(.vertical, 4)
            }.scrollIndicators(.hidden)
            if let decade {
                Text("Choose a genre or language to explore the \(decade.label).")
                    .font(.subheadline).foregroundStyle(.secondary).padding(.horizontal, 20)
            }
        }
        if !store.browse.trending.isEmpty {
            Rail(title: "Trending this week", items: store.browse.trending, style: .ranked)
        }
    }
}

private struct GenreTile: View {
    let title: String
    let artwork: String
    let color: Color
    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Art(sources: ["https://images.metahub.space/background/medium/\(artwork)/img"], resolution: 600) {
                color.opacity(0.5)
            }
            LinearGradient(
                colors: [.clear, color.opacity(0.14), color.opacity(0.72)],
                startPoint: .topTrailing, endPoint: .bottomLeading)
            LinearGradient(colors: [.clear, .black.opacity(0.62)], startPoint: .center, endPoint: .bottom)
            Text(title).font(.headline.bold()).lineLimit(2).minimumScaleFactor(0.75)
                .shadow(radius: 4).padding(12)
        }.aspectRatio(1.68, contentMode: .fit).cardShape(16)
    }
}

private struct SearchHighlight: View {
    let film: Film
    @Namespace private var zoom
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.accessibilityReduceMotion) private var reduce
    private nonisolated static let inset: CGFloat = 14

    // Keep the whole image tappable except for the circular save control.
    private struct LinkRegion: Shape {
        var layoutDirectionBehavior: LayoutDirectionBehavior { .mirrors }
        func path(in rect: CGRect) -> Path {
            let side = Bookmark.diameter
            let content = rect.insetBy(dx: SearchHighlight.inset, dy: SearchHighlight.inset)
            var path = Path(rect)
            path.addEllipse(
                in: CGRect(x: content.maxX - side, y: content.maxY - side, width: side, height: side))
            return path
        }
    }

    var body: some View {
        NavigationLink {
            Details(film: film).cardZoom(from: film.id, in: zoom, reduceMotion: reduce)
        } label: {
            ZStack {
                Art(sources: film.artSources, resolution: 1280) { Color(white: 0.1) }
                LinearGradient(colors: [.clear, .black.opacity(0.84)], startPoint: .top, endPoint: .bottom)
            }
            .aspectRatio(width == .regular ? 2.35 : 1.7, contentMode: .fit)
            .overlay(alignment: .bottomLeading) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(film.name).font(.title.bold()).lineLimit(2).minimumScaleFactor(0.7)
                    Text(film.label).font(.subheadline).foregroundStyle(.white.opacity(0.8))
                }.padding(18).padding(.trailing, Bookmark.diameter + Self.inset)
            }
            .cardShape(22)
            .contentShape(.interaction, LinkRegion(), eoFill: true)
            .matchedTransitionSource(id: film.id, in: zoom)
        }
        .buttonStyle(PressedTile()).accessibilityLabel(film.name)
        .contextMenu {
            LibraryActions(film: film)
            ShareLink(item: film.route)
        }
        .overlay(alignment: .bottomTrailing) { Bookmark(film: film).padding(Self.inset) }
        .frame(maxWidth: width == .regular ? .infinity : 640)
    }
}
