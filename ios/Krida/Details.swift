import AVKit
import SwiftUI

struct Details: View {
    let film: Film
    @Environment(Store.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.verticalSizeClass) private var vertical
    @State private var meta: Metadata.Info?
    @State private var showInfo = false
    @State private var showTrailer = false
    @State private var scrolled = false
    @State private var related: [Film] = []
    @State private var episodes: [Episode] = []
    @State private var overview: String?
    @Namespace private var motion
    private var synopsis: String? { overview ?? film.overview ?? film.description ?? meta?.description }
    private var youtube: String? { film.trailer ?? meta?.trailers?.first?.source }
    private var hasTrailer: Bool { film.id.hasPrefix("tt") || youtube != nil }

    var body: some View {
        GeometryReader { bounds in
            let screen = bounds.size.height + bounds.safeAreaInsets.top + bounds.safeAreaInsets.bottom
            let wide = bounds.size.width > 680 || vertical == .compact
            let height =
                vertical == .compact ? screen : (wide ? min(740, screen * 0.80) : max(488, screen * 0.727))
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 24) {
                    DetailHeader(
                        film: film, metadata: meta, description: synopsis, height: height, wide: wide,
                        showInfo: $showInfo
                    )
                    .padding(.bottom, -8)
                    if !episodes.isEmpty {
                        EpisodeShelf(film: film, episodes: episodes, runtime: meta?.formattedRuntime)
                    }
                    if hasTrailer {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Trailers").font(.title3.weight(.semibold))
                            Button {
                                showTrailer = true
                            } label: {
                                TrailerTile(film: film)
                                    .matchedTransitionSource(id: "trailer", in: motion)
                            }
                            .buttonStyle(PressedTile()).accessibilityLabel("Trailer")
                        }.padding(.horizontal, 20)
                    }
                    if !related.isEmpty { Rail(title: "Related", items: related) }
                    if let meta { Credits(film: film, info: meta) }
                    if let synopsis {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("About").font(.title3.weight(.semibold))
                            Button {
                                showInfo = true
                            } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(film.name).font(.headline)
                                    Text(synopsis).foregroundStyle(.secondary).font(.subheadline).lineLimit(4)
                                }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
                                    .background(Color(white: 0.11), in: .rect(cornerRadius: 16))
                            }.buttonStyle(PressedTile()).multilineTextAlignment(.leading)
                        }.padding(.horizontal, 20)
                    }
                    Information(film: film, meta: meta).padding(.horizontal, 20)
                }.padding(.bottom, 34)
            }
            .scrollIndicators(.hidden)
            .onScrollGeometryChange(for: Bool.self) { geo in
                geo.contentOffset.y + geo.contentInsets.top > height * 0.61
            } action: { _, value in
                scrolled = value
            }
            .scrollEdgeEffectHidden(!scrolled, for: .top)
            .ignoresSafeArea(edges: .top)
        }
        .canvas()
        .navigationBarTitleDisplayMode(.inline)
        .navigationTitle("")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    LibraryActions(film: film)
                    if hasTrailer { Button("Play Trailer", systemImage: "play.rectangle") { showTrailer = true } }
                    Button("About", systemImage: "info.circle") { showInfo = true }
                } label: {
                    Label("More", systemImage: "ellipsis")
                }.tint(.white)
            }
            ToolbarItem(placement: .topBarTrailing) { ShareLink(item: film.route).tint(.white) }
        }
        .toolbarColorScheme(.dark, for: .navigationBar)
        .sheet(isPresented: $showInfo) {
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: 22) {
                        Text(film.name).font(.title.bold())
                        if let synopsis { Text(synopsis).lineSpacing(4) }
                        Information(film: film, meta: meta)
                    }.padding(20).frame(maxWidth: .infinity, alignment: .leading)
                }
                .navigationTitle("About").navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("Close", systemImage: "xmark") { showInfo = false }.tint(.white) }
            }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
        }
        .fullScreenCover(isPresented: $showTrailer) {
            TrailerScreen(film: film, youtube: youtube)
                .cardZoom(from: "trailer", in: motion, reduceMotion: reduce)
        }
        .task(id: film.id) {
            let data: Metadata? = try? await Service.fetch(film.metaURL)
            guard !Task.isCancelled else { return }
            let info = data?.meta
            var tx = Transaction(animation: nil)
            tx.disablesAnimations = true
            withTransaction(tx) {
                meta = info
                episodes = info?.episodes ?? []
                let genres = Set(film.displayGenres(info))
                let matches = store.all.filter { $0.id != film.id && $0.kind == film.kind }
                related = Array(
                    matches.map { ($0, genres.intersection($0.genres ?? []).count) }
                        .sorted { $0.1 > $1.1 }.prefix(14).map { $0.0 })
            }
            // Some metadata providers send a shortened synopsis. Only replace it for an exact title ID.
            if synopsis == nil || synopsis?.hasSuffix("...") == true {
                let hit: Matches? = try? await Service.fetch(
                    Service.api("search", ["q": String(film.name.prefix(100))]))
                if let full = hit?.all.first(where: { $0.id == film.id })?.overview, !full.isEmpty,
                    !Task.isCancelled
                {
                    overview = full
                }
            }
        }
    }
}

