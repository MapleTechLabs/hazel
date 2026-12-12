import HazelUI
import LiveKit
import Observation
import SwiftUI

/// The call's pictures by id (`VoicePeer.cameraTrack`, `screenTrack`): the user's own camera and the
/// others' cameras and shared screens, while they show. `VoiceSession` keeps the set on every
/// snapshot, and it empties when the call ends.
@MainActor
@Observable
final class VideoTracks {
    static let shared = VideoTracks()

    private(set) var tracks: [String: VideoTrack] = [:]

    /// The pictures showing now; any other goes.
    func keep(_ now: [String: VideoTrack]) {
        // A track replaced under an id it holds is news too: a reconnect re-subscribes it.
        let changed = now.count != tracks.count || now.contains { tracks[$0.key] !== $0.value }
        guard changed else { return }
        tracks = now
    }

    func track(_ id: String) -> VideoTrack? { tracks[id] }
}

/// The `CallVideo` extension (`apps/shared-screens/src/voice/video.ts`): one picture in a call's tile,
/// drawn by LiveKit's `VideoView` from the track `VideoTracks` holds under its id. A track not (or no
/// longer) held draws nothing; the tile behind it shows the person's avatar.
@MainActor
enum CallVideos {
    static func register() {
        HazelExtensions.register("CallVideo", props: CallVideoProps.self) { props, _ in
            CallVideoView(props: props)
        }
    }
}

struct CallVideoProps: Decodable, Equatable {
    let track: String
    /// `cover` fills the tile and crops the picture; `contain` shows all of it.
    let fit: String
    let mirrored: Bool
    let label: String
}

struct CallVideoView: View {
    let props: CallVideoProps
    private var tracks: VideoTracks { .shared }

    var body: some View {
        CallVideoFrame(
            track: tracks.track(props.track),
            layout: props.fit == "contain" ? .fit : .fill,
            mirror: props.mirrored ? .mirror : .off
        )
        // The whole tile: `cover` crops to it, `contain` letterboxes in it.
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement()
        .accessibilityLabel(props.label)
        .accessibilityAddTraits(.isImage)
    }
}

/// LiveKit's `VideoView`, kept for the tile's life and pointed at the track it should draw.
private struct CallVideoFrame: UIViewRepresentable {
    let track: VideoTrack?
    let layout: VideoView.LayoutMode
    let mirror: VideoView.MirrorMode

    func makeUIView(context _: Context) -> VideoView {
        let view = VideoView()
        view.clipsToBounds = true
        apply(to: view)
        return view
    }

    func updateUIView(_ view: VideoView, context _: Context) {
        apply(to: view)
    }

    static func dismantleUIView(_ view: VideoView, coordinator _: ()) {
        view.track = nil
    }

    private func apply(to view: VideoView) {
        if view.layoutMode != layout { view.layoutMode = layout }
        if view.mirrorMode != mirror { view.mirrorMode = mirror }
        if view.track !== track { view.track = track }
    }
}
