import SwiftUI

struct Featured: View {
    let films: [Film]
    let height: CGFloat
    let sideInset: CGFloat
    let active: Bool
    @Environment(\.verticalSizeClass) private var vertical
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var position: String?
    @State private var moving = false
    @State private var onScreen = false
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.scenePhase) private var phase
    @AppStorage("autoplayPreviews") private var autoplay = true
    private var running: Bool {
        active && onScreen && phase == .active && !moving && !reduce && !voiceOver
    }
    private var current: Int { films.firstIndex { $0.id == position } ?? 0 }

    // A trailing copy lets the last page advance by a single screen. At rest,
    // return to the identical first page without animating back across the catalog.
    private struct Page: Identifiable {
        static let loopID = "featured-loop"
        let film: Film
        var copy = false
        var id: String { copy ? Self.loopID : film.id }
    }
    private var pages: [Page] {
        var result = films.map { Page(film: $0) }
        if let first = films.first, films.count > 1, !reduce, !voiceOver {
            result.append(Page(film: first, copy: true))
        }
        return result
    }

    private var sideBySide: Bool { vertical == .compact && !typeSize.isAccessibilitySize }

    private func select(_ next: Int) {
        guard films.indices.contains(next) else { return }
        let wrap = next == 0 && current == films.count - 1 && !reduce && !voiceOver
        let jump = !wrap && abs(current - next) > 1
        withAnimation(reduce || jump ? nil : .smooth(duration: 0.53)) {
            position = wrap ? Page.loopID : films[next].id
        }
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            ScrollView(.horizontal) {
                LazyHStack(spacing: 0) {
                    ForEach(pages) { page in
                        FeaturePage(
                            film: page.film, height: height, sideInset: sideInset, sideBySide: sideBySide,
                            preview: autoplay && running && !page.copy
                                && page.id == (position ?? films.first?.id)
                        )
                        .accessibilityHidden(page.copy)
                        .containerRelativeFrame(.horizontal)
                        .scrollTransition(.interactive, axis: .horizontal) { [reduce] view, phase in
                            view.opacity(reduce ? 1 : 1 - abs(phase.value) * 0.36)
                        }
                    }
                }.scrollTargetLayout()
            }
            .scrollPosition(id: $position)
            .scrollIndicators(.hidden)
            .scrollTargetBehavior(.paging)
            .onScrollPhaseChange { _, state in
                moving = state != .idle
                if state == .idle, position == Page.loopID {
                    var reset = Transaction(animation: nil)
                    reset.disablesAnimations = true
                    withTransaction(reset) { position = films.first?.id }
                }
            }
            .onAppear { onScreen = true }
            .onDisappear { onScreen = false }
            .onChange(of: films.map(\.id)) { _, ids in
                if let position, !ids.contains(position) { self.position = ids.first }
            }
            if films.count > 1 {
                let wide = sideBySide || horizontal == .regular
                HStack(spacing: 4) {
                    if wide {
                        Button("Previous featured title", systemImage: "chevron.backward") {
                            select((current + films.count - 1) % films.count)
                        }
                    }
                    TimedPages(count: films.count, index: current, running: running, select: select)
                        .frame(maxWidth: wide ? 200 : 255).frame(height: 44)
                        .accessibilityIdentifier("Featured pages")
                    if wide {
                        Button("Next featured title", systemImage: "chevron.forward") {
                            select((current + 1) % films.count)
                        }
                    }
                }
                .buttonStyle(.glass).buttonBorderShape(.circle).controlSize(.large)
                .labelStyle(.iconOnly).tint(.white)
                .frame(maxWidth: .infinity, alignment: sideBySide ? .trailing : .center)
                .padding(.trailing, sideBySide ? sideInset + 20 : 0)
                .padding(.bottom, sideBySide ? 98 : vertical == .compact ? 60 : 5)
            }
        }.frame(height: height)
    }
}