private struct DetailHeader: View {
    let film: Film
    let metadata: Metadata.Info?
    let description: String?
    let height: CGFloat
    let wide: Bool
    @Binding var showInfo: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    @Environment(\.verticalSizeClass) private var vertical
    private var compact: Bool { vertical == .compact }

    private var watchControls: some View {
        GlassEffectContainer(spacing: 12) {
            HStack(spacing: 12) {
                SiteButton(url: film.route, artwork: film) {
                    PrimaryLabel(text: "Watch in Krida", symbol: "play.fill", width: 204)
                }.buttonStyle(PressedTile())
                Bookmark(film: film)
            }
        }.padding(.top, 4)
    }

    private var synopsis: some View {
        VStack(alignment: .leading, spacing: 9) {
            if let description {
                Button {
                    showInfo = true
                } label: {
                    let layout =
                        typeSize.isAccessibilitySize
                        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                        : AnyLayout(HStackLayout(alignment: .bottom, spacing: 5))
                    layout {
                        Text(description).lineLimit(typeSize.isAccessibilitySize ? 3 : 2).lineSpacing(1)
                            .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                        Text("MORE").font(.caption.bold()).padding(.horizontal, 7).padding(.vertical, 3)
                            .background(.white.opacity(0.12), in: .capsule).fixedSize()
                    }
                }.buttonStyle(.plain).accessibilityLabel("More about \(film.name)")
            }
            let facts =
                typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                : AnyLayout(HStackLayout(spacing: 8))
            facts {
                Text(
                    [
                        metadata?.formattedDate ?? film.year.map { String($0.prefix(4)) },
                        metadata?.formattedRuntime,
                    ].compactMap { $0 }.joined(separator: " · "))
                if let rating = film.rating {
                    Label(String(format: "%.1f", rating), systemImage: "star.fill")
                        .font(.footnote.weight(.semibold))
                }
            }.font(.footnote).lineLimit(typeSize.isAccessibilitySize ? 2 : 1).minimumScaleFactor(0.75)
        }.font(.subheadline).foregroundStyle(.white.opacity(0.79))
    }

    var body: some View {
        VStack(alignment: wide ? .leading : .center, spacing: compact ? 8 : 12) {
            TitleArt(film: film, metadata: metadata, leading: wide)
                .frame(maxWidth: wide ? 266 : 246).frame(height: compact ? 62 : 88)
                .accessibilityAddTraits(.isHeader)
            HStack(spacing: 7) {
                Text(
                    ([film.mediaLabel]
                        + Array(film.displayGenres(metadata).prefix(typeSize.isAccessibilitySize ? 1 : 2))).joined(
                            separator: " · ")
                )
                .lineLimit(typeSize.isAccessibilitySize ? 2 : 1).minimumScaleFactor(0.7)
                .multilineTextAlignment(wide ? .leading : .center)
                Image(systemName: "play.fill").font(.system(size: 10, weight: .semibold))
                    .padding(6).background(.black.opacity(0.72), in: .circle).accessibilityHidden(true)
            }.font(.subheadline).foregroundStyle(.white.opacity(0.94))
            if wide {
                synopsis
                watchControls
            } else {
                watchControls
                synopsis
            }
        }
        .frame(maxWidth: wide ? 430 : .infinity, alignment: wide ? .leading : .center)
        .padding(.horizontal, wide ? 32 : 20)
        .padding(.bottom, compact ? 82 : (wide ? 30 : 22)).padding(.top, compact ? 54 : 110)
        .frame(maxWidth: .infinity, minHeight: height, alignment: wide ? .bottomLeading : .bottom)
        .background {
            ZStack {
                Backdrop(film: film, metadata: metadata)
                if wide {
                    LinearGradient(
                        colors: [.black.opacity(0.68), .clear], startPoint: .bottomLeading, endPoint: .trailing)
                }
            }.backgroundExtensionEffect()
        }
    }
}

