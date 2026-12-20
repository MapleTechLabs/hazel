import QuartzCore
import SwiftUI
import UIKit

// The motion layer on iOS (`packages/ui/MOTION.md`): durations and curves are read directly from
// `TesseraTheme.duration(_:)` and `TesseraTheme.easing(_:)`.

public enum HazelMotion {
    public static let reduceMotion = "instant"

    public enum Offset: Sendable, Equatable { case points(CGFloat), fraction(CGFloat) }

    public struct Curve: Sendable, Equatable {
        public let x1: Double, y1: Double, x2: Double, y2: Double
        public init(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double) {
            self.x1 = x1; self.y1 = y1; self.x2 = x2; self.y2 = y2
        }
        static func token(_ name: String, fallback: (Double, Double, Double, Double)) -> Curve {
            let v = TesseraTheme.easing(name) ?? fallback
            return Curve(v.0, v.1, v.2, v.3)
        }
    }

    public struct Pose: Sendable, Equatable {
        public let opacity: Double, x: Offset, y: Offset, scale: Double
        public init(opacity: Double, x: Offset, y: Offset, scale: Double) {
            self.opacity = opacity; self.x = x; self.y = y; self.scale = scale
        }
        /// Where every motion settles: the element as laid out.
        public static let rest = Self(opacity: 1, x: .points(0), y: .points(0), scale: 1)
    }

    public struct Keyframe: Sendable, Equatable {
        public let at: Double, pose: Pose, curve: Curve?
        public init(at: Double, pose: Pose, curve: Curve? = nil) {
            self.at = at; self.pose = pose; self.curve = curve
        }
    }

    public struct Spec: Sendable, Equatable {
        public let name: String, keyframes: [Keyframe], duration: Double, curve: Curve, delay: Double
        public let repeats: Bool
        public init(name: String, keyframes: [Keyframe], duration: Double, curve: Curve, delay: Double = 0, repeats: Bool = false) {
            self.name = name; self.keyframes = keyframes; self.duration = duration; self.curve = curve; self.delay = delay; self.repeats = repeats
        }
    }

    public enum Trigger: String, CaseIterable, Sendable {
        case enter = "enter"
        case exit = "exit"
        case countUp = "countUp"
        case countDown = "countDown"
        case pop = "pop"
        case loop = "loop"
    }

    public struct Use: Sendable, Equatable {
        public let trigger: Trigger, motion: Spec, part: String?, backdrop: Bool, regular: Spec?
        public var stagger: Double = 0, staggerAhead: Bool = false
        public var when: [String: String] = [:]
    }

    private static func sec(_ name: String, fallbackMs: Double) -> Double {
        let ms = TesseraTheme.duration(name)
        return (ms > 0 ? ms : fallbackMs) / 1000.0
    }

    private static let easeOut = Curve.token("out", fallback: (0.23, 1, 0.32, 1))
    private static let easeIn = Curve.token("in", fallback: (0.4, 0, 1, 1))
    private static let easeInOut = Curve.token("inOut", fallback: (0.77, 0, 0.175, 1))
    private static let easeOvershoot = Curve.token("overshoot", fallback: (0.34, 1.56, 0.64, 1))

