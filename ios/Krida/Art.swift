import ImageIO
import SwiftUI

private actor ImageLoader {
    static let shared = ImageLoader()
    private let cache = NSCache<NSString, UIImage>()
    private var running: [String: Task<UIImage?, Never>] = [:]
    init() { cache.totalCostLimit = 96 * 1024 * 1024 }
    func image(_ string: String, resolution: Int) async -> UIImage? {
        let key = "\(resolution)-\(string)"
        if let result = cache.object(forKey: key as NSString) { return result }
        // Reuse a decoded feature image in the shelves, without decoding all shelf art at full size.
        if resolution < 1920, let large = cache.object(forKey: "1920-\(string)" as NSString) { return large }
        if let task = running[key] { return await task.value }
        guard let url = URL(string: string), url.scheme == "https" else { return nil }
        let task = Task<UIImage?, Never> {
            guard
                let (data, _) = try? await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: 14)),
                let source = CGImageSourceCreateWithData(data as CFData, nil)
            else { return nil }
            let opts: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceThumbnailMaxPixelSize: resolution,
                kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceShouldCacheImmediately: true,
            ]
            guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, opts as CFDictionary) else { return nil }
            return UIImage(cgImage: cg)
        }
        running[key] = task
        defer { running[key] = nil }
        let result = await task.value
        if let result {
            cache.setObject(
                result, forKey: key as NSString, cost: Int(result.size.width * result.size.height * 4))
        }
        return result
    }
}

struct Art<Placeholder: View>: View {
    var sources: [String?]
    var resolution = 840
    var fit = false
    var fitAlignment: Alignment = .bottom
    var onImage: ((UIImage) -> Void)? = nil
    @ViewBuilder var placeholder: () -> Placeholder
    @State private var image: UIImage?
    @State private var loadedSource: String?
    @Environment(\.accessibilityReduceMotion) var reduce
    var body: some View {
        GeometryReader { geo in
            ZStack {
                if let image {
                    Image(uiImage: image).resizable()
                        .aspectRatio(contentMode: fit ? .fit : .fill)
                        .frame(
                            width: geo.size.width, height: geo.size.height, alignment: fit ? fitAlignment : .center
                        )
                        .clipped().transition(.opacity)
                } else {
                    placeholder().frame(width: geo.size.width, height: geo.size.height)
                        .transition(fit ? .identity : .opacity)
                }
            }
        }
        .task(id: sources) {
            if let loadedSource, !sources.contains(loadedSource) {
                self.loadedSource = nil
                image = nil
            }
            var tried = Set<String>()
            for source in sources.compactMap({ $0 }) where tried.insert(source).inserted {
                guard !Task.isCancelled else { return }
                if source == loadedSource { break }
                if let found = await ImageLoader.shared.image(source, resolution: resolution) {
                    guard !Task.isCancelled else { return }
                    loadedSource = source
                    onImage?(found)
                    withAnimation(reduce ? nil : .easeOut(duration: 0.32)) { image = found }
                    break
                }
            }
        }
    }
}
