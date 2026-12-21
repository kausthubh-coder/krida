import SwiftUI

// A subdued version of the artwork color lets the image run into the synopsis
// without a hard horizontal seam. Use a single pixel rather than a bitmap copy.
extension UIImage {
    var backdropColor: Color {
        guard let raw = cgImage else { return .black }
        var pixel = [UInt8](repeating: 0, count: 4)
        let rgb = CGColorSpaceCreateDeviceRGB()
        guard
            let context = CGContext(
                data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: rgb,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return .black }
        context.interpolationQuality = .medium
        context.draw(raw, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        let values = pixel.prefix(3).map { 0.03 + Double($0) / 255 * 0.29 }
        return Color(red: values[0], green: values[1], blue: values[2])
    }
}

struct Backdrop: View {
    let film: Film
    var metadata: Metadata.Info? = nil
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorSchemeContrast) private var contrast
    var preview = false
    var leadingFade = false
    @State private var tone: Color = .black
    var body: some View {
        ZStack {
            tone
            Art(
                sources: [film.background, film.art("background"), metadata?.background, film.poster],
                resolution: 1920, onImage: { tone = $0.backdropColor }
            ) {
                Rectangle().fill(.white.opacity(0.07))
            }
            .overlay {
                if preview { MotionArtwork(id: film.id).transition(.opacity) }
            }
            .animation(reduce ? nil : .easeOut(duration: 0.28), value: preview)
            .visualEffect { [reduce] photo, geo in
                let y = reduce ? CGFloat.zero : geo.frame(in: .scrollView(axis: .vertical)).minY
                let stretch = max(0, y) / max(1, geo.size.height)
                return photo.scaleEffect(1 + stretch, anchor: .bottom)
                    .offset(y: max(0, -y) * 0.22)
            }
            .mask {
                LinearGradient(
                    stops: [
                        .init(color: .black, location: 0.38),
                        .init(color: .black.opacity(0.88), location: 0.53),
                        .init(color: .black.opacity(0.18), location: 0.84), .init(color: .clear, location: 1),
                    ], startPoint: leadingFade ? .trailing : .top, endPoint: leadingFade ? .leading : .bottom)
            }
            LinearGradient(
                stops: [
                    .init(color: .black.opacity(0.42), location: 0), .init(color: .clear, location: 0.28),
                    .init(color: .clear, location: 0.52), .init(color: .black.opacity(0.24), location: 0.88),
                ], startPoint: .top, endPoint: .bottom)
            if typeSize.isAccessibilitySize || contrast == .increased {
                LinearGradient(
                    colors: [.black.opacity(0.20), .black.opacity(0.64), .black.opacity(0.46)],
                    startPoint: .top,
                    endPoint: .bottom)
            }
        }
        .clipped()
        .accessibilityHidden(true)
    }
}

struct TitleArt: View {
    let film: Film
    var metadata: Metadata.Info? = nil
    var small = false
    var leading = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorSchemeContrast) private var contrast
    var body: some View {
        let useText = !small && (typeSize.isAccessibilitySize || contrast == .increased)
        Art(
            sources: useText ? [] : [film.logo, film.art("logo"), metadata?.logo],
            resolution: small ? 480 : 960,
            fit: true,
            fitAlignment: leading ? .bottomLeading : .bottom
        ) {
            Text(film.name).font(
                small
                    ? .headline
                    : typeSize.isAccessibilitySize ? .title2.weight(.heavy) : .system(size: 43, weight: .heavy)
            )
            .multilineTextAlignment(leading ? .leading : .center).frame(
                maxWidth: .infinity, alignment: leading ? .leading : .center
            ).lineLimit(small ? 2 : 3).minimumScaleFactor(0.48)
            .foregroundStyle(.white)
        }.shadow(color: .black.opacity(0.75), radius: 3, y: 1)
            .accessibilityElement(children: .ignore).accessibilityLabel(film.name)
    }
}

struct LandscapeCard: View {
    let film: Film
    var logo = true
    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Art(sources: film.artSources) { Color(white: 0.11) }
            if logo {
                LinearGradient(colors: [.clear, .black.opacity(0.51)], startPoint: .center, endPoint: .bottom)
                GeometryReader { geo in
                    TitleArt(film: film, small: true)
                        .frame(width: geo.size.width * 0.55, height: geo.size.height * 0.29)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                        .padding(.bottom, geo.size.height * 0.08)
                }
            }
        }.aspectRatio(16 / 9, contentMode: .fit)
            .cardShape().accessibilityLabel(film.name)
    }
}

