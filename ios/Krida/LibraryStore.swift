import SwiftUI

enum SavedSection: String, CaseIterable, Codable {
    case plan = "Plan to watch"
    case watching = "Watching"
    case watched = "Watched"
    case hold = "On hold"

    var icon: String {
        switch self {
        case .plan: "bookmark.fill"
        case .watching: "play.fill"
        case .watched: "checkmark"
        case .hold: "pause.fill"
        }
    }

    var color: Color {
        switch self {
        case .plan: .indigo
        case .watching: .cyan
        case .watched: .mint
        case .hold: .orange
        }
    }
}

// Every local title has one status. Keep the previous bookmarks intact until
// the first edit, then read the versioned collection store on future launches.
@MainActor @Observable final class DeviceLibrary {
    private struct Entry: Codable {
        var film: Film
        var status: SavedSection
    }
    private static let key = "deviceLibrary.v1"
    private var entries: [Entry]
    private let defaults: UserDefaults

    static let storage: UserDefaults = {
        #if DEBUG
            let arguments = ProcessInfo.processInfo.arguments
            if arguments.contains("-isolatedLibrary"),
                let suite = UserDefaults(suiteName: "tv.krida.ios.libraryTests")
            {
                if arguments.contains("-resetTestLibrary") {
                    suite.removePersistentDomain(forName: "tv.krida.ios.libraryTests")
                }
                return suite
            }
        #endif
        return .standard
    }()

    init(defaults: UserDefaults) {
        self.defaults = defaults
        let decoder = JSONDecoder()
        if let data = defaults.data(forKey: Self.key),
            let saved = try? decoder.decode([Entry].self, from: data)
        {
            entries = saved
        } else {
            let data = defaults.data(forKey: "deviceBookmarks") ?? Data()
            let previous = (try? decoder.decode([Film].self, from: data)) ?? []
            entries = previous.unique.map { Entry(film: $0, status: .plan) }
        }
    }

    var recent: [Film] { entries.map(\.film) }

    func films(in section: SavedSection) -> [Film] {
        entries.compactMap { $0.status == section ? $0.film : nil }
    }

    func status(of film: Film) -> SavedSection? {
        entries.first { $0.film.id == film.id }?.status
    }

    func set(_ film: Film, to status: SavedSection?) {
        entries.removeAll { $0.film.id == film.id }
        if let status { entries.insert(Entry(film: film, status: status), at: 0) }
        if let data = try? JSONEncoder().encode(entries) {
            defaults.set(data, forKey: Self.key)
            defaults.removeObject(forKey: "deviceBookmarks")
        }
    }
}

struct LibraryActions: View {
    let film: Film
    @Environment(Store.self) private var store
    var body: some View {
        let library = store.library
        let current = library.status(of: film)
        Section("On this device") {
            ForEach(SavedSection.allCases, id: \.self) { status in
                Button {
                    library.set(film, to: status)
                } label: {
                    Label(
                        status.rawValue, systemImage: status == current ? "checkmark.circle.fill" : status.icon)
                }.disabled(status == current)
            }
            if current != nil {
                Button("Remove from Library", systemImage: "trash", role: .destructive) {
                    library.set(film, to: nil)
                }
            }
        }
    }
}
