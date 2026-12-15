import SwiftUI

struct Party: View {
    @Environment(Store.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.verticalSizeClass) private var vertical
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var invite = ""
    @State private var entering = false
    @FocusState private var focused: Bool

    var body: some View {
        let wide = vertical == .compact && !typeSize.isAccessibilitySize
        let layout = wide ? AnyLayout(HStackLayout(spacing: 20)) : AnyLayout(VStackLayout(spacing: 24))
        ScrollView {
            layout {
                if !wide || !entering {
                    PartyArtwork(films: Array(store.browse[.home].featured.prefix(3)))
                        .frame(width: wide ? 302 : nil)
                }
                VStack(spacing: wide ? 16 : 24) {
                    VStack(spacing: 9) {
                        Text("Watch together").font(wide ? .title.bold() : .largeTitle.bold())
                        Text("Invite friends, pick a title and watch in sync with your Krida profile.")
                            .font(.body).foregroundStyle(.secondary).frame(maxWidth: 335)
                    }.multilineTextAlignment(.center)
                    GlassEffectContainer(spacing: 10) {
                        VStack(spacing: 12) {
                            SiteButton(url: Service.origin, showParty: true) {
                                Label("Open party lobby", systemImage: "person.2.fill")
                                    .font(.headline).foregroundStyle(.black).frame(
                                        maxWidth: .infinity, minHeight: 36)
                            }.buttonStyle(.glassProminent).tint(.white)
                            if entering {
                                HStack(spacing: 8) {
                                    TextField("Paste a Krida invite link", text: $invite)
                                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                                        .keyboardType(.URL).submitLabel(.go).focused($focused)
                                        .onSubmit(join)
                                        .padding(.leading, 18)
                                    Button("Join party", systemImage: "arrow.right.circle.fill", action: join)
                                        .labelStyle(.iconOnly).font(.title).frame(width: 46, height: 48)
                                        .disabled(url == nil)
                                }.padding(.trailing, 4).glassEffect()
                                if !invite.isEmpty && url == nil {
                                    Text("Use the full Krida watch or guest link from your host.")
                                        .font(.footnote).foregroundStyle(.secondary)
                                }
                                Button("Cancel") {
                                    focused = false
                                    entering = false
                                    invite = ""
                                }.frame(minHeight: 44)
                            } else {
                                Button {
                                    entering = true
                                    focused = true
                                } label: {
                                    Label("Join with a link", systemImage: "link")
                                        .font(.headline).frame(maxWidth: .infinity, minHeight: 36)
                                }.buttonStyle(.glass)
                            }
                        }.animation(reduce ? nil : .snappy(duration: 0.32), value: entering)
                    }
                    .controlSize(.large).frame(maxWidth: 390)
                }
            }
            .padding(.horizontal, 24).padding(.vertical, wide ? 20 : 36)
            .frame(maxWidth: .infinity)
            if !store.saved.isEmpty {
                Rail(title: "Plan to watch", items: store.saved).padding(.bottom, 24)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .toolbar(.hidden, for: .navigationBar)
        .canvas()
    }

    // Room links and temporary invites have different formats. Never move a
    // guest code into the request URL or open a pasted third-party host.
    private var url: URL? {
        guard let link = URL(string: invite.trimmingCharacters(in: .whitespacesAndNewlines)),
            link.scheme == Service.origin.scheme, link.host == Service.origin.host,
            link.port == Service.origin.port, link.user == nil, link.password == nil,
            link.query == nil
        else { return nil }
        if link.path == "/join", let fragment = link.fragment,
            fragment.hasPrefix("code="), fragment.count > 5
        {
            return link
        }
        if link.path.hasPrefix("/watch/"), link.pathComponents.count == 3 { return link }
        return nil
    }

    private func join() {
        guard let url else { return }
        focused = false
        store.site = Destination(url)
        entering = false
        invite = ""
    }
}

private struct PartyArtwork: View {
    let films: [Film]
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var open = false
    var body: some View {
        ZStack {
            ForEach(Array(films.enumerated()), id: \.element.id) { index, film in
                let side = CGFloat(index - 1)
                Poster(film: film).frame(width: 126)
                    .shadow(color: .black.opacity(0.55), radius: 14, y: 8)
                    .rotationEffect(.degrees(open ? side * 13 : 0))
                    .offset(x: open ? side * 82 : 0, y: abs(side) * 15)
                    .zIndex(index == 1 ? 1 : 0)
            }
            if films.isEmpty {
                Image(systemName: "play.tv.fill").font(.system(size: 80))
                    .foregroundStyle(.white.gradient)
            }
        }
        .frame(height: 235)
        .overlay(alignment: .bottom) {
            Image(systemName: "person.2.wave.2.fill").font(.title2)
                .frame(width: 64, height: 64).glassEffect(in: .circle)
        }
        .accessibilityHidden(true)
        .onAppear { withAnimation(reduce ? nil : .spring(duration: 0.56)) { open = true } }
    }
}

#Preview("Invite") {
    NavigationStack { Party() }.environment(Store()).preferredColorScheme(.dark)
}
