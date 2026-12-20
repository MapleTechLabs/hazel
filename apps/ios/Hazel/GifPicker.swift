import HazelUI
import ImageIO
import SwiftUI
import UIKit

/// The `GifPicker` extension (`packages/ui/src/extensions/GifPicker.ts`) on iPhone: a system sheet
/// (medium and large detents) with a search field, the provider's category chips and a two-column
/// waterfall of animating GIFs, as Messages' #images lays them out. The screen owns the search
/// (`chat/pickers/GifPicker.ts`): this view reports the typed text after a 300ms pause (`query`), a
/// chip (`category`), the list nearing its end (`reachEnd`) and retries, and draws what comes back.
/// A pick raises `select` (with a light tap); a swipe down `dismiss`.
@MainActor
enum GifPickers {
    static func register() {
        HazelExtensions.register("GifPicker", props: GifPickerProps.self,
                                events: ["select", "dismiss", "query", "category", "reachEnd", "retry", "retryCategories"],
                                presents: true) { props, send in
            GifPickerSheet(props: props, send: send)
        }
    }
}

struct GifPickerProps: Decodable, Equatable {
    struct Gif: Decodable, Equatable {
        let url: String
        let still: String
        let animated: String
        let title: String
        let width: Double
        let height: Double
    }

    struct Category: Decodable, Equatable {
        let label: String
        let query: String
    }

    struct Failure: Decodable, Equatable {
        let title: String
        let description: String
    }

    let open: Bool
    var gifs: [Gif]?
    var categories: [Category]?
    var category: String?
    var categoriesFailed: Bool?
    var status: String?
    var failure: Failure?
    var paging: String?
}

/// The placeholder in the composer: nothing in place, the sheet while `open`.
struct GifPickerSheet: View {
    let props: GifPickerProps
    let send: HazelExtensions.Send

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .sheet(isPresented: Binding(
                get: { props.open },
                set: { open in if !open { send("dismiss", .object([:])) } }
            )) {
                GifPickerPanel(props: props, send: send)
                    .presentationBackground(TesseraTheme.resolvedColor(TesseraTheme.Colors.bg).color)
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
                    .presentationContentInteraction(.scrolls)
            }
    }
}

private struct GifPickerPanel: View {
    let props: GifPickerProps
    let send: HazelExtensions.Send
    @State private var query = ""
    @State private var picked = 0
    @State private var pause: Task<Void, Never>?
    @State private var currentSend: HazelExtensions.Send?

    private static let gap: CGFloat = 6

