import SwiftUI

struct Library: View {
    @Environment(Store.self) private var store
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Namespace private var zoom

    var body: some View {
        let library = store.library
        let count = (width == .regular ? 4 : 2) / (typeSize.isAccessibilitySize ? 2 : 1)
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 24) {
                LazyVGrid(
                    columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: count), spacing: 12
                ) {
                    ForEach(SavedSection.allCases, id: \.self) { section in
                        NavigationLink {
                            SavedCollection(section: section)
                                .cardZoom(from: section.rawValue, in: zoom, reduceMotion: reduce)
                        } label: {
                            CollectionTile(section: section, films: library.films(in: section))
                                .matchedTransitionSource(id: section.rawValue, in: zoom)
                        }.buttonStyle(PressedTile()).accessibilityLabel(section.rawValue)
                            .accessibilityValue("\(library.films(in: section).count) titles")
                    }
                }.padding(.horizontal, 20)
                VStack(spacing: 0) {
                    SiteButton(url: Service.origin.appending(path: "library")) {
                        row("Krida Library", "icloud", subtitle: "Synced lists, ratings and history")
                    }.accessibilityLabel("Krida library, Continue watching, lists and ratings")
                    Divider().padding(.leading, 54)
                    SiteButton(url: Service.origin.appending(path: "files")) {
                        row("My Files", "folder")
                    }
                }
                .buttonStyle(.plain).background(.white.opacity(0.075), in: .rect(cornerRadius: 22))
                .padding(.horizontal, 20)
                if !library.recent.isEmpty {
                    Rail(title: "Recently Added", items: library.recent)
                } else {
                    Text("Tap + to save on this device. Press and hold a title to change its watch status.")
                        .font(.subheadline).foregroundStyle(.secondary).padding(.horizontal, 24)
                }
            }.padding(.top, 16).padding(.bottom, 32)
        }
        .toolbar(.hidden, for: .navigationBar)
        .canvas()
    }

    private func row(_ title: String, _ icon: String, subtitle: String? = nil) -> some View {
        HStack(spacing: 14) {
            Image(systemName: icon).font(.title3).frame(width: 24)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.headline)
                if let subtitle { Text(subtitle).font(.footnote).foregroundStyle(.secondary) }
            }
            Spacer()
            Image(systemName: "chevron.right").font(.footnote.bold()).foregroundStyle(.tertiary)
        }.padding(16).contentShape(.rect)
    }
}

private struct CollectionTile: View {
    let section: SavedSection
    let films: [Film]
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ZStack {
                ForEach(0..<3) { index in
                    let offset = CGFloat(index - 1)
                    let position = [1, 0, 2][index]
                    Group {
                        if films.indices.contains(position) {
                            Poster(film: films[position])
                        } else {
                            RoundedRectangle(cornerRadius: 11)
                                .fill(section.color.gradient.opacity(index == 1 ? 0.82 : 0.24))
                                .overlay {
                                    if index == 1 {
                                        Image(systemName: section.icon).font(
                                            .system(size: 26, weight: .semibold))
                                    }
                                }.cardShape(11)
                        }
                    }
                    .frame(width: 51, height: 76)
                    .shadow(color: .black.opacity(0.28), radius: 5, y: 4)
                    .rotationEffect(.degrees(offset * 13))
                    .offset(x: offset * 27, y: abs(offset) * 5)
                    .zIndex(index == 1 ? 1 : 0)
                }
            }
            .frame(maxWidth: .infinity).frame(height: 102)
            .accessibilityHidden(true)
            Text(section.rawValue).font(.headline).lineLimit(2).minimumScaleFactor(0.8)
            Text(films.count == 1 ? "1 title" : "\(films.count) titles")
                .font(.subheadline).foregroundStyle(.secondary)
                .contentTransition(.numericText())
        }
        .padding(.horizontal, 14).padding(.top, 9).padding(.bottom, 15)
        .background {
            LinearGradient(
                colors: [section.color.opacity(0.24), .white.opacity(0.065)],
                startPoint: .topLeading, endPoint: .bottomTrailing)
        }
        .cardShape(22)
        .animation(reduce ? nil : .snappy, value: films.count)
    }
}

struct SavedCollection: View {
    let section: SavedSection
    @Environment(Store.self) private var store
    @State private var sort = Sort.recent
    @State private var kind: BrowseSection = .home
    @State private var query = ""
    private enum Sort: String, CaseIterable {
        case recent = "Recently Added"
        case title = "Title"
        case released = "Release Year"
    }

    var body: some View {
        let films = store.library.films(in: section)
        let matches = films.filter {
            kind.contains($0) && (query.isEmpty || $0.name.localizedStandardContains(query))
        }
        let sorted =
            switch sort {
            case .recent: matches
            case .title: matches.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            case .released: matches.sorted { ($0.year ?? "") > ($1.year ?? "") }
            }
        Group {
            if films.isEmpty {
                ContentUnavailableView(
                    "No titles yet", systemImage: section.icon,
                    description: Text("Press and hold a title and choose “\(section.rawValue)” to add it here.")
                )
            } else {
                ScrollView {
                    MediaPicker(selection: $kind)
                    if sorted.isEmpty {
                        ContentUnavailableView {
                            Label("No matches", systemImage: "magnifyingglass")
                        } actions: {
                            Button("Clear filters") {
                                query = ""
                                kind = .home
                            }.buttonStyle(.glass)
                        }
                    } else {
                        GridPage(items: sorted).padding(.vertical)
                    }
                }
                .searchable(text: $query, prompt: "Filter titles")
                .toolbar {
                    Menu("Sort By", systemImage: "arrow.up.arrow.down") {
                        Picker("Sort By", selection: $sort) {
                            ForEach(Sort.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                        }
                    }
                }
            }
        }
        .navigationTitle(section.rawValue).navigationBarTitleDisplayMode(.inline)
        .canvas()
    }
}

struct MediaPicker: View {
    @Binding var selection: BrowseSection
    var includeAnime = true
    var body: some View {
        Picker("Browse", selection: $selection) {
            ForEach(BrowseSection.allCases.filter { includeAnime || $0 != .anime }, id: \.self) { category in
                Text(category == .home ? "All" : category.rawValue).tag(category)
            }
        }
        .pickerStyle(.segmented)
        .frame(maxWidth: 520).padding(.horizontal, 20)
        .frame(maxWidth: .infinity)
        .sensoryFeedback(.selection, trigger: selection)
    }
}

#Preview("Collections") {
    NavigationStack { Library() }.environment(Store()).preferredColorScheme(.dark)
}
