import SwiftUI

// The service parses typed tags. Editing them here writes a normal query, so
// the field, a recent search, and a shared search link all agree.
struct SearchFilters: Decodable, Equatable {
    struct Years: Decodable, Equatable {
        let from, to: Int
        var label: String {
            if from == to { return String(from) }
            return from.isMultiple(of: 10) && to == from + 9 ? "\(from)s" : "\(from)-\(to)"
        }
    }

    var languages: [String] = []
    var genres: [String] = []
    var years: Years?
    var sort, type: String?
    var rating: Int?

    static let languagesOffered = [
        ("te", "తెలుగు"), ("hi", "हिन्दी"), ("ta", "தமிழ்"),
        ("ml", "മലയാളം"), ("ko", "한국어"), ("ja", "日本語"),
    ]
    static let languagesAll =
        languagesOffered.map(\.0) + [
            "kn", "bn", "mr", "pa", "en", "es", "fr", "de", "it", "pt", "zh", "cn", "tr", "th",
        ]
    static func language(_ code: String) -> String {
        if code == "cn" { return "Cantonese" }
        return Locale(identifier: "en").localizedString(forLanguageCode: code) ?? code
    }
    static let decades = [2020, 2010, 2000, 1990, 1980]
    static let tiles: [(name: String, art: String, tint: Color)] = [
        ("Action", "tt0468569", .blue), ("Comedy", "tt0386676", .orange),
        ("Horror", "tt7784604", .red), ("Sci-Fi", "tt0816692", .indigo),
        ("Romance", "tt5311514", .pink), ("Thriller", "tt6751668", .teal),
        ("Crime", "tt0903747", .brown), ("Fantasy", "tt0944947", .purple),
        ("Anime", "tt2560140", .orange), ("Drama", "tt7660850", .cyan),
        ("Mystery", "tt5753856", .mint), ("Documentary", "tt5491994", .blue),
    ]
    static let allGenres = tiles.map(\.name) + ["Animation", "Family", "Adventure", "War", "Western"]

    var query: String {
        let words = [sort, years?.label].compactMap { $0 } + languages.map(Self.language) + genres
        let kind = type.map { $0 == "movie" ? "movies" : "shows" }
        return (words + [kind, rating.map { "rated \($0)+" }].compactMap { $0 }).joined(separator: " ")
    }

    mutating func toggle(_ key: WritableKeyPath<Self, [String]>, _ item: String) {
        if self[keyPath: key].contains(item) {
            self[keyPath: key].removeAll { $0 == item }
        } else {
            self[keyPath: key].append(item)
        }
    }
}

struct FilterBar: View {
    let filters: SearchFilters
    let apply: (SearchFilters) -> Void

    private func change(_ edit: (inout SearchFilters) -> Void) {
        var next = filters
        edit(&next)
        apply(next)
    }

    var body: some View {
        ScrollView(.horizontal) {
            GlassEffectContainer(spacing: 6) {
                HStack(spacing: 8) {
                    choices("Genre", key: \.genres, options: SearchFilters.allGenres) { $0 }
                    choices(
                        "Language", key: \.languages, options: SearchFilters.languagesAll,
                        name: SearchFilters.language)
                    Menu {
                        Button("Any decade") { change { $0.years = nil } }
                        ForEach(SearchFilters.decades, id: \.self) { year in
                            let span = SearchFilters.Years(from: year, to: year + 9)
                            Button(span.label) { change { $0.years = span } }
                        }
                    } label: {
                        chip(filters.years?.label ?? "Decade")
                    }
                    Menu {
                        Button("Any rating") { change { $0.rating = nil } }
                        ForEach([6, 7, 8], id: \.self) { rating in
                            Button("\(rating) and up") { change { $0.rating = rating } }
                        }
                    } label: {
                        chip(filters.rating.map { "★ \($0)+" } ?? "Rating")
                    }
                    Menu {
                        Button("Popular") { change { $0.sort = nil } }
                        Button("Highest rated") { change { $0.sort = "best" } }
                        Button("New releases") { change { $0.sort = "new" } }
                    } label: {
                        chip(filters.sort?.capitalized ?? "Sort")
                    }
                }.buttonStyle(.glass).controlSize(.large)
            }.padding(.horizontal, 20).padding(.vertical, 4)
        }.scrollIndicators(.hidden)
    }

    private func choices(
        _ title: String, key: WritableKeyPath<SearchFilters, [String]>,
        options: [String], name: @escaping (String) -> String
    ) -> some View {
        let selected = filters[keyPath: key]
        return Menu {
            ForEach(options, id: \.self) { option in
                Button {
                    change { $0.toggle(key, option) }
                } label: {
                    if selected.contains(option) {
                        Label(name(option), systemImage: "checkmark")
                    } else {
                        Text(name(option))
                    }
                }
            }
        } label: {
            chip(selected.isEmpty ? title : selected.map(name).joined(separator: " + "))
        }.accessibilityLabel(title).accessibilityValue(selected.map(name).joined(separator: ", "))
    }

    private func chip(_ title: String) -> some View {
        HStack(spacing: 6) {
            Text(title).font(.subheadline.weight(.medium))
            Image(systemName: "chevron.down").font(.caption2.bold())
        }
    }
}