struct Poster: View {
    let film: Film
    var rank: Int? = nil
    var body: some View {
        Art(sources: [film.poster, film.art("poster")], resolution: 620) {
            ZStack {
                Color(white: 0.11)
                Text(film.name).font(.subheadline.bold()).multilineTextAlignment(.center).padding(8)
            }
        }
        .aspectRatio(2 / 3, contentMode: .fit)
        .overlay(alignment: .topLeading) {
            if let rank {
                ZStack(alignment: .topLeading) {
                    LinearGradient(
                        colors: [.black.opacity(0.56), .clear], startPoint: .topLeading, endPoint: .center)
                    Text("\(rank)")
                        .font(.system(size: 30, weight: .bold, design: .rounded))
                        .foregroundStyle(.white).shadow(color: .black.opacity(0.6), radius: 4, y: 1)
                        .padding(.horizontal, 9).padding(.top, 4)
                }
            }
        }
        .cardShape().accessibilityLabel(film.name)
    }
}

extension View {
    @ViewBuilder
    func cardZoom(from source: String, in namespace: Namespace.ID?, reduceMotion: Bool) -> some View {
        if let namespace, !reduceMotion {
            navigationTransition(.zoom(sourceID: source, in: namespace))
        } else {
            self
        }
    }

    func cardShape(_ radius: CGFloat = 12) -> some View {
        clipShape(.rect(cornerRadius: radius)).overlay {
            RoundedRectangle(cornerRadius: radius).strokeBorder(.white.opacity(0.09), lineWidth: 0.7)
        }
    }
}

struct PressedTile: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduce
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduce ? 0.965 : 1)
            .opacity(configuration.isPressed ? 0.82 : 1)
            .animation(reduce ? nil : .smooth(duration: 0.18), value: configuration.isPressed)
    }
}

struct Bookmark: View {
    nonisolated static let diameter: CGFloat = 50
    let film: Film
    @Environment(Store.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        let status = store.library.status(of: film)
        Group {
            if let status, status != .plan {
                Menu {
                    LibraryActions(film: film)
                } label: {
                    symbol(status.icon)
                }.accessibilityLabel("Change watch status").accessibilityValue(status.rawValue)
            } else {
                Button {
                    withAnimation(reduce ? nil : .snappy) {
                        store.library.set(film, to: status == nil ? .plan : nil)
                    }
                } label: {
                    symbol(status == nil ? "plus" : "checkmark")
                }
                .accessibilityLabel(status == nil ? "Save on this device" : "Remove from saved")
                .accessibilityHint(status == nil ? "Add to Plan to watch" : "Remove from Plan to watch")
            }
        }
        .buttonStyle(.plain)
        .glassEffect(.regular.interactive(), in: .circle)
        .sensoryFeedback(.success, trigger: status)
    }

    private func symbol(_ name: String) -> some View {
        Image(systemName: name)
            .font(.system(size: 22, weight: .medium)).foregroundStyle(.white)
            .contentTransition(.symbolEffect(.replace))
            .frame(width: Self.diameter, height: Self.diameter)
            .contentShape(.circle)
    }
}

// Each instance owns its transition source. A film may occur in several shelves.
struct FilmLink<Content: View>: View {
    let film: Film
    @ViewBuilder var content: () -> Content
    @Namespace private var zoom
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        NavigationLink {
            Details(film: film).cardZoom(from: film.id, in: zoom, reduceMotion: reduce)
        } label: {
            content().contentShape(.rect).matchedTransitionSource(id: film.id, in: zoom)
        }
        .buttonStyle(PressedTile())
        .accessibilityLabel(film.name)
        .contextMenu {
            LibraryActions(film: film)
            ShareLink(item: film.route)
        } preview: {
            Poster(film: film).frame(width: 208)
        }
    }
}

struct PrimaryLabel: View {
    var text: String
    var symbol: String
    var width: CGFloat = 176
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        let large = typeSize.isAccessibilitySize
        Group {
            if large {
                Text(text).lineLimit(2).minimumScaleFactor(0.65)
                    .multilineTextAlignment(.center).padding(.vertical, 8)
            } else {
                Label(text, systemImage: symbol).labelStyle(.titleAndIcon)
                    .lineLimit(1).minimumScaleFactor(0.68)
            }
        }
        .font(.headline).foregroundStyle(.black)
        .padding(.horizontal, 12).frame(width: large ? nil : width)
        .frame(maxWidth: large ? 324 : nil, minHeight: 50)
        .background(.white, in: .capsule)
    }
}

