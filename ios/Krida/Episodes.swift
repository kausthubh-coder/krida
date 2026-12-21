import SwiftUI

struct EpisodeShelf: View {
    let film: Film
    let episodes: [Episode]
    let runtime: String?
    @State private var season: Int?
    @State private var selection: Episode?
    @State private var pending: Episode?
    @Namespace private var zoom
    @Environment(Store.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        let choices = Set(episodes.compactMap(\.season)).sorted()
        let shown = season ?? choices.first ?? 1
        let current = episodes.filter { $0.season == shown }
        HorizontalShelf(title: "Season \(shown)", ids: current.map(\.id), oneAtATime: true) {
            HStack(spacing: 4) {
                if choices.count > 1 {
                    Menu {
                        Picker(
                            "Season",
                            selection: Binding(
                                get: { shown },
                                set: { new in withAnimation(reduce ? nil : .snappy) { season = new } })
                        ) {
                            ForEach(choices, id: \.self) { number in Text("Season \(number)").tag(number) }
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Text("Season \(shown)")
                            Image(systemName: "chevron.down").font(.subheadline.bold()).foregroundStyle(
                                .secondary)
                        }
                    }.tint(.white).accessibilityLabel("Season \(shown)")
                } else {
                    Text("Season \(shown)")
                }
            }.font(.title3.weight(.semibold))
        } tiles: {
            ForEach(current) { item in
                Button {
                    selection = item
                } label: {
                    EpisodeCard(film: film, item: item, runtime: runtime)
                        .matchedTransitionSource(id: item.id, in: zoom)
                }.buttonStyle(PressedTile())
                    .containerRelativeFrame(.horizontal) { width, _ in min(310, width * 0.695) }
                    .accessibilityIdentifier("Episode.\(item.id)")
            }
        }
        .id(shown)
        .transition(.opacity)
        .sheet(item: $selection, onDismiss: openSelectedEpisode) { episode in
            EpisodeSheet(film: film, item: episode, pending: $pending)
                .presentationDetents([.fraction(0.74), .large])
                .cardZoom(from: episode.id, in: zoom, reduceMotion: reduce)
        }
    }

    private func openSelectedEpisode() {
        guard let pending else { return }
        self.pending = nil
        store.site = Destination(film.route, episode: pending, artwork: film)
    }
}

private struct EpisodeCard: View {
    let film: Film
    let item: Episode
    let runtime: String?
    @State private var tone = Color(white: 0.11)
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Art(sources: [item.thumbnail] + film.artSources, onImage: { tone = $0.backdropColor }) { tone }
                .aspectRatio(16 / 9, contentMode: .fit)
                .overlay(alignment: .bottom) {
                    LinearGradient(colors: [.clear, tone], startPoint: .top, endPoint: .bottom).frame(
                        height: 32)
                }
            VStack(alignment: .leading, spacing: 4) {
                Text("EPISODE \(item.episode ?? 1)").font(.caption2.weight(.semibold)).foregroundStyle(
                    .secondary)
                Text(item.displayName).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(item.summary ?? film.name)
                    .font(.footnote).foregroundStyle(.secondary).lineLimit(3, reservesSpace: true)
                HStack {
                    Label(item.runtime ?? runtime ?? item.id, systemImage: "play.fill").font(
                        .caption.weight(.medium))
                    Spacer()
                    Image(systemName: "ellipsis").font(.subheadline.bold()).accessibilityHidden(true)
                }.foregroundStyle(.secondary).padding(.top, 5)
            }.padding(.horizontal, 12).padding(.bottom, 12)
        }.background(tone).cardShape(13)
            .multilineTextAlignment(.leading)
    }
}

private struct EpisodeSheet: View {
    let film: Film
    let item: Episode
    @Binding var pending: Episode?
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 15) {
                    Art(sources: [item.thumbnail] + film.artSources) { Color(white: 0.1) }
                        .aspectRatio(16 / 9, contentMode: .fit)
                    VStack(alignment: .leading, spacing: 12) {
                        Text("\(film.name) · \(item.id)").font(.subheadline.weight(.medium)).foregroundStyle(
                            .secondary)
                        Text(item.displayName).font(.title.bold())
                        if let summary = item.summary { Text(summary).font(.body).lineSpacing(3) }
                        Button {
                            pending = item
                            dismiss()
                        } label: {
                            PrimaryLabel(text: "Show in Krida", symbol: "tv", width: 218)
                        }.buttonStyle(PressedTile()).frame(maxWidth: .infinity).padding(.vertical, 6)
                    }.padding(.horizontal, 20)
                }.padding(.bottom, 30)
            }.ignoresSafeArea(edges: .top)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("Close", systemImage: "xmark") { dismiss() }.tint(.white) }
        }
    }
}