    public static let fadeIn = Spec(name: "fadeIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(0), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("fast", fallbackMs: 150), curve: easeOut)
    public static let scrimIn = Spec(name: "scrimIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(0), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("normal", fallbackMs: 200), curve: easeOut)
    public static let tooltipIn = Spec(name: "tooltipIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(4), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("fast", fallbackMs: 150), curve: easeOut)
    public static let riseIn = Spec(name: "riseIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(16), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("normal", fallbackMs: 200), curve: easeOut)
    public static let scaleIn = Spec(name: "scaleIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(0), scale: 0.97)), Keyframe(at: 1, pose: .rest)], duration: sec("normal", fallbackMs: 200), curve: easeOut)
    public static let slideUpIn = Spec(name: "slideUpIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .fraction(1), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("normal", fallbackMs: 200), curve: easeOut)
    public static let slideDownOut = Spec(name: "slideDownOut", keyframes: [Keyframe(at: 0, pose: .rest), Keyframe(at: 1, pose: Pose(opacity: 0, x: .points(0), y: .fraction(1), scale: 1))], duration: sec("fast", fallbackMs: 150), curve: easeIn)
    public static let scaleOut = Spec(name: "scaleOut", keyframes: [Keyframe(at: 0, pose: .rest), Keyframe(at: 1, pose: Pose(opacity: 0, x: .points(0), y: .points(0), scale: 0.97))], duration: sec("fast", fallbackMs: 150), curve: easeIn)
    public static let dropIn = Spec(name: "dropIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(-8), scale: 0.98)), Keyframe(at: 1, pose: .rest)], duration: sec("normal", fallbackMs: 200), curve: easeOut)
    public static let dropOut = Spec(name: "dropOut", keyframes: [Keyframe(at: 0, pose: .rest), Keyframe(at: 1, pose: Pose(opacity: 0, x: .points(0), y: .points(-8), scale: 0.98))], duration: sec("fast", fallbackMs: 150), curve: easeIn)
    public static let scrimOut = Spec(name: "scrimOut", keyframes: [Keyframe(at: 0, pose: .rest), Keyframe(at: 1, pose: Pose(opacity: 0, x: .points(0), y: .points(0), scale: 1))], duration: sec("fast", fallbackMs: 150), curve: easeIn)
    public static let toastIn = Spec(name: "toastIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(8), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("normal", fallbackMs: 200), curve: easeOut)
    public static let toastOut = Spec(name: "toastOut", keyframes: [Keyframe(at: 0, pose: .rest), Keyframe(at: 1, pose: Pose(opacity: 0, x: .points(0), y: .points(8), scale: 1))], duration: sec("fast", fallbackMs: 150), curve: easeIn)
    public static let messageIn = Spec(name: "messageIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(6), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("enter", fallbackMs: 180), curve: Curve(0.2, 0, 0, 1))
    public static let suggestionsIn = Spec(name: "suggestionsIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(8), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("fast", fallbackMs: 150), curve: easeOut)
    public static let stepIn = Spec(name: "stepIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(8), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("normal", fallbackMs: 200), curve: easeOut)
    public static let reactionIn = Spec(name: "reactionIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(0), scale: 0.6)), Keyframe(at: 1, pose: .rest)], duration: 0.22, curve: easeOvershoot)
    public static let reactionPop = Spec(name: "reactionPop", keyframes: [Keyframe(at: 0, pose: .rest), Keyframe(at: 0.45, pose: Pose(opacity: 1, x: .points(0), y: .points(0), scale: 1.3)), Keyframe(at: 1, pose: .rest)], duration: 0.26, curve: easeOvershoot)
    public static let countUp = Spec(name: "countUp", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .fraction(0.7), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("enter", fallbackMs: 180), curve: Curve(0.2, 0, 0, 1))
    public static let countDown = Spec(name: "countDown", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .fraction(-0.7), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("enter", fallbackMs: 180), curve: Curve(0.2, 0, 0, 1))
    public static let skeletonIn = Spec(name: "skeletonIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(0), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("fast", fallbackMs: 150), curve: Curve(0, 0, 0.58, 1), delay: sec("slow", fallbackMs: 300))
    public static let skeletonPulse = Spec(name: "skeletonPulse", keyframes: [Keyframe(at: 0, pose: .rest), Keyframe(at: 0.5, pose: Pose(opacity: 0.5, x: .points(0), y: .points(0), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: 2, curve: Curve(0.4, 0, 0.6, 1), repeats: true)
    public static let fieldErrorIn = Spec(name: "fieldErrorIn", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 0, x: .points(0), y: .points(-4), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: sec("normal", fallbackMs: 200), curve: Curve(0, 0, 0.58, 1))
    public static let progressSweep = Spec(name: "progressSweep", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 1, x: .fraction(-1), y: .points(0), scale: 1)), Keyframe(at: 1, pose: Pose(opacity: 1, x: .fraction(2.5), y: .points(0), scale: 1))], duration: 1.6, curve: Curve(0.42, 0, 0.58, 1), repeats: true)
    public static let bounce = Spec(name: "bounce", keyframes: [Keyframe(at: 0, pose: Pose(opacity: 1, x: .points(0), y: .fraction(-0.25), scale: 1), curve: Curve(0.8, 0, 1, 1)), Keyframe(at: 0.5, pose: .rest, curve: Curve(0, 0, 0.2, 1)), Keyframe(at: 1, pose: Pose(opacity: 1, x: .points(0), y: .fraction(-0.25), scale: 1))], duration: 1, curve: Curve(0.25, 0.1, 0.25, 1), repeats: true)
    public static let spinnerPulse = Spec(name: "spinnerPulse", keyframes: [Keyframe(at: 0, pose: .rest), Keyframe(at: 0.5, pose: Pose(opacity: 0.5, x: .points(0), y: .points(0), scale: 1)), Keyframe(at: 1, pose: .rest)], duration: 1.4, curve: easeInOut, repeats: true)

    private static let bindings: [String: [Use]] = [
        "actionBar": [Use(trigger: .enter, motion: slideUpIn, part: nil, backdrop: false, regular: nil)],
        "chart": [Use(trigger: .loop, motion: skeletonPulse, part: "skeleton", backdrop: false, regular: nil)],
        "commandPalette": [Use(trigger: .enter, motion: riseIn, part: "panel", backdrop: false, regular: scaleIn), Use(trigger: .enter, motion: scrimIn, part: "panel", backdrop: true, regular: nil)],
        "composer": [Use(trigger: .enter, motion: suggestionsIn, part: "suggestions", backdrop: false, regular: nil)],
        "contextMenu": [Use(trigger: .enter, motion: fadeIn, part: "panel", backdrop: false, regular: nil)],
        "datePicker": [Use(trigger: .enter, motion: fieldErrorIn, part: "error", backdrop: false, regular: nil), Use(trigger: .enter, motion: fadeIn, part: "panel", backdrop: false, regular: nil)],
        "dialog": [Use(trigger: .enter, motion: riseIn, part: "panel", backdrop: false, regular: scaleIn), Use(trigger: .enter, motion: scrimIn, part: "panel", backdrop: true, regular: nil)],
        "disclosure": [Use(trigger: .loop, motion: skeletonPulse, part: "title", backdrop: false, regular: nil)],
        "emojiPicker": [Use(trigger: .enter, motion: fadeIn, part: "panel", backdrop: false, regular: nil)],
        "item": [Use(trigger: .countUp, motion: countUp, part: "count", backdrop: false, regular: nil), Use(trigger: .countDown, motion: countDown, part: "count", backdrop: false, regular: nil)],
        "lightbox": [Use(trigger: .enter, motion: scrimIn, part: "stage", backdrop: false, regular: nil), Use(trigger: .enter, motion: fadeIn, part: "panel", backdrop: false, regular: nil)],
        "list": [Use(trigger: .enter, motion: skeletonIn, part: "skeleton", backdrop: false, regular: nil), Use(trigger: .loop, motion: skeletonPulse, part: "skeletonAvatar", backdrop: false, regular: nil), Use(trigger: .loop, motion: skeletonPulse, part: "skeletonLine", backdrop: false, regular: nil), Use(trigger: .loop, motion: spinnerPulse, part: "spinner", backdrop: false, regular: nil, stagger: 0.2, staggerAhead: false)],
        "menu": [Use(trigger: .enter, motion: fadeIn, part: "panel", backdrop: false, regular: nil)],
        "message": [Use(trigger: .enter, motion: messageIn, part: nil, backdrop: false, regular: nil), Use(trigger: .enter, motion: reactionIn, part: "reaction", backdrop: false, regular: nil), Use(trigger: .pop, motion: reactionPop, part: "emoji", backdrop: false, regular: nil), Use(trigger: .countUp, motion: countUp, part: "count", backdrop: false, regular: nil), Use(trigger: .countDown, motion: countDown, part: "count", backdrop: false, regular: nil)],
        "popover": [Use(trigger: .enter, motion: fadeIn, part: "panel", backdrop: false, regular: nil)],
        "progress": [Use(trigger: .enter, motion: skeletonIn, part: nil, backdrop: false, regular: nil), Use(trigger: .loop, motion: progressSweep, part: "fill", backdrop: false, regular: nil)],
        "reactionBar": [Use(trigger: .enter, motion: reactionIn, part: "reaction", backdrop: false, regular: nil), Use(trigger: .pop, motion: reactionPop, part: "emoji", backdrop: false, regular: nil), Use(trigger: .countUp, motion: countUp, part: "count", backdrop: false, regular: nil), Use(trigger: .countDown, motion: countDown, part: "count", backdrop: false, regular: nil)],
        "select": [Use(trigger: .enter, motion: fadeIn, part: "panel", backdrop: false, regular: nil)],
        "sheet": [Use(trigger: .enter, motion: slideUpIn, part: "panel", backdrop: false, regular: scaleIn), Use(trigger: .enter, motion: slideUpIn, part: "panel", backdrop: false, regular: dropIn, when: ["placement": "top"]), Use(trigger: .enter, motion: scrimIn, part: "panel", backdrop: true, regular: nil), Use(trigger: .exit, motion: slideDownOut, part: "panel", backdrop: false, regular: scaleOut), Use(trigger: .exit, motion: slideDownOut, part: "panel", backdrop: false, regular: dropOut, when: ["placement": "top"]), Use(trigger: .exit, motion: scrimOut, part: "panel", backdrop: true, regular: nil)],
        "stack": [Use(trigger: .enter, motion: stepIn, part: nil, backdrop: false, regular: nil)],
        "statTile": [Use(trigger: .loop, motion: skeletonPulse, part: "skeleton", backdrop: false, regular: nil), Use(trigger: .loop, motion: skeletonPulse, part: "skeletonLine", backdrop: false, regular: nil)],
        "table": [Use(trigger: .enter, motion: skeletonIn, part: "skeleton", backdrop: false, regular: nil), Use(trigger: .loop, motion: skeletonPulse, part: "skeletonBar", backdrop: false, regular: nil)],
        "textArea": [Use(trigger: .enter, motion: fieldErrorIn, part: "error", backdrop: false, regular: nil)],
        "textField": [Use(trigger: .enter, motion: fieldErrorIn, part: "error", backdrop: false, regular: nil)],
        "toast": [Use(trigger: .enter, motion: toastIn, part: "panel", backdrop: false, regular: nil), Use(trigger: .exit, motion: toastOut, part: "panel", backdrop: false, regular: nil)],
        "tooltip": [Use(trigger: .enter, motion: tooltipIn, part: "bubble", backdrop: false, regular: nil)],
        "typingIndicator": [Use(trigger: .loop, motion: bounce, part: "dot", backdrop: false, regular: nil, stagger: 0.15, staggerAhead: true)],
    ]

    /// Off under XCTest unless a test turns it on, so snapshots draw the settled state.
    @MainActor public static var enabled = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil
    /// A test's stand-in for the system's Reduce Motion; nil reads the system's.
    @MainActor public static var reduceOverride: Bool?

    /// Reduce Motion as a player sees it: the override, else the environment's or the system's value.
    @MainActor static func reduced(_ environment: Bool? = nil) -> Bool {
        reduceOverride ?? environment ?? UIAccessibility.isReduceMotionEnabled
    }

    /// The motion `tag` plays on `part` (nil: the root) for `trigger`, its `regular`
    /// override in the regular size class; nil when none is bound there.
    static func spec(
        _ tag: String, _ trigger: Trigger, part: String? = nil, backdrop: Bool = false,
        sizeClass: TesseraTheme.SizeClass = .compact, options: [String: String] = [:],
        index: Int = 0, count: Int = 1
    ) -> Spec? {
        guard let candidates = bindings[tag] else { return nil }
        var winner: Use?
        for use in candidates where use.trigger == trigger && use.part == part && use.backdrop == backdrop {
            guard use.when.allSatisfy({ options[$0.key] == $0.value }) else { continue }
            if use.when.count >= (winner?.when.count ?? 0) { winner = use }
        }
        guard let use = winner else { return nil }
        let spec = sizeClass == .regular ? use.regular ?? use.motion : use.motion
        let shift = use.stagger * Double(use.staggerAhead ? index + 1 - count : index)
        guard shift != 0 else { return spec }
        return Spec(name: spec.name, keyframes: spec.keyframes, duration: spec.duration,
                    curve: spec.curve, delay: spec.delay + shift, repeats: spec.repeats)
    }
}

// MARK: timeline

extension HazelMotion.Offset {
    /// The offset in points for an element `length` long on its axis.
    func points(_ length: CGFloat) -> CGFloat {
        switch self {
        case let .points(value): value
        case let .fraction(value): value * length
        }
    }
}

extension HazelMotion.Spec {
    /// The same motion with its vertical travel reversed, for a view at the opposite edge (a phone's
    /// toast drops from the top where the default rises from the bottom, as the web's `ts-toast-drop`).
    var flippedVertically: Self {
        let flip = { (offset: HazelMotion.Offset) -> HazelMotion.Offset in
            switch offset {
            case let .points(value): .points(-value)
            case let .fraction(value): .fraction(-value)
            }
        }
        let frames = keyframes.map { frame in
            HazelMotion.Keyframe(
                at: frame.at,
                pose: .init(opacity: frame.pose.opacity, x: frame.pose.x, y: flip(frame.pose.y), scale: frame.pose.scale),
                curve: frame.curve)
        }
        return Self(name: name, keyframes: frames, duration: duration, curve: curve, delay: delay, repeats: repeats)
    }
}

extension HazelMotion.Curve {
    func animation(duration: Double) -> Animation { .timingCurve(x1, y1, x2, y2, duration: duration) }
    var mediaTiming: CAMediaTimingFunction {
        CAMediaTimingFunction(controlPoints: Float(x1), Float(y1), Float(x2), Float(y2))
    }

    /// The CSS `cubic-bezier` at progress `x` (0 to 1): solves for the curve's parameter, then its y.
    public func value(at x: Double) -> Double {
        if x <= 0 { return 0 }
        if x >= 1 { return 1 }
        func sample(_ t: Double, _ a: Double, _ b: Double) -> Double {
            3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t
        }
        var lo = 0.0, hi = 1.0, t = x
        for _ in 0..<40 {
            let at = sample(t, x1, x2)
            if abs(at - x) < 1e-7 { break }
            if at < x { lo = t } else { hi = t }
            t = (lo + hi) / 2
        }
        return sample(t, y1, y2)
    }
}

/// A motion as steps between its keyframes, as CSS plays it: each segment eased by its keyframe's
/// curve (else the motion's), the first pose held through the delay (`both`), a loop jumping back to it.
public struct MotionTimeline: Equatable, Sendable {
    public typealias Pose = HazelMotion.Pose
    public typealias Curve = HazelMotion.Curve

    public struct Step: Equatable, Sendable {
        public let pose: Pose, duration: Double, curve: Curve
    }

    public let name: String
    public let start: Pose
    public let delay: Double
    public let steps: [Step]
    public let repeats: Bool

    public var end: Pose { steps.last?.pose ?? start }
    /// One pass, without the delay.
    public var duration: Double { steps.reduce(0) { $0 + $1.duration } }

    /// Nil under Reduce Motion for a loop, which then does not run. Otherwise Reduce Motion keeps
    /// the delay and jumps to the end pose in no time (MOTION.md, `reducedMotion: "instant"`).
    public init?(_ spec: HazelMotion.Spec, reduceMotion: Bool) {
        let frames = spec.keyframes.sorted { $0.at < $1.at }
        guard let first = frames.first, let last = frames.last else { return nil }
        if reduceMotion && spec.repeats { return nil }
        name = spec.name
        start = first.pose
        delay = spec.delay
        repeats = spec.repeats
        if reduceMotion {
            steps = [Step(pose: last.pose, duration: 0, curve: spec.curve)]
        } else {
            steps = zip(frames, frames.dropFirst()).map { from, to in
                Step(pose: to.pose, duration: (to.at - from.at) * spec.duration, curve: from.curve ?? spec.curve)
            }
        }
    }

    /// The same motion as a Core Animation group for a layer of `size` (no SwiftUI updates per frame).
    /// `flipped`: the layer draws in a y-flipped parent (the message list), so a rise is a positive y.
    public func layerAnimation(size: CGSize, flipped: Bool = false) -> CAAnimation {
        let total = max(duration, 0.0001)
        var times: [NSNumber] = [0]
        var elapsed = 0.0
        for step in steps {
            elapsed += step.duration
            times.append(NSNumber(value: min(1, elapsed / total)))
        }
        let poses = [start] + steps.map(\.pose)
        let curves = steps.map(\.curve.mediaTiming)
        func track(_ keyPath: String, _ value: (Pose) -> CGFloat) -> CAKeyframeAnimation {
            let animation = CAKeyframeAnimation(keyPath: keyPath)
            animation.values = poses.map(value)
            animation.keyTimes = times
            animation.timingFunctions = curves
            return animation
        }
        let sign: CGFloat = flipped ? -1 : 1
        let tracks: [(String, (Pose) -> CGFloat)] = [
            ("opacity", { CGFloat($0.opacity) }),
            ("transform.translation.x", { $0.x.points(size.width) }),
            ("transform.translation.y", { sign * $0.y.points(size.height) }),
            ("transform.scale", { CGFloat($0.scale) }),
        ]
        let group = CAAnimationGroup()
        // Only what moves: a constant `transform.scale` would also undo a flipped layer's own transform.
        group.animations = tracks
            .filter { _, value in Set(poses.map(value)).count > 1 }
            .map { track($0.0, $0.1) }
        group.duration = total
        group.fillMode = .backwards
        group.repeatCount = repeats ? .infinity : 1
        group.isRemovedOnCompletion = true
        return group
    }
}

/// A pose with each offset kept as points plus a fraction of the element's size, so poses in
/// different units interpolate (`countUp` goes from 70% of the height to 0 points).
public struct MotionFrame: Equatable, Sendable {
    public var opacity: Double, xPoints: CGFloat, xFraction: CGFloat, yPoints: CGFloat, yFraction: CGFloat, scale: CGFloat

    public static let rest = MotionFrame(HazelMotion.Pose.rest)

    public init(_ pose: HazelMotion.Pose) {
        opacity = pose.opacity
        (xPoints, xFraction) = Self.split(pose.x)
        (yPoints, yFraction) = Self.split(pose.y)
        scale = pose.scale
    }

    private static func split(_ offset: HazelMotion.Offset) -> (CGFloat, CGFloat) {
        switch offset {
        case let .points(value): (value, 0)
        case let .fraction(value): (0, value)
        }
    }

    func mix(_ to: MotionFrame, _ p: Double) -> MotionFrame {
        func lerp(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a + (b - a) * p }
        var out = self
        out.opacity = opacity + (to.opacity - opacity) * p
        out.xPoints = lerp(xPoints, to.xPoints); out.xFraction = lerp(xFraction, to.xFraction)
        out.yPoints = lerp(yPoints, to.yPoints); out.yFraction = lerp(yFraction, to.yFraction)
        out.scale = lerp(scale, to.scale)
        return out
    }
}

extension MotionTimeline {
    /// The frame `time` seconds after the play started: the first pose through the delay, then
    /// each step eased by its curve; a loop wraps, a single play holds its end.
    public func frame(at time: Double) -> MotionFrame {
        var local = time - delay
        guard local > 0 else { return MotionFrame(start) }
        if repeats, duration > 0 { local = local.truncatingRemainder(dividingBy: duration) }
        var from = MotionFrame(start)
        for step in steps {
            let to = MotionFrame(step.pose)
            if local < step.duration {
                return from.mix(to, step.curve.value(at: local / step.duration))
            }
            local -= step.duration
            from = to
        }
        return from
    }

    /// Whether a single play is over `time` seconds after it started.
    public func isFinished(at time: Double) -> Bool { !repeats && time >= delay + duration }
}

// MARK: SwiftUI

/// One play of a motion: replaying the same spec needs a new `id`.
struct MotionCue: Equatable {
    let spec: HazelMotion.Spec
    let id: Int
}

/// A frame's translation (points plus a fraction of the view's own size) and scale about the centre.
private struct FrameEffect: GeometryEffect {
    let frame: MotionFrame

    var animatableData: EmptyAnimatableData {
        get { EmptyAnimatableData() }
        set {}
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        let tx = frame.xPoints + frame.xFraction * size.width, ty = frame.yPoints + frame.yFraction * size.height
        let transform = CGAffineTransform(translationX: tx + size.width / 2, y: ty + size.height / 2)
            .scaledBy(x: frame.scale, y: frame.scale)
            .translatedBy(x: -size.width / 2, y: -size.height / 2)
        return ProjectionTransform(transform)
    }
}

/// A paused clock can still hold an exit pose until the host removes the view.
enum MotionPlayback {
    case stopped(MotionFrame)
    case running(MotionTimeline, since: Date)

    var isRunning: Bool {
        if case .running = self { return true }
        return false
    }

    func frame(at date: Date) -> MotionFrame {
        switch self {
        case let .stopped(frame): frame
        case let .running(timeline, start): timeline.frame(at: date.timeIntervalSince(start))
        }
    }

    mutating func finish() {
        guard case let .running(timeline, _) = self else { return }
        self = .stopped(timeline.repeats ? .rest : MotionFrame(timeline.end))
    }
}

/// Plays `cue` on the view whenever it changes (and on appear when `onAppear`), frame by frame from
/// `HazelMotion`. The clock pauses at rest, and only this view's frame closure runs while it
/// plays; the content passed through is not re-evaluated, so siblings never redraw (G8).
struct MotionModifier: ViewModifier {
    let cue: MotionCue?
    var onAppear = true
    var onEnd: (() -> Void)?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var playback = MotionPlayback.stopped(.rest)
    @State private var generation = 0

    func body(content: Content) -> some View {
        TimelineView(.animation(paused: !playback.isRunning)) { context in
            let frame = playback.frame(at: context.date)
            content
                .opacity(frame.opacity)
                .modifier(FrameEffect(frame: frame))
        }
        .onAppear { if onAppear { play(cue) } }
        .onChange(of: cue) { _, now in play(now) }
        .onChange(of: reduceMotion) { _, reduced in
            if HazelMotion.reduced(reduced) {
                guard playback.isRunning else { return }
                generation += 1
                playback.finish()
                if cue?.spec.repeats != true { onEnd?() }
            } else if cue?.spec.repeats == true {
                play(cue)
            }
        }
        .onDisappear {
            generation += 1
            playback = .stopped(.rest)
        }
    }

    private func play(_ cue: MotionCue?) {
        generation += 1
        let mine = generation
        guard HazelMotion.enabled, let cue,
              let timeline = MotionTimeline(cue.spec, reduceMotion: HazelMotion.reduced(reduceMotion))
        else {
            playback = .stopped(.rest)
            if cue != nil { onEnd?() }
            return
        }
        playback = .running(timeline, since: .now)
        guard !timeline.repeats else { return }
        Task {
            try? await Task.sleep(for: .seconds(timeline.delay + timeline.duration))
            guard mine == generation else { return }
            playback.finish()
            onEnd?()
        }
    }
}

extension View {
    /// Plays the motion for `trigger` on this view when it appears: an enter.
    func hzEnter(_ tag: String, part: String? = nil, backdrop: Bool = false,
                 sizeClass: TesseraTheme.SizeClass, options: [String: String] = [:]) -> some View {
        let spec = HazelMotion.spec(tag, .enter, part: part, backdrop: backdrop, sizeClass: sizeClass, options: options)
        return modifier(MotionModifier(cue: spec.map { MotionCue(spec: $0, id: 0) }))
    }

    /// Runs the loop on this view while `running`; at rest otherwise (and under Reduce Motion).
    func hzLoop(_ tag: String, part: String, running: Bool = true, index: Int = 0, count: Int = 1) -> some View {
        let spec = running ? HazelMotion.spec(tag, .loop, part: part, index: index, count: count) : nil
        return modifier(MotionModifier(cue: spec.map { MotionCue(spec: $0, id: 0) }))
    }

    /// Rolls a count in from below when it rose and from above when it fell (`countUp`, `countDown`),
    /// clipped to its own box; a count appearing or going to zero just changes.
    func hzCountRoll(_ tag: String, part: String = "count", value: Int) -> some View {
        modifier(CountRoll(tag: tag, part: part, value: value)).clipped()
    }
}

private struct CountRoll: ViewModifier {
    let tag: String
    let part: String
    let value: Int
    @State private var cue: MotionCue?

    func body(content: Content) -> some View {
        content
            .modifier(MotionModifier(cue: cue, onAppear: false))
            .onChange(of: value) { old, new in
                guard old > 0, new > 0, old != new,
                      let spec = HazelMotion.spec(tag, new > old ? .countUp : .countDown, part: part)
                else { return }
                cue = MotionCue(spec: spec, id: (cue?.id ?? 0) + 1)
            }
    }
}

/// Shows `content` while `shown`, playing `tag`'s enter on show and its exit on hide; a hidden view
/// stays until its exit ends (as the web keeps an exiting toast). A reopen plays the enter again.
struct MotionPresence<Content: View>: View {
    let tag: String
    let part: String?
    let shown: Bool
    let sizeClass: TesseraTheme.SizeClass
    let content: () -> Content

    @State private var present: Bool
    @State private var cue: MotionCue?

    init(tag: String, part: String?, shown: Bool, sizeClass: TesseraTheme.SizeClass, @ViewBuilder content: @escaping () -> Content) {
        self.tag = tag
        self.part = part
        self.shown = shown
        self.sizeClass = sizeClass
        self.content = content
        _present = State(initialValue: shown)
        let enter = shown ? HazelMotion.spec(tag, .enter, part: part, sizeClass: sizeClass) : nil
        _cue = State(initialValue: enter.map { MotionCue(spec: $0, id: 1) })
    }

    var body: some View {
        Group {
            if present {
                content().modifier(MotionModifier(cue: cue) {
                    if !shown { present = false }
                })
            }
        }
        .onChange(of: shown) { _, now in
            let spec = HazelMotion.spec(tag, now ? .enter : .exit, part: part, sizeClass: sizeClass)
            if now { present = true }
            guard present else { return }
            if let spec { cue = MotionCue(spec: spec, id: (cue?.id ?? 0) + 1) } else if !now { present = false }
        }
    }
}