struct Rail: View {
    enum Style { case landscape, poster, ranked }
    let title: String
    let items: [Film]
    var style: Style = .landscape
    var body: some View {
        HorizontalShelf(title: title, ids: items.map(\.id)) {
            NavigationLink {
                CollectionPage(title: title, items: items, ranked: style == .ranked)
            } label: {
                HStack(spacing: 4) {
                    Text(title).font(.system(.title3, weight: .semibold)).lineLimit(2)
                    Image(systemName: "chevron.right").font(.system(size: 15, weight: .bold)).foregroundStyle(
                        .secondary)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain)
        } tiles: {
            ForEach(Array(items.enumerated()), id: \.element.id) { index, film in
                FilmLink(film: film) {
                    if style == .landscape {
                        LandscapeCard(film: film)
                    } else {
                        Poster(film: film, rank: style == .ranked ? index + 1 : nil)
                    }
                }
                .containerRelativeFrame(.horizontal) { width, _ in
                    style == .landscape ? min(310, width * 0.685) : min(180, max(90, (width - 24) / 3.18))
                }
            }
        }
    }
}

/// Advance by the cards that fit in the current window. A partial card
/// becomes the first one on the next page, even after a swipe or rotation.
struct HorizontalShelf<Heading: View, Tiles: View>: View {
    let title: String
    let ids: [String]
    var oneAtATime = false
    @ViewBuilder var heading: () -> Heading
    @ViewBuilder var tiles: () -> Tiles
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.verticalSizeClass) private var vertical
    @State private var visible: Range<Int> = 0..<0
    private var wide: Bool { horizontal == .regular || vertical == .compact }
    private let spacing: CGFloat = 12

    var body: some View {
        ScrollViewReader { proxy in
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    heading()
                    Spacer(minLength: 0)
                    if wide, !visible.isEmpty, ids.count > visible.count {
                        GlassEffectContainer(spacing: 6) {
                            HStack(spacing: 8) {
                                Button("Previous in \(title)", systemImage: "chevron.backward") {
                                    move(to: max(0, visible.lowerBound - visible.count), with: proxy)
                                }.disabled(visible.lowerBound == 0)
                                Button("Next in \(title)", systemImage: "chevron.forward") {
                                    move(to: visible.upperBound, with: proxy)
                                }.disabled(visible.upperBound >= ids.count)
                            }
                        }
                        .buttonStyle(.glass).buttonBorderShape(.circle).controlSize(.large)
                        .labelStyle(.iconOnly).tint(.white)
                    }
                }.padding(.horizontal, 20).frame(minHeight: wide ? 46 : nil)
                ScrollView(.horizontal) {
                    LazyHStack(alignment: .top, spacing: spacing) { tiles() }
                        .scrollTargetLayout()
                }
                .scrollIndicators(.hidden)
                .scrollTargetBehavior(.viewAligned(limitBehavior: oneAtATime ? .alwaysByOne : .alwaysByFew))
                .contentMargins(.horizontal, 20, for: .scrollContent)
                .onScrollGeometryChange(for: Range<Int>.self) { geometry in
                    // The enclosing page may crop the bottom of a poster.
                    // Only horizontal clipping should affect shelf navigation.
                    let size = geometry.contentSize.width
                    let insets = geometry.contentInsets
                    let width = geometry.containerSize.width - insets.leading - insets.trailing
                    guard wide, !ids.isEmpty, size > width, width > 0 else { return 0..<0 }
                    let stride = (size + spacing) / CGFloat(ids.count)
                    let x = min(size - width, max(0, geometry.contentOffset.x + insets.leading))
                    let first = max(0, Int(ceil((x - 1) / stride)))
                    let end = min(ids.count, Int(floor((x + width + spacing + 1) / stride)))
                    return first..<max(first, end)
                } action: { _, range in
                    visible = range
                }
            }
        }
    }

    private func move(to index: Int, with proxy: ScrollViewProxy) {
        guard ids.indices.contains(index) else { return }
        withAnimation(reduce ? nil : .snappy(duration: 0.36)) {
            proxy.scrollTo(ids[index], anchor: .leading)
        }
    }
}
struct CollectionPage: View {
    let title: String
    let items: [Film]
    var ranked = false
    var body: some View {
        ScrollView {
            if items.isEmpty {
                ContentUnavailableView(
                    "No Titles", systemImage: "rectangle.stack",
                    description: Text("Tap + on a movie or show to save it here."))
            } else if ranked {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 144, maximum: 215), spacing: 12)], spacing: 14)
                {
                    ForEach(Array(items.enumerated()), id: \.element.id) { index, film in
                        FilmLink(film: film) { Poster(film: film, rank: index + 1) }
                    }
                }.padding(.horizontal, 20).padding(.vertical, 10)
            } else {
                GridPage(items: items).padding(.vertical, 10)
            }
        }.navigationTitle(title).navigationBarTitleDisplayMode(.inline).canvas()
    }
}
struct GridPage: View {
    let items: [Film]
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        LazyVGrid(
            columns: Array(
                repeating: GridItem(.flexible(), spacing: 12),
                count: typeSize.isAccessibilitySize ? (width == .regular ? 2 : 1) : (width == .regular ? 4 : 2)),
            alignment: .leading, spacing: 20
        ) {
            ForEach(items) { film in
                FilmLink(film: film) {
                    VStack(alignment: .leading, spacing: 4) {
                        LandscapeCard(film: film, logo: false).padding(.bottom, 2)
                        Text(film.name).font(.subheadline.weight(.medium)).lineLimit(
                            typeSize.isAccessibilitySize ? 2 : 1)
                        Text(film.label).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        }.padding(.horizontal, 20)
    }
}