private struct FeaturePage: View {
    let film: Film
    let height: CGFloat
    let sideInset: CGFloat
    let sideBySide: Bool
    var preview: Bool
    @State private var info: Metadata.Info?
    @Environment(\.verticalSizeClass) private var vertical
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduce
    private var caption: String {
        let words =
            [film.mediaLabel] + Array(film.displayGenres(info).prefix(typeSize.isAccessibilitySize ? 1 : 2))
        return words.joined(separator: " · ")
    }
    private var secondLine: String {
        let year = film.year.map { String($0.prefix(4)) }
        let rating = film.rating.map { String(format: "★ %.1f", $0) }
        return [year, info?.formattedRuntime, typeSize.isAccessibilitySize ? nil : rating].compactMap { $0 }
            .joined(separator: "  ·  ")
    }
    var body: some View {
        let compact = vertical == .compact
        ZStack(alignment: .bottom) {
            FilmLink(film: film) {
                ZStack(alignment: .bottom) {
                    Backdrop(
                        film: film, metadata: info, preview: preview && film.id.hasPrefix("tt"),
                        leadingFade: sideBySide)
                    if compact {
                        LinearGradient(
                            colors: [.clear, .black.opacity(0.62)], startPoint: .top, endPoint: .bottom)
                    } else {
                        LinearGradient(colors: [.clear, .page], startPoint: .top, endPoint: .bottom)
                            .frame(height: 96)
                    }
                }.frame(height: height)
            }.accessibilityIdentifier("Feature.\(film.id)")
                .accessibilityValue([caption, secondLine].joined(separator: ", "))
            VStack(alignment: sideBySide ? .leading : .center, spacing: 15) {
                VStack(alignment: sideBySide ? .leading : .center, spacing: 6) {
                    TitleArt(film: film, metadata: info, leading: sideBySide)
                        .frame(maxWidth: compact ? 248 : 328).frame(height: compact ? 72 : 100)
                    Text(caption).font(.subheadline.weight(.medium))
                        .lineLimit(typeSize.isAccessibilitySize ? 2 : 1).minimumScaleFactor(0.72)
                    if !compact || sideBySide {
                        Text(secondLine).font(.subheadline).foregroundStyle(.white.opacity(0.78))
                            .lineLimit(typeSize.isAccessibilitySize ? 2 : 1).minimumScaleFactor(0.7)
                            .frame(minHeight: 18)
                    }
                }
                .multilineTextAlignment(sideBySide ? .leading : .center)
                .shadow(color: .black.opacity(0.5), radius: 5)
                .allowsHitTesting(false).accessibilityHidden(true)
                GlassEffectContainer(spacing: 12) {
                    HStack(spacing: 12) {
                        FilmLink(film: film) { PrimaryLabel(text: "More Info", symbol: "info.circle.fill") }
                            .accessibilityLabel("More Info")
                        Bookmark(film: film)
                    }
                }
            }
            .frame(maxWidth: sideBySide ? 275 : nil, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: sideBySide ? .leading : .center)
            .padding(.horizontal, sideInset + 20)
            .padding(.bottom, sideBySide ? 96 : compact ? 114 : 59)
        }.frame(height: height)
            .task(id: film.id) {
                guard let metadata: Metadata = try? await Service.fetch(film.metaURL), !Task.isCancelled else {
                    return
                }
                withAnimation(reduce ? nil : .easeOut(duration: 0.22)) { info = metadata.meta }
            }
    }
}

// UIPageControl supplies scrubbing, accessibility adjustments and the filling pill.
private struct TimedPages: UIViewRepresentable {
    let count: Int
    let index: Int
    let running: Bool
    let select: (Int) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIView(context: Context) -> UIPageControl {
        let control = UIPageControl()
        control.currentPageIndicatorTintColor = .white
        control.pageIndicatorTintColor = .white.withAlphaComponent(0.38)
        control.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .valueChanged)
        context.coordinator.timer.delegate = context.coordinator
        context.coordinator.timer.resetsToInitialPageAfterEnd = true
        control.progress = context.coordinator.timer
        control.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return control
    }
    func updateUIView(_ control: UIPageControl, context: Context) {
        let c = context.coordinator
        c.parent = self
        if control.numberOfPages != count { control.numberOfPages = count }
        if control.currentPage != index { control.currentPage = index }
        c.sync()
    }
    static func dismantleUIView(_ uiView: UIPageControl, coordinator: Coordinator) {
        coordinator.timer.pauseTimer()
        coordinator.timer.delegate = nil
        uiView.progress = nil
    }
    @MainActor final class Coordinator: NSObject, @preconcurrency UIPageControlTimerProgressDelegate {
        var parent: TimedPages
        let timer = UIPageControlTimerProgress(preferredDuration: 12)
        init(_ parent: TimedPages) { self.parent = parent }
        func sync() {
            if parent.running && timer.isProgressVisible { timer.resumeTimer() } else { timer.pauseTimer() }
        }
        func pageControlProgressVisibilityDidChange(_ progress: UIPageControlProgress) { sync() }
        func pageControlTimerProgress(_ progress: UIPageControlTimerProgress, shouldAdvanceToPage page: Int)
            -> Bool
        {
            guard parent.running else { return false }
            parent.select(page % parent.count)
            return true
        }
        @objc func changed(_ control: UIPageControl) { parent.select(control.currentPage) }
    }
}
