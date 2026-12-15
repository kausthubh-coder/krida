import SwiftUI

enum Service {
    static let origin: URL = {
        #if DEBUG
            let args = ProcessInfo.processInfo.arguments
            if let i = args.firstIndex(of: "-qaPort"), args.indices.contains(i + 1),
                let port = UInt16(args[i + 1])
            {
                return URL(string: "http://127.0.0.1:\(port)")!
            }
        #endif
        return URL(string: "https://krida-tv.vercel.app")!
    }()
    static func fetch<T: Decodable>(_ url: URL, automatic: Bool = false) async throws -> T {
        var request = URLRequest(url: url, timeoutInterval: automatic ? 8 : 25)
        if automatic {
            request.allowsCellularAccess = false
            request.allowsConstrainedNetworkAccess = false
            request.allowsExpensiveNetworkAccess = false
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return try JSONDecoder().decode(T.self, from: data)
    }
    static func api(_ endpoint: String, _ parameters: [String: String] = [:]) -> URL {
        let url = origin.appending(path: "api/" + endpoint)
        return parameters.isEmpty
            ? url : url.appending(queryItems: parameters.map { URLQueryItem(name: $0.key, value: $0.value) })
    }
}

struct Film: Codable, Identifiable, Hashable {
    let id, type, name: String
    let poster, background, logo, year, description, overview, trailer: String?
    let genres: [String]?
    let rating: Double?
    var anime: Bool { id.hasPrefix("kitsu:") }
    var kind: String { anime ? "Anime" : type == "movie" ? "Movie" : "Series" }
    var route: URL {
        Service.origin.appending(component: "title").appending(component: type).appending(component: id)
    }
    var metaURL: URL {
        let root = anime ? "https://anime-kitsu.strem.fun" : "https://v3-cinemeta.strem.io"
        return URL(string: root)!.appending(path: "meta").appending(component: type).appending(
            component: id + ".json")
    }
    func art(_ key: String) -> String? {
        guard id.hasPrefix("tt") else { return nil }
        return "https://images.metahub.space/\(key)/medium/\(id)/img"
    }
    var mediaLabel: String {
        anime ? "Anime" : type == "movie" ? "Movie" : "TV Show"
    }
    func displayGenres(_ info: Metadata.Info?) -> [String] {
        if let genres, !genres.isEmpty { return genres }
        return info?.genres ?? []
    }
    var artSources: [String?] { [background, art("background"), poster] }
    var label: String { [year.map { String($0.prefix(4)) }, kind].compactMap { $0 }.joined(separator: " · ") }
}
struct Shelf: Decodable, Identifiable {
    let key, title: String
    let items: [Film]
    var id: String { key }
}
struct Catalog: Decodable {
    let rows: [Shelf]

    static func read(data: Data? = nil, cache: URL) async throws -> BrowseCatalog {
        let bytes = try data ?? Data(contentsOf: cache)
        let rows = try JSONDecoder().decode(Self.self, from: bytes).rows.filter { !$0.items.isEmpty }
        guard !rows.isEmpty else { throw URLError(.zeroByteResource) }
        try Task.checkCancellation()
        if data != nil { try? bytes.write(to: cache, options: .atomic) }
        return BrowseCatalog(rows: rows)
    }
}
struct Cursor: Decodable {
    let movie, tv, multi: Int?
    var value: String { [movie, tv, multi].map { $0.map(String.init) ?? "-" }.joined(separator: ",") }
}
struct Matches: Decodable {
    struct Group: Decodable { let results: [Film]; let title: String? }
    struct Person: Decodable {
        let name: String
        let role, photo: String?
        let titles: [Film]
    }
    let results: [Film]
    let anime: [Film]?
    let genre: Group?
    let tags: SearchFilters?
    let person: Person?
    let nextCursor: Cursor?
    var all: [Film] { (results + (genre?.results ?? []) + (anime ?? []) + (person?.titles ?? [])).unique }
}
struct Metadata: Decodable {
    struct Info: Decodable {
        struct Clip: Decodable { let source: String? }
        let description, runtime, background, logo, country, released, releaseInfo: String?
        let videos: [Episode]?
        let writer: [String]?
        var episodes: [Episode] {
            (videos ?? []).filter { ($0.season ?? 0) > 0 && ($0.episode ?? 0) > 0 }
                .sorted { ($0.season ?? 0, $0.episode ?? 0) < ($1.season ?? 0, $1.episode ?? 0) }
        }
        let cast, genres, director: [String]?
        let trailers: [Clip]?
    }
    let meta: Info
}
struct Episode: Decodable, Identifiable {
    let name, title, thumbnail, overview, description, released, runtime: String?
    let season, episode: Int?
    var id: String { "S\(season ?? 1) E\(episode ?? 1)" }
    var displayName: String { name ?? title ?? "Episode \(episode ?? 1)" }
    var summary: String? { overview ?? description }
}

struct CreditPage: Decodable {
    struct CreditGroup: Decodable {
        let title: String
        let titles: [Film]
    }
    let name, role: String
    let photo, bio, born, place: String?
    let groups: [CreditGroup]
}

struct Trailer: Decodable {
    struct File: Decodable {
        let url: URL
        let height: Int
    }
    let files: [File]
}
extension Array where Element == Film {
    var unique: [Film] {
        var seen = Set<String>()
        return filter { seen.insert($0.id).inserted }
    }
}

struct Destination: Identifiable {
    let id = UUID()
    let url: URL
    let episode: Episode?
    let source: Namespace.ID?
    let artwork: Film?
    let showParty: Bool
    init(
        _ url: URL, episode: Episode? = nil, source: Namespace.ID? = nil, artwork: Film? = nil,
        showParty: Bool = false
    ) {
        self.url = url
        self.episode = episode
        self.source = source
        self.artwork = artwork
        self.showParty = showParty
    }
    init(_ path: String) { self.init(Service.origin.appending(path: path)) }
}

@Observable @MainActor final class Store {
    let library = DeviceLibrary(defaults: DeviceLibrary.storage)
    var site: Destination?
    private(set) var browse = BrowseCatalog()
    var failed = false
    var loading = false
    var saved: [Film] { library.films(in: .plan) }
    var all: [Film] { browse.all }
    func refresh() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        let file = URL.cachesDirectory.appending(path: "catalog-\(Service.origin.port ?? 443).json")
        if all.isEmpty, let cached = try? await Catalog.read(cache: file) { browse = cached }
        do {
            let (data, response) = try await URLSession.shared.data(
                for: URLRequest(url: Service.api("rows"), timeoutInterval: 20))
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            browse = try await Catalog.read(data: data, cache: file)
            failed = false
        } catch { failed = !Task.isCancelled }
    }
}

extension Color { static let page = Color.black }
extension View {
    func canvas() -> some View { background(Color.page.ignoresSafeArea()) }
}
