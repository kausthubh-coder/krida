import SwiftUI

struct Credits: View {
    let film: Film
    let info: Metadata.Info
    var body: some View {
        let cast = (info.cast ?? []).filter { !$0.isEmpty }
        let directors = (info.director ?? []).filter { !$0.isEmpty }
        let names = Array(
            (cast + directors).reduce(into: [String]()) { list, name in
                if !list.contains(name) { list.append(name) }
            }.prefix(12))
        if !names.isEmpty {
            HorizontalShelf(title: "Cast & Crew", ids: names) {
                Text("Cast & Crew").font(.title3.weight(.semibold))
            } tiles: {
                ForEach(names, id: \.self) { name in
                    Credit(name: name, role: directors.contains(name) ? "Director" : "Actor", film: film)
                }
            }
        }
    }
}

private struct Credit: View {
    let name: String
    let role: String
    let film: Film
    @State private var page: CreditPage?
    @Namespace private var zoom
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        let request = Service.api("search", ["person": name, "title": film.id])
        NavigationLink {
            Person(name: name, request: request, page: page).cardZoom(
                from: name, in: zoom, reduceMotion: reduce)
        } label: {
            VStack(spacing: 5) {
                Portrait(name: name, photo: page?.photo)
                    .frame(width: 108, height: 108)
                    .matchedTransitionSource(id: name, in: zoom)
                Text(name).font(.footnote.weight(.medium)).lineLimit(2).multilineTextAlignment(.center)
                Text(role).foregroundStyle(.secondary).font(.caption)
            }.frame(width: 110)
        }.buttonStyle(PressedTile()).accessibilityLabel(name).accessibilityIdentifier("Cast.\(name)")
            .task {
                guard page == nil else { return }
                try? await Task.sleep(for: .milliseconds(260))
                if !Task.isCancelled { page = try? await Service.fetch(request) }
            }
    }
}

private struct Portrait: View {
    let name: String
    let photo: String?
    var body: some View {
        Art(sources: [photo], resolution: 500) {
            ZStack {
                Circle().fill(Color(white: 0.22).gradient)
                Text(name.split(separator: " ").prefix(2).map { $0.prefix(1) }.joined()).font(.title.bold())
            }
        }.clipShape(.circle)
    }
}

private struct Person: View {
    let name: String
    let request: URL
    @State var page: CreditPage?
    @State private var expanded = false
    @State private var failed = false
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                Portrait(name: name, photo: page?.photo).frame(width: 166, height: 166)
                VStack(spacing: 7) {
                    Text(name).font(.title.bold())
                    if let role = page?.role { Text(role).foregroundStyle(.secondary) }
                }.multilineTextAlignment(.center)
                if let bio = page?.bio, !bio.isEmpty {
                    Button {
                        withAnimation(reduce ? nil : .smooth) { expanded.toggle() }
                    } label: {
                        Text(bio).font(.subheadline).lineSpacing(2).lineLimit(expanded ? nil : 4)
                            .multilineTextAlignment(.leading)
                    }.buttonStyle(.plain).padding(.horizontal, 20)
                }
                if let page {
                    ForEach(page.groups, id: \.title) { group in
                        if !group.titles.isEmpty { Rail(title: group.title, items: group.titles.unique) }
                    }
                } else if failed {
                    Button("Try Again", systemImage: "arrow.clockwise") { Task { await load() } }.buttonStyle(
                        .glass)
                } else {
                    ProgressView()
                }
            }.padding(.vertical)
        }.canvas().navigationBarTitleDisplayMode(.inline)
            .task { if page == nil { await load() } }
    }
    func load() async {
        failed = false
        page = try? await Service.fetch(request)
        failed = page == nil
    }
}