extension Metadata.Info {
    var formattedRuntime: String? {
        guard let runtime, runtime.hasSuffix(" min"), let minutes = Int(runtime.dropLast(4)), minutes >= 60 else {
            return runtime
        }
        return Duration.seconds(minutes * 60).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated))
    }
    var formattedDate: String? {
        guard let released else { return nil }
        let format = Date.ISO8601FormatStyle(includingFractionalSeconds: released.contains("."))
        guard let date = try? format.parse(released) else { return nil }
        // Provider release dates are calendar days encoded at midnight UTC.
        return date.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, timeZone: .gmt))

    }
}

private struct Information: View {
    let film: Film
    let meta: Metadata.Info?
    var body: some View {
        VStack(alignment: .leading, spacing: 13) {
            Text("Information").font(.title3.weight(.semibold))
            field("Released", meta?.formattedDate ?? film.year)
            field("Run Time", meta?.formattedRuntime)
            field("Genre", film.displayGenres(meta).joined(separator: ", "))
            field("Country of Origin", meta?.country)
            field("Director", meta?.director?.joined(separator: ", "))
            field("Writers", meta?.writer?.joined(separator: ", "))
        }
    }
    @ViewBuilder private func field(_ label: String, _ value: String?) -> some View {
        if let value, !value.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(.subheadline.weight(.medium))
                Text(value).font(.subheadline).foregroundStyle(.secondary)
            }.accessibilityElement(children: .combine)
        }
    }
}

private struct TrailerTile: View {
    let film: Film
    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Art(sources: film.artSources) { Color(white: 0.1) }
            LinearGradient(colors: [.clear, .black.opacity(0.88)], startPoint: .center, endPoint: .bottom)
            VStack(alignment: .leading, spacing: 6) {
                Text(film.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                Label("Trailer", systemImage: "play.fill").font(.caption.weight(.medium)).foregroundStyle(
                    .secondary)
            }.padding(12)
        }
        .aspectRatio(1.53, contentMode: .fit)
        .frame(maxWidth: 285).cardShape()
    }
}

struct TrailerScreen: View {
    let film: Film
    let youtube: String?
    @Environment(\.dismiss) var dismiss
    @State private var player: AVPlayer?
    @State private var failed = false
    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            Group {
                if failed {
                    ContentUnavailableView {
                        Label("Trailer unavailable", systemImage: "film")
                    } actions: {
                        if let youtube, !youtube.isEmpty {
                            Link(
                                "Watch on YouTube",
                                destination: URL(string: "https://www.youtube.com/watch")!.appending(queryItems: [
                                    .init(name: "v", value: youtube)
                                ])
                            ).buttonStyle(.glass)
                        }
                    }
                } else if let player {
                    VideoPlayer(player: player).onAppear { player.play() }
                } else {
                    ProgressView()
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
            Button("Close", systemImage: "xmark") { dismiss() }.labelStyle(.iconOnly).buttonStyle(.glass)
                .buttonBorderShape(.circle).tint(.white).controlSize(.large).padding()
        }
        .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemFailedToPlayToEndTime)) { event in
            if let item = event.object as? AVPlayerItem, item === player?.currentItem { failed = true }
        }
        .onDisappear { player?.pause() }
        .task {
            do {
                let asset = try await Trailer.asset(for: film.id, preview: false)
                player = AVPlayer(playerItem: AVPlayerItem(asset: asset))
            } catch { failed = true }
        }
    }
}
