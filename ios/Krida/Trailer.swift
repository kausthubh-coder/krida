import AVKit
import SwiftUI

extension Trailer {
    /// The full-screen player can use the best file. A background preview gets a smaller file
    /// and is never allowed to open a cellular, constrained, or expensive media connection.
    static func asset(for id: String, preview: Bool) async throws -> AVURLAsset {
        guard id.hasPrefix("tt") else { throw URLError(.badURL) }
        let clips: [Trailer] = try await Service.fetch(Service.api("trailers", ["ids": id]), automatic: preview)
        let files = (clips.first?.files ?? []).filter { $0.url.scheme == "https" }.sorted { $0.height < $1.height }
        guard let file = preview ? (files.last { $0.height <= 720 } ?? files.first) : files.last else {
            throw URLError(.badServerResponse)
        }
        let options: [String: Any] =
            preview
            ? [
                AVURLAssetAllowsCellularAccessKey: false,
                AVURLAssetAllowsExpensiveNetworkAccessKey: false,
                AVURLAssetAllowsConstrainedNetworkAccessKey: false,
            ] : [:]
        let asset = AVURLAsset(url: file.url, options: options)
        guard try await asset.load(.isPlayable) else { throw URLError(.cannotDecodeContentData) }
        try Task.checkCancellation()
        return asset
    }
}

// Keep artwork visible while a trailer buffers. Only the visible feature page owns a player.
struct MotionArtwork: View {
    let id: String
    @State private var player: AVPlayer?
    @State private var visible = false

    var body: some View {
        ZStack {
            if let player {
                PreviewLayer(player: player)
                    // Fill the frame with the picture area of widescreen cinema trailers.
                    .visualEffect { view, geo in
                        let aspect = geo.size.width / max(1, geo.size.height)
                        return view.scaleEffect(max(1, 2.41 / max(16.0 / 9.0, aspect)))
                    }
                    .clipped()
                    .opacity(visible ? 1 : 0)
                    .onReceive(player.publisher(for: \.timeControlStatus)) { status in
                        withAnimation(.easeInOut(duration: 0.45)) { visible = status == .playing }
                    }
            }
        }
        .allowsHitTesting(false).accessibilityHidden(true)
        .onReceive(NotificationCenter.default.publisher(for: .NSProcessInfoPowerStateDidChange)) { _ in
            if ProcessInfo.processInfo.isLowPowerModeEnabled { player?.pause() }
        }
        .onReceive(
            NotificationCenter.default.publisher(for: UIAccessibility.videoAutoplayStatusDidChangeNotification)
        ) { _ in
            if !UIAccessibility.isVideoAutoplayEnabled { player?.pause() }
        }
        .task(id: id) {
            do {
                try await Task.sleep(for: .milliseconds(3800))
                guard UIAccessibility.isVideoAutoplayEnabled, !ProcessInfo.processInfo.isLowPowerModeEnabled else {
                    return
                }
                let asset = try await Trailer.asset(for: id, preview: true)
                let length = try await asset.load(.duration).seconds
                guard length.isFinite, length > 6 else { return }
                try Task.checkCancellation()
                let item = AVPlayerItem(asset: asset)
                item.preferredForwardBufferDuration = 3
                let playback = AVPlayer(playerItem: item)
                playback.isMuted = true
                playback.allowsExternalPlayback = false
                playback.audiovisualBackgroundPlaybackPolicy = .pauses
                // Skip the opening rating card and studio slates.
                let start = CMTime(seconds: min(length * 0.24, 24), preferredTimescale: 600)
                guard await playback.seek(to: start), !Task.isCancelled,
                    UIAccessibility.isVideoAutoplayEnabled, !ProcessInfo.processInfo.isLowPowerModeEnabled
                else { return }
                player = playback
                playback.play()
            } catch {
                // Network and playback failures leave the still artwork intact.
            }
        }
        .onDisappear {
            player?.pause()
            player?.replaceCurrentItem(with: nil)
            player = nil
            visible = false
        }
    }
}

private struct PreviewLayer: UIViewRepresentable {
    let player: AVPlayer
    final class Surface: UIView {
        override class var layerClass: AnyClass { AVPlayerLayer.self }
        var video: AVPlayerLayer { layer as! AVPlayerLayer }
    }
    func makeUIView(context: Context) -> Surface {
        let surface = Surface()
        surface.video.videoGravity = .resizeAspectFill
        surface.video.player = player
        return surface
    }
    func updateUIView(_ view: Surface, context: Context) {
        if view.video.player !== player { view.video.player = player }
    }
    static func dismantleUIView(_ view: Surface, coordinator: ()) {
        view.video.player = nil
    }
}