    var body: some View {
        VStack(spacing: 0) {
            searchField
                .padding(.horizontal, 16)
                .padding(.top, 20)
                .padding(.bottom, 10)
            chips
            content
        }
        .sensoryFeedback(.selection, trigger: picked)
        // A categories or results update replaces the extension callback. Keep
        // the pending query, but deliver it through the current presentation.
        .onChange(of: props, initial: true) { _, next in currentSend = next.open ? send : nil }
        .onChange(of: query) { _, text in
            // The screen searches after today's 300ms pause in typing; a cleared field at once, so a
            // chip pressed right after clearing is not undone by the late empty query.
            pause?.cancel()
            let trimmed = text.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty {
                send("query", .object(["text": .string("")]))
                return
            }
            pause = Task {
                try? await Task.sleep(for: .milliseconds(300))
                guard !Task.isCancelled else { return }
                currentSend?("query", .object(["text": .string(trimmed)]))
            }
        }
        // Each opening starts on trending with an empty field: the screen keeps its last search while
        // the sheet is closed, and the field here starts empty.
        .onAppear { send("query", .object(["text": .string("")])) }
        // A search still waiting must not change the results after the sheet went away.
        .onDisappear {
            pause?.cancel()
            currentSend = nil
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("GIF picker")
    }

    private var searchField: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary).accessibilityHidden(true)
            TextField("Search GIFs", text: $query)
                .textFieldStyle(.plain)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .font(.body)
        .padding(.horizontal, 10)
        .frame(height: 36)
        .background(
            TesseraTheme.resolvedColor(TesseraTheme.Colors.field).color,
            in: .rect(cornerRadius: TesseraTheme.resolvedRadius("lg"), style: .continuous)
        )
    }

    /// The provider's categories as chips; the pressed one again goes back to trending.
    @ViewBuilder private var chips: some View {
        if props.categoriesFailed == true {
            Button("Couldn't load categories. Try again") { send("retryCategories", .object([:])) }
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(.bottom, 8)
        } else if let categories = props.categories, !categories.isEmpty, query.isEmpty {
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    ForEach(categories, id: \.query) { category in
                        let on = props.category == category.query
                        Button {
                            send("category", .object(["query": .string(on ? "" : category.query)]))
                        } label: {
                            Text(category.label)
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(
                                    on
                                        ? TesseraTheme.resolvedColor(TesseraTheme.Colors.inverse_fg).color
                                        : TesseraTheme.resolvedColor(TesseraTheme.Colors.fg).color
                                )
                                .padding(.horizontal, 12)
                                .frame(height: 32)
                                .background(
                                    on
                                        ? TesseraTheme.resolvedColor(TesseraTheme.Colors.inverse).color
                                        : TesseraTheme.resolvedColor(TesseraTheme.Colors.field).color,
                                    in: .capsule
                                )
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 16)
            }
            .scrollIndicators(.hidden)
            .padding(.bottom, 10)
        }
    }

    @ViewBuilder private var content: some View {
        let gifs = props.gifs ?? []
        switch props.status ?? "loading" {
        case "failed":
            VStack(spacing: 8) {
                Text(props.failure?.title ?? "GIFs are unavailable").font(.headline)
                Text(props.failure?.description ?? "Please try again.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                Button("Try again") { send("retry", .object([:])) }
                    .buttonStyle(.bordered)
                    .padding(.top, 4)
            }
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case "ready" where gifs.isEmpty:
            Text("No GIFs found")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case "ready":
            grid(gifs)
        default:
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func grid(_ gifs: [GifPickerProps.Gif]) -> some View {
        let columns = Self.columns(gifs)
        return ScrollView {
            VStack(spacing: 0) {
                HStack(alignment: .top, spacing: Self.gap) {
                    ForEach(0 ..< 2, id: \.self) { column in
                        LazyVStack(spacing: Self.gap) {
                            ForEach(columns[column], id: \.offset) { index, gif in
                                cell(gif)
                                    .onAppear {
                                        // Within a few rows of the end: the next page.
                                        if index >= gifs.count - 6, props.paging == "idle" {
                                            send("reachEnd", .object([:]))
                                        }
                                    }
                            }
                        }
                    }
                }
                footer
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 16)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.immediately)
    }

    /// Each GIF into the shorter column, as a waterfall lays them out (by aspect, the width is shared).
    private static func columns(_ gifs: [GifPickerProps.Gif]) -> [[(offset: Int, element: GifPickerProps.Gif)]] {
        var columns: [[(offset: Int, element: GifPickerProps.Gif)]] = [[], []]
        var heights: [Double] = [0, 0]
        for (index, gif) in gifs.enumerated() {
            let column = heights[0] <= heights[1] ? 0 : 1
            columns[column].append((index, gif))
            heights[column] += gif.width > 0 ? gif.height / gif.width : 1
        }
        return columns
    }

    private func cell(_ gif: GifPickerProps.Gif) -> some View {
        GifCell(gif: gif) {
            picked += 1
            send("select", .object(["url": .string(gif.url)]))
        }
    }

    @ViewBuilder private var footer: some View {
        switch props.paging {
        case "loading":
            ProgressView().padding(.vertical, 16)
        case "failed":
            Button("Couldn't load more. Try again") { send("retry", .object([:])) }
                .font(.footnote)
                .padding(.vertical, 16)
        default:
            Text("Powered by KLIPY")
                .font(.caption2)
                .foregroundStyle(.tertiary)
                .padding(.vertical, 16)
        }
    }
}

/// One result, a button that shrinks a little while pressed.
private struct GifCell: View {
    let gif: GifPickerProps.Gif
    let pick: () -> Void

    var body: some View {
        Button(action: pick) {
            AnimatedGif(still: gif.still, animated: gif.animated)
                .aspectRatio(gif.width > 0 && gif.height > 0 ? gif.width / gif.height : 1, contentMode: .fit)
                .frame(maxWidth: .infinity)
                .background(TesseraTheme.resolvedColor(TesseraTheme.Colors.muted_soft).color)
                .clipShape(.rect(cornerRadius: TesseraTheme.resolvedRadius("md"), style: .continuous))
                .contentShape(.rect(cornerRadius: TesseraTheme.resolvedRadius("md"), style: .continuous))
        }
        .buttonStyle(GifCellStyle())
        .accessibilityLabel(gif.title.isEmpty ? "GIF" : gif.title)
    }
}

private struct GifCellStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

// MARK: - the animating cell

/// The still first, then the animation once its bytes arrive (ImageIO plays GIF, APNG and WebP). It
/// plays while on screen and stops when scrolled away.
private struct AnimatedGif: View {
    let still: String
    let animated: String
    @State private var player = GifPlayer()

    var body: some View {
        Color.clear
            .overlay {
                if let frame = player.frame {
                    Image(uiImage: frame).resizable().scaledToFill()
                }
            }
            .clipped()
            .onAppear { player.play(still: still, animated: animated) }
            .onDisappear { player.stop() }
            .onChange(of: animated) { player.play(still: still, animated: animated) }
    }
}

@MainActor
@Observable
final class GifPlayer {
    private(set) var frame: UIImage?
    @ObservationIgnored private var key: String?
    @ObservationIgnored private var playing = false
    /// Each playback's identity: a superseded animation stops at its next frame, even when the same
    /// URL plays again before then.
    @ObservationIgnored private var session = 0
    @ObservationIgnored private var load: Task<Void, Never>?

    func play(still: String, animated: String) {
        guard key != animated else { return }
        stop()
        key = animated
        let token = session
        load = Task { [weak self] in
            if let data = await GifBytes.shared.data(still), let self, self.key == animated, !self.playing,
               self.frame == nil {
                self.frame = UIImage(data: data)
            }
            guard let data = await GifBytes.shared.data(animated), let self, self.key == animated else { return }
            self.animate(data, key: animated, token: token)
        }
    }

    private func animate(_ data: Data, key: String, token: Int) {
        playing = true
        let options = [kCGImageAnimationLoopCount: 0] as CFDictionary
        CGAnimateImageDataWithBlock(data as CFData, options) { [weak self] _, frame, stop in
            guard let self, self.session == token, self.key == key, self.playing else {
                stop.pointee = true
                return
            }
            self.frame = Self.copy(frame) ?? self.frame
        }
    }

    func stop() {
        load?.cancel()
        load = nil
        playing = false
        key = nil
        session += 1
    }

    /// A frame of its own: ImageIO hands each frame in a buffer it reuses, which draws as nothing
    /// once the callback returns.
    private static func copy(_ frame: CGImage) -> UIImage? {
        let format = UIGraphicsImageRendererFormat.preferred()
        format.scale = 1
        format.opaque = false
        let size = CGSize(width: frame.width, height: frame.height)
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            // Core Graphics draws bottom-up.
            context.cgContext.translateBy(x: 0, y: size.height)
            context.cgContext.scaleBy(x: 1, y: -1)
            context.cgContext.draw(frame, in: CGRect(origin: .zero, size: size))
        }
    }
}

/// The GIFs' bytes, downloaded once per run (and kept by the system's URL cache across runs).
@MainActor
final class GifBytes {
    static let shared = GifBytes()
    private let cache = NSCache<NSString, NSData>()
    private var waiting: [String: Task<Data?, Never>] = [:]
    private let session: URLSession = {
        let configuration = URLSessionConfiguration.default
        configuration.urlCache = URLCache(memoryCapacity: 0, diskCapacity: 128 * 1024 * 1024)
        configuration.requestCachePolicy = .returnCacheDataElseLoad
        return URLSession(configuration: configuration)
    }()

    init() { cache.totalCostLimit = 48 * 1024 * 1024 }

    func data(_ url: String) async -> Data? {
        if let hit = cache.object(forKey: url as NSString) { return hit as Data }
        if let task = waiting[url] { return await task.value }
        guard let target = URL(string: url) else { return nil }
        let session = session
        let task = Task<Data?, Never> {
            guard let (data, response) = try? await session.data(from: target),
                  (response as? HTTPURLResponse).map({ (200 ..< 300).contains($0.statusCode) }) ?? true
            else { return nil }
            return data
        }
        waiting[url] = task
        let data = await task.value
        waiting[url] = nil
        if let data { cache.setObject(data as NSData, forKey: url as NSString, cost: data.count) }
        return data
    }
}
