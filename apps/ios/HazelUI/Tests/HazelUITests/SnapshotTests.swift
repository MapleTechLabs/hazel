import SwiftUI
import UIKit
import XCTest
@testable import HazelUI

/// Phase 1.5 (lane E): every conformance case (`packages/ui/src/conformance/fixtures`) drawn through
/// `TreeView` in a real window, light and dark, compact and regular, compared with the PNGs in
/// `__snapshots__/<tag>/`. Only explicitly pending cases may skip. Missing renderers fail the run.
///
/// Tolerance: a pixel differs when any RGBA channel differs by more than `channelTolerance` (of 255);
/// a case passes when sizes match and at most `pixelTolerance` (0.2%) of pixels differ. One pinned
/// simulator (`hazel-ui-ci`, iPhone 17 Pro, iOS 26.4) renders the same bytes run to run; the slack
/// covers antialiasing at glyph edges between Xcode point releases.
///
/// Environment (pass through xcodebuild as `TEST_RUNNER_<name>`): `HAZELUI_LANES=S1,S4` limits the
/// cases to tags those lanes own; `HAZELUI_RECORD=1` writes the references instead of comparing.
@MainActor
final class SnapshotTests: XCTestCase {
    nonisolated static let channelTolerance = 4
    nonisolated static let pixelTolerance = 0.002

    private static let checkout = URL(filePath: #filePath).deletingLastPathComponent()
    static let fixtures = checkout.appending(path: "../../../../../packages/ui/src/conformance/fixtures").standardized
    static let references = checkout.appending(path: "__snapshots__").standardized
    static let failures = checkout.appending(path: "../../.build/snapshot-failures").standardized

    enum Theme: String, CaseIterable { case light, dark }
    enum SizeClass: String, CaseIterable {
        case compact, regular
        var width: CGFloat { self == .compact ? 402 : 820 }
        /// A full-screen overlay's height (the lightbox): iPhone 17 Pro's, and an iPad's at 820 wide.
        var screenHeight: CGFloat { self == .compact ? 874 : 1180 }
    }

    private var window: UIWindow?

    /// Inter, from the TTFs `scripts/fonts.py` writes (`test-hazelui.sh` makes them first): the app's font.
    override class func setUp() {
        super.setUp()
        // A list can measure a row before this suite registers the app fonts.
        _ = RowFont.inter(13.125, weight: RowFont.semibold)
        Inter.register(from: checkout.appending(path: "../../../build/fonts").standardized)
    }

    func testCompareCountsEveryDifferingPixel() throws {
        // 100 by 10: one pixel is 0.1%, so two are at the 0.2% tolerance and three are past it.
        func png(_ painted: [(x: Int, y: Int)], _ shade: CGFloat = 0) -> Data {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            format.opaque = true
            return UIGraphicsImageRenderer(size: CGSize(width: 100, height: 10), format: format).pngData { context in
                UIColor.white.setFill()
                context.fill(CGRect(x: 0, y: 0, width: 100, height: 10))
                UIColor(white: shade, alpha: 1).setFill()
                for at in painted { context.fill(CGRect(x: at.x, y: at.y, width: 1, height: 1)) }
            }
        }
        let blank = png([])
        XCTAssertNil(Snapshot.compare(blank, blank))
        // The first and last pixels: no row is left out.
        XCTAssertNil(Snapshot.compare(blank, png([(0, 0), (99, 9)])))
        XCTAssertEqual(
            Snapshot.compare(blank, png([(0, 0), (50, 4), (99, 9)])),
            "0.300% of pixels differ (max delta 255)"
        )
        // Every pixel of a row, each within the channel tolerance.
        XCTAssertNil(Snapshot.compare(blank, png((0..<100).map { ($0, 5) }, 252 / 255)))
    }

    func testRowsUseRegisteredFontAfterEarlyMeasurement() {
        let font = RowFont.inter(13.125, weight: RowFont.semibold)
        XCTAssertEqual(font.fontName, Inter.faceName(RowFont.semibold))
    }

    func testMessageTypographyAndActionGeometry() throws {
        for weight in [400, 500, 600, 700] {
            XCTAssertEqual(RowFont.inter(16, weight: weight).fontName, Inter.faceName(weight))
        }
        let value: JSONValue = [
            "author": "Grace Hopper", "initials": "GH", "time": "09:41", "provider": "slack",
            "body": [[0, ["Synced in from Slack."]]], "call": ["button": "join"],
            "files": [
                ["id": "a", "kind": "image", "name": "a.png", "url": "https://example.test/a"],
                ["id": "b", "kind": "image", "name": "b.png", "url": "https://example.test/b"]
            ],
            "actions": ["copyImage", "copyImageUrl"]
        ]
        let row = try XCTUnwrap(RowData(row: value, grouped: false))
        for size in [SizeClass.compact, .regular] {
            for dark in [false, true] {
                let context = RowContext(width: size.width, sizeClass: size == .compact ? .compact : .regular,
                                         dark: dark, scale: 2)
                let layout = RowRenderer.message(row, context)
                let bounds = CGRect(x: 0, y: 0, width: layout.width, height: layout.height)
                let header = try XCTUnwrap(layout.items.compactMap { item -> (NSAttributedString, CGRect)? in
                    guard case let .text(text, frame) = item, text.string == "Grace Hopper" else { return nil }
                    return (text, frame)
                }.first)
                let font = try XCTUnwrap(header.0.attribute(.font, at: 0, effectiveRange: nil) as? UIFont)
                XCTAssertEqual(font.fontName, "Inter-SemiBold")
                XCTAssertTrue(bounds.contains(header.1))
                XCTAssertEqual(layout.target(at: CGPoint(x: header.1.midX, y: header.1.midY))?.event, "pressAuthor")
                let call = try XCTUnwrap(layout.targets.first { $0.event == "pressCall" })
                XCTAssertEqual(call.label, "Join call")
                XCTAssertGreaterThanOrEqual(call.rect.height, 44)
                XCTAssertTrue(bounds.contains(call.rect))
                let center = CGPoint(x: call.rect.midX, y: call.rect.midY)
                XCTAssertEqual(layout.target(at: center)?.event, "pressCall")
                for name in ["copyImage", "copyImageUrl"] {
                    let actions = layout.actions.filter { $0.payload.object?["action"]?.string == name }
                    XCTAssertEqual(actions.compactMap { $0.payload.object?["image"]?.string },
                                   ["https://example.test/a", "https://example.test/b"])
                    XCTAssertEqual(Set(actions.map(\.label)).count, 2)
                }
            }
        }
    }

    /// A case id without its tag, safe as a file name (`plain.subtitle-Last_message_preview`).
    static func fileName(_ id: String) -> String {
        let name = id.split(separator: "/").dropFirst().joined(separator: "/")
        return String(name.map { $0.isASCII && ($0.isLetter || $0.isNumber || "._-".contains($0)) ? $0 : "_" })
    }

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
    }

    private var env: [String: String] { ProcessInfo.processInfo.environment }

    /// Check the geometry in rendered pixels independently of the stored snapshots. The renderer
    /// uses 2 px per point. Dark marks on the page and light ink inside the accent strip are distinct.
    func testControlContentAndAlignment() async throws {
        let cases = try ConformanceFixtures.load(from: Self.fixtures)
        func pixels(_ id: String) async throws -> (width: Int, height: Int, bytes: [UInt8]) {
            let item = try XCTUnwrap(cases.first { $0.id == id })
            let png = try await render(item, theme: .light, size: .compact)
            return try XCTUnwrap(Snapshot.pixels(png))
        }
        let bar = try await pixels("banner/bar")
        // Each label has several white strokes separated by the purple accent.
        // Neither the white page edge nor a solid strip is evidence of text.
        func labelRows(_ columns: Range<Int>, in bytes: [UInt8]) -> Set<Int> {
            Set((0..<bar.height).filter { y in
                var onAccent = false
                var strokes = 0
                for x in columns {
                    let i = (bar.width * y + x) * 4
                    let r = bytes[i], g = bytes[i + 1], b = bytes[i + 2]
                    if r < 150 && g < 150 && b > 180 { onAccent = true }
                    if onAccent && min(r, g, b) > 220 {
                        strokes += 1
                        if strokes == 3 { return true }
                        onAccent = false
                    }
                }
                return false
            })
        }
        let title = labelRows(54..<340, in: bar.bytes)
        let actionBounds = (bar.width - 210)..<(bar.width - 40)
        let action = labelRows(actionBounds, in: bar.bytes)
        XCTAssertGreaterThan(title.intersection(action).count, 8, "read action needs contrasting ink alongside the title")
        let page = [UInt8](repeating: 255, count: bar.bytes.count)
        XCTAssertTrue(labelRows(actionBounds, in: page).isEmpty, "a blank page cannot supply the action's ink")
        let current = try await pixels("item/current")
        XCTAssertLessThan(current.bytes[4 * (current.width * current.height / 2 + 12)], 252, "current row highlight")
        let detail = (0..<current.height).contains { y in
            (200..<current.width).contains { x in current.bytes[4 * (current.width * y + x)] < 165 }
        }
        XCTAssertTrue(detail, "trailing Channel detail")
        let section = try await pixels("section/tree")
        let leading = (0..<section.width).first { x in
            (0..<62).contains { y in section.bytes[4 * (section.width * y + x)] < 155 }
        }
        XCTAssertEqual(try XCTUnwrap(leading), 54, accuracy: 3, "16pt sidebar plus 10pt heading inset")
        let menu = try await pixels("menu/default")
        let rows = (0..<menu.height).filter { y in
            (0..<menu.width).contains { x in menu.bytes[4 * (menu.width * y + x)] < 105 }
        }
        XCTAssertLessThan(try XCTUnwrap(rows.last) - (rows.first ?? 0), 40, "menu trigger must fit on one line")
        let tag = try await pixels("button/tag")
        XCTAssertEqual(tag.height, 44)
        XCTAssertTrue((0..<tag.height).contains { y in
            ((tag.width - 20)..<tag.width).contains { x in tag.bytes[4 * (tag.width * y + x)] < 125 }
        }, "removable tag needs a visible close mark")
    }

    func testCheckboxStatesHaveDistinctMarks() async throws {
        let cases = try ConformanceFixtures.load(from: Self.fixtures)
        func mark(_ suffix: String) async throws -> Set<Int> {
            let item = try XCTUnwrap(cases.first { $0.id == "toggle/phase4" + suffix })
            let png = try await render(item, theme: .light, size: .regular)
            let image = try XCTUnwrap(Snapshot.pixels(png))
            // The first 16pt contain the box, with a 2pt vertical inset.
            var fill = Set<Int>()
            for y in 4..<36 {
                for x in 0..<32 {
                    let i = (image.width * y + x) * 4
                    if Int(image.bytes[i + 2]) - Int(image.bytes[i]) > 75 { fill.insert(y * 32 + x) }
                }
            }
            return fill
        }
        let checked = try await mark(""), mixed = try await mark(".indeterminate")
        let empty = try await mark(".unchecked-description"), disabled = try await mark(".disabled")
        XCTAssertTrue(empty.isEmpty && disabled.isEmpty)
        XCTAssertGreaterThan(checked.count, 600)
        XCTAssertGreaterThan(mixed.count, 600)
        XCTAssertGreaterThan(checked.symmetricDifference(mixed).count, 35)
        XCTAssertFalse((9..<23).contains { mixed.contains(20 * 32 + $0) }, "center dash")
    }

    /// Count separated foreground bands in the actual window. These are fixture expectations
    /// (headings, rows, body lines and loading indicators), independent of the reference images.
    func testVisibleRowsAndPanelContent() async throws {
        let cases = try ConformanceFixtures.load(from: Self.fixtures)
        for item in cases {
            for size in SizeClass.allCases {
                let expected: Int
                switch item.id {
                case "screen/phase4": expected = 4 // Brand, title, subtitle, action.
                case "scroll/overflow": expected = size == .compact ? 8 : 3
                case "stack/wrap-nested": expected = size == .compact ? 3 : 2
                case "stack/min-content": expected = size == .compact ? 4 : 2
                case "frame/hint": expected = 1 // The leading lightbulb bridges the text lines.
                case "list/listbox": expected = 2
                case "grid/aside": expected = size == .compact ? 5 : 4
                case "frame/tile", "grid/emoji-tiles", "item/parity.two-lines", "screen/default.fill", "section/plain": expected = 4
                case "section/channels", "screen/ios-plain", "screen/ios-plain.back-true": expected = 5
                case "popover/compact-sheet": expected = 2 // Modal title and content, or anchor and content.
                case "popover/default": expected = 3
                case "popover/text-anchor", "screen/detail", "sheet/text": expected = 2
                // The caller supplies its own chrome. Only the two body lines should remain.
                case "sheet/default.chrome-none": expected = 2
                case let id where id.hasPrefix("sheet/default") || id.hasPrefix("sheet/detents"): expected = 3
                case "list/rows.loading-true": expected = 6 // Six skeleton rows replace the list.
                case let id where id.hasPrefix("list/rows"): expected = id.contains("loading") ? 5 : 4
                default: continue
                }
                let png = try await render(item, theme: .light, size: size)
                let image = try XCTUnwrap(Snapshot.pixels(png))
                let skeleton = item.id == "list/rows.loading-true"
                var bands = 0, lastInk = -4
                for y in 0..<image.height {
                    var count = 0
                    for x in 0..<image.width {
                        let i = (image.width * y + x) * 4
                        let red = image.bytes[i]
                        let foreground = skeleton ? (235...248).contains(red) : red < 150
                        if foreground && image.bytes[i + 3] > 100 { count += 1 }
                        if count == 3 { break }
                    }
                    guard count == 3 else { continue }
                    if y - lastInk > 3 { bands += 1 }
                    lastInk = y
                }
                XCTAssertEqual(bands, expected, "\(item.id) \(size)")
            }
        }
    }

    func testLargeTitleAndRegularSheetProposals() async throws {
        let cases = try ConformanceFixtures.load(from: Self.fixtures)
        func frame(_ id: String, _ size: SizeClass) async throws -> (width: Int, height: Int, bytes: [UInt8]) {
            let item = try XCTUnwrap(cases.first { $0.id == id })
            let png = try await render(item, theme: .light, size: size)
            return try XCTUnwrap(Snapshot.pixels(png))
        }
        let invitation = try await frame("screen/ios-invitation", .regular)
        // 48pt page inset, 56pt avatar and a single 24pt gap before the display line.
        let heading = (216..<invitation.height).first { y in
            (0..<invitation.width).contains { x in invitation.bytes[(y * invitation.width + x) * 4] < 60 }
        }
        XCTAssertEqual(try XCTUnwrap(heading), 269, accuracy: 3)
        let button = (0..<invitation.width).filter { x in
            let i = (invitation.width * 458 + x) * 4
            return Int(invitation.bytes[i + 2]) - Int(invitation.bytes[i]) > 75
        }
        XCTAssertEqual(try XCTUnwrap(button.first), (invitation.width - 768) / 2, accuracy: 3)
        XCTAssertEqual(try XCTUnwrap(button.last) - (button.first ?? 0) + 1, 768, accuracy: 3)
        let top = try await frame("sheet/default.placement-top", .regular)
        let panel = (0..<top.height).first { y in top.bytes[(top.width * y + top.width / 2) * 4] > 244 }
        XCTAssertEqual(try XCTUnwrap(panel), (24 + 1180 / 5) * 2, accuracy: 3)
        let signIn = try await frame("screen/phase4", .regular)
        let action = (0..<signIn.width).filter { x in
            ((signIn.height - 155)..<(signIn.height - 100)).contains { y in
                signIn.bytes[4 * (y * signIn.width + x)] < 125
            }
        }
        XCTAssertEqual(try XCTUnwrap(action.first) + (action.last ?? 0), signIn.width, accuracy: 10,
                       "direct action centered in the card")
        let row = try await frame("item/parity", .regular)
        XCTAssertEqual(row.height, 72, "the check button must fit in the padded 36pt row")
        XCTAssertTrue((0..<row.height).contains { y in
            (410..<row.width).contains { x in row.bytes[(y * row.width + x) * 4] < 135 }
        }, "row action still visible")
        let title = try await frame("screen/p5-adaptive.large-title", .compact)
        let first = (0..<title.height).first { y in
            (0..<title.width).contains { x in title.bytes[(y * title.width + x) * 4] < 60 }
        }
        XCTAssertGreaterThan(try XCTUnwrap(first), 112, "compact large title belongs below the 56pt bar")
        for (suffix, width) in [(".width-narrow",520), ("",544), (".width-wide",640)] {
            let sheet = try await frame("sheet/default" + suffix, .regular)
            let white = (0..<sheet.width).filter { x in sheet.bytes[(sheet.width * 160 + x) * 4] > 244 }
            XCTAssertEqual(try XCTUnwrap(white.last) - (white.first ?? 0) + 1, 2 * width, accuracy: 6)
        }
    }

    func testCurrentListRowAndFrameAccessories() async throws {
        let cases = try ConformanceFixtures.load(from: Self.fixtures)
        for size in SizeClass.allCases {
            func pixels(_ id: String) async throws -> (width: Int, height: Int, bytes: [UInt8]) {
                let item = try XCTUnwrap(cases.first { $0.id == id })
                let png = try await render(item, theme: .light, size: size)
                return try XCTUnwrap(Snapshot.pixels(png))
            }
            let list = try await pixels("list/listbox")
            let upper = list.bytes[4 * (list.width * (list.height / 4) + 330)]
            let lower = list.bytes[4 * (list.width * (3 * list.height / 4) + 330)]
            XCTAssertLessThan(upper, lower, "the current row should have its own wash")
            let hint = try await pixels("frame/hint")
            for range in [12..<65, 260..<335, 416..<468] {
                XCTAssertTrue((0..<hint.height).contains { y in range.contains { x in
                    hint.bytes[4 * (hint.width * y + x)] < 145
                } }, "missing lightbulb, key or dismiss control")
            }
        }
    }

    func testAdaptiveComponentsAndTypography() async throws {
        let cases = try ConformanceFixtures.load(from: Self.fixtures)
        for size in SizeClass.allCases {
            func pixels(_ id: String) async throws -> (width: Int, height: Int, bytes: [UInt8]) {
                let item = try XCTUnwrap(cases.first { $0.id == id })
                let png = try await render(item, theme: .light, size: size)
                return try XCTUnwrap(Snapshot.pixels(png))
            }
            let filters = try await pixels("stack/wrap-nested")
            let search = (0..<filters.width).prefix { x in
                filters.bytes[(filters.width * 38 + x) * 4] < 254 || x < 12
            }
            XCTAssertEqual(search.count, size == .compact ? 804 : 512, accuracy: 3)
            let rocket = try await pixels("channelIcon/default.emoji-🚀")
            let span = (0..<rocket.width).filter { x in
                (0..<rocket.height).contains { y in
                    let i = 4 * (y * rocket.width + x)
                    return min(rocket.bytes[i], rocket.bytes[i + 1], rocket.bytes[i + 2]) < 215
                }
            }
            XCTAssertEqual(try XCTUnwrap(span.first), 0, accuracy: 2)
            XCTAssertEqual(span.count, size == .compact ? 32 : 26, accuracy: 2)
            let group = try await pixels("choiceGroup/label-hidden")
            let track = group.bytes[4 * (group.width * 12 + group.width / 8)]
            let selection = group.bytes[4 * (group.width * 12 + 3 * group.width / 8)]
            XCTAssertGreaterThan(selection, track, "the second segment is selected")
            for (id, height) in [("heading/default.level-1",64), ("heading/default",48),
                                 ("heading/default.level-3",40), ("heading/large",56)] {
                let title = try await pixels(id)
                XCTAssertEqual(title.height, height, id)
                XCTAssertGreaterThan(title.bytes.filter { $0 < 100 }.count, 110, id)
            }
            let json = try await pixels("codeBlock/default.json")
            XCTAssertEqual(json.height, 282)
            XCTAssertGreaterThan(json.width, 500)
            XCTAssertTrue((0..<(json.width * json.height)).contains { i in
                let at = i * 4
                return Int(json.bytes[at + 1]) - Int(json.bytes[at]) > 50
            }, "JSON value should be highlighted")
            if size == .compact {
                let card = try await pixels("popover/compact-sheet")
                XCTAssertEqual(card.width, 2 * (402 - 16))
                XCTAssertTrue((20..<100).contains { y in
                    ((card.width - 96)..<(card.width - 16)).contains { x in
                        card.bytes[4 * (card.width * y + x)] < 155
                    }
                }, "the compact card needs its own dismiss button")
                let table = try await pixels("table/g2-frame.frame-band")
                XCTAssertGreaterThanOrEqual(table.height, 3 * 44 * 2)
                for yRange in [88..<205, 230..<340] {
                    XCTAssertTrue(yRange.contains { y in
                        (640..<790).contains { x in table.bytes[4 * (table.width * y + x)] < 120 }
                    }, "keep a visible action for each member")
                }
            }
        }
    }

    func testLightboxDisplaysTheRequestedSlide() async throws {
        let cases = try ConformanceFixtures.load(from: Self.fixtures)
        for id in ["lightbox/default", "lightbox/default.first", "lightbox/default.single"] {
            let item = try XCTUnwrap(cases.first { $0.id == id })
            for size in SizeClass.allCases {
                let data = try await render(item, theme: .light, size: size)
                let image = try XCTUnwrap(Snapshot.pixels(data))
                // The first slide is purple, the second is green. Both have a white center.
                let middle = image.height / 2 * image.width
                let color = (middle + image.width / 5) * 4
                let white = (middle + image.width / 2) * 4
                let expected = id == "lightbox/default" ? [18,183,106] : [127,86,217]
                for channel in 0..<3 {
                    XCTAssertEqual(Int(image.bytes[color + channel]), expected[channel], accuracy: 3, id)
                    XCTAssertGreaterThan(image.bytes[white + channel], 245, id)
                }
            }
        }
    }

    func testBareSearchStartsAtTheLeadingEdge() async throws {
        let cases = try ConformanceFixtures.load(from: Self.fixtures)
        for size in SizeClass.allCases {
            func leading(_ id: String) async throws -> Int {
                let item = try XCTUnwrap(cases.first { $0.id == id })
                let frame = try await render(item, theme: .light, size: size)
                let image = try XCTUnwrap(Snapshot.pixels(frame))
                return try XCTUnwrap((0..<image.width).first { x in
                    (0..<image.height).contains { y in image.bytes[4 * (y * image.width + x)] < 165 }
                })
            }
            let bare = try await leading("searchField/states.appearance-bare")
            let field = try await leading("searchField/states")
            XCTAssertLessThan(bare, 12, "bare input should have no icon or horizontal inset")
            XCTAssertGreaterThan(field, 18, "standard field keeps its leading inset")
        }
    }

    func testStandaloneGlyphsAndOverlayWidths() async throws {
        for item in try ConformanceFixtures.load(from: Self.fixtures) where item.pending == nil {
            switch item.tag {
            case "icon" where item.frame == "inline":
                for size in SizeClass.allCases {
                    let png = try await render(item, theme: .light, size: size)
                    let glyph = try XCTUnwrap(Snapshot.pixels(png))
                    let side = size == .compact ? 40 : 32
                    // The saved-view specimen contains three glyphs with two 8pt gaps.
                    XCTAssertEqual(glyph.width, item.id == "icon/view-look" ? 3 * side + 32 : side, item.id)
                    XCTAssertEqual(glyph.height, side, item.id)
                    XCTAssertTrue(glyph.bytes.contains { $0 < 200 }, "blank icon " + item.id)
                }
            case "toast":
                let png = try await render(item, theme: .light, size: .regular)
                let toast = try XCTUnwrap(Snapshot.pixels(png))
                XCTAssertEqual(toast.width, 704, item.id)
                let ink = (0..<toast.height).contains { y in
                    ((toast.width - 80)..<toast.width).contains { x in toast.bytes[4 * (toast.width * y + x)] < 160 }
                }
                XCTAssertTrue(ink, "dismiss mark missing " + item.id)
            case "heatmap" where item.id == "heatmap/default.empty":
                let png = try await render(item, theme: .light, size: .regular)
                let legend = try XCTUnwrap(Snapshot.pixels(png))
                XCTAssertEqual(legend.height, 64)
                XCTAssertGreaterThan(legend.bytes.filter { $0 < 200 }.count, 200, "missing activity legend")
            case "stepper":
                let png = try await render(item, theme: .light, size: .regular)
                let stepper = try XCTUnwrap(Snapshot.pixels(png))
                // Each completed segment has its own separate, filled interval.
                var filled = 0, on = false
                for x in 0..<stepper.width {
                    let i = ((stepper.height - 4) * stepper.width + x) * 4
                    let active = Int(stepper.bytes[i + 2]) - Int(stepper.bytes[i]) > 75
                    if active && !on { filled += 1 }
                    on = active
                }
                XCTAssertEqual(filled, item.id == "stepper/default.last" ? 6 : 2, item.id)
            default: continue
            }
        }
    }

    func testConformanceSnapshots() async throws {
        let all = try ConformanceFixtures.load(from: Self.fixtures)
        XCTAssertGreaterThan(all.count, 0, "no fixtures at \(Self.fixtures.path)")
        let lanes = env["HAZELUI_LANES"].flatMap { $0.isEmpty ? nil : Set($0.split(separator: ",").map(String.init)) }
        // An ID can contain a literal comma, e.g. a divider labelled with a date.
        let requested = try env["HAZELUI_CASES"].map { raw in
            let ids = try JSONDecoder().decode([String].self, from: Data(raw.utf8))
            let unique = Set(ids)
            XCTAssertEqual(ids.count, unique.count, "duplicate requested cases")
            return unique
        }
        let cases = all.filter { (lanes?.contains($0.lane) ?? true) && (requested?.contains($0.id) ?? true) }
        XCTAssertFalse(cases.isEmpty, "no matching snapshots")
        if let requested { XCTAssertEqual(Set(cases.map(\.id)), requested) }
        let record = env["HAZELUI_RECORD"] == "1"
        var names = Set<String>()
        let capture = env["HAZELUI_CAPTURE"].flatMap { $0.isEmpty ? nil : URL(filePath: $0, directoryHint: .isDirectory) }
        for item in cases {
            let key = item.tag + "/" + Self.fileName(item.id)
            XCTAssertTrue(names.insert(key).inserted, "snapshot file collision: " + key)
        }
        var passed = 0, recorded = 0
        var skipped: [String: Set<String>] = [:]
        var failed: [String] = []

        for c in cases {
            if let lane = c.pending {
                skipped[lane, default: []].insert(c.tag)
                print("HAZELUI_SNAPSHOT skip \(c.id): not implemented: lane \(lane) (\(c.tag), pending)")
                continue
            }
            var missingLanes: [String: String] = [:]
            for theme in Theme.allCases {
                for size in SizeClass.allCases {
                    NotImplementedView.resetDrawn()
                    let image = try await render(c, theme: theme, size: size)
                    if !NotImplementedView.drawn.isEmpty {
                        missingLanes.merge(NotImplementedView.drawn) { a, _ in a }
                        continue
                    }
                    let name = "\(Self.fileName(c.id)).\(theme.rawValue)-\(size.rawValue).png"
                    if let capture {
                        let directory = capture.appending(path: c.tag)
                        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                        try image.write(to: directory.appending(path: name), options: .atomic)
                    }
                    let reference = Self.references.appending(path: c.tag).appending(path: name)
                    if record {
                        try FileManager.default.createDirectory(at: reference.deletingLastPathComponent(), withIntermediateDirectories: true)
                        try image.write(to: reference)
                        recorded += 1
                        continue
                    }
                    guard let expected = try? Data(contentsOf: reference) else {
                        failed.append("\(c.id) \(theme)-\(size): no reference; run with HAZELUI_RECORD=1 and commit \(reference.lastPathComponent)")
                        continue
                    }
                    if let problem = Snapshot.compare(expected, image) {
                        failed.append("\(c.id) \(theme)-\(size): \(problem)")
                        let out = Self.failures.appending(path: c.tag)
                        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
                        try? image.write(to: out.appending(path: name.replacingOccurrences(of: ".png", with: ".actual.png")))
                    } else {
                        passed += 1
                    }
                }
            }
            if !missingLanes.isEmpty {
                failed.append("Missing renderer in required case " + c.id)
                for (tag, lane) in missingLanes { skipped[lane, default: []].insert(tag) }
                print("HAZELUI_SNAPSHOT skip \(c.id): not implemented: \(missingLanes.sorted { $0.key < $1.key }.map { "lane \($0.value) (\($0.key))" }.joined(separator: ", "))")
            }
        }
        for (lane, tags) in skipped.sorted(by: { $0.key < $1.key }) {
            print("HAZELUI_SNAPSHOT not implemented: lane \(lane) (\(tags.sorted().joined(separator: ", ")))")
        }
        print("HAZELUI_SNAPSHOT \(passed) passed, \(recorded) recorded, \(failed.count) failed, \(cases.count) cases; tolerance channel \(Self.channelTolerance), pixels \(Self.pixelTolerance * 100)%")
        for failure in failed { XCTFail(failure) }
        if passed == 0, recorded == 0, failed.isEmpty {
            throw XCTSkip("not implemented: \(skipped.keys.sorted().map { "lane \($0)" }.joined(separator: ", "))")
        }
    }

    /// The case in a window of the size class's width, in the theme; PNG bytes at 2x.
    private func render(_ c: ConformanceCase, theme: Theme, size: SizeClass) async throws -> Data {
        let tree = try ConformanceFixtures.tree(c)
        let width: CGFloat? = c.frame == "inline" ? nil : (c.frame == "sidebar" ? 240 : size.width)
        let root = SnapshotRoot(tree: tree, width: width)
            .environment(\.hzOverlayViewport, CGSize(width: size.width, height: size.screenHeight))
            .environment(\.horizontalSizeClass, size == .regular ? .regular : .compact)
            // One locale for every machine: a date or time drawn in the device's would differ by region.
            .environment(\.locale, Locale(identifier: "en_US"))
        let controller = UIHostingController(rootView: root)
        // No status bar or home indicator insets: a case is drawn edge to edge.
        controller.safeAreaRegions = []
        controller.overrideUserInterfaceStyle = theme == .dark ? .dark : .light
        controller.view.backgroundColor = .systemBackground
        let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene
        let window = self.window ?? scene.map { UIWindow(windowScene: $0) } ?? UIWindow()
        self.window = window
        window.overrideUserInterfaceStyle = controller.overrideUserInterfaceStyle
        window.frame = CGRect(x: 0, y: 0, width: size.width, height: 2000)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        let fitted = controller.sizeThatFits(in: CGSize(width: width ?? size.width, height: 2000))
        let bounds = CGRect(x: 0, y: 0, width: max(1, ceil(fitted.width)), height: max(1, min(2000, ceil(fitted.height))))
        controller.view.frame = bounds
        for _ in 0..<3 {
            controller.view.setNeedsLayout()
            controller.view.layoutIfNeeded()
            try? await Task.sleep(for: .milliseconds(10))
        }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.opaque = true
        // The lightbox draws its viewer in a window of its own: the shot is the viewer, screen sized.
        if let viewer = LightboxPresenter.shared.viewer {
            defer { LightboxPresenter.shared.reset() }
            viewer.overrideUserInterfaceStyle = controller.overrideUserInterfaceStyle
            let screen = CGRect(x: 0, y: 0, width: size.width, height: size.screenHeight)
            viewer.view.frame = screen
            for _ in 0..<3 {
                viewer.view.setNeedsLayout()
                viewer.view.layoutIfNeeded()
                try? await Task.sleep(for: .milliseconds(10))
            }
            return UIGraphicsImageRenderer(bounds: screen, format: format).pngData { context in
                viewer.view.layer.render(in: context.cgContext)
            }
        }
        // `layer.render`, not `drawHierarchy`: the package's test runner has no window scene on screen.
        return UIGraphicsImageRenderer(bounds: bounds, format: format).pngData { context in
            controller.view.layer.render(in: context.cgContext)
        }
    }
}

/// What a snapshot draws: the case's tree, at its frame's width (or its own width when `nil`).
private struct SnapshotRoot: View {
    let tree: Tree
    let width: CGFloat?

    var body: some View {
        TreeView(tree: tree)
            .frame(width: width, alignment: .topLeading)
            .fixedSize(horizontal: width == nil, vertical: true)
    }
}

/// PNG comparison with no dependency: both images into RGBA8 buffers, compared per channel.
enum Snapshot {
    static func pixels(_ data: Data) -> (width: Int, height: Int, bytes: [UInt8])? {
        guard let image = UIImage(data: data)?.cgImage else { return nil }
        let width = image.width, height = image.height
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        let drawn = bytes.withUnsafeMutableBytes { buffer -> Bool in
            guard let context = CGContext(
                data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            ) else { return false }
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        return drawn ? (width, height, bytes) : nil
    }

    /// Nil when within tolerance, else what differs. The tests build without optimisation, where a Swift
    /// loop over a screen's bytes takes seconds: `memcmp` passes over the rows that are equal, which is
    /// nearly all of them, and only a row that differs is compared pixel by pixel.
    static func compare(_ expected: Data, _ actual: Data) -> String? {
        guard let a = pixels(expected), let b = pixels(actual) else { return "could not decode a PNG" }
        guard a.width == b.width, a.height == b.height else { return "size \(b.width)x\(b.height), expected \(a.width)x\(a.height)" }
        var differing = 0, maxDelta = 0
        let rowBytes = a.width * 4
        a.bytes.withUnsafeBytes { x in
            b.bytes.withUnsafeBytes { y in
                guard let xBase = x.baseAddress, let yBase = y.baseAddress else { return }
                for row in stride(from: 0, to: x.count, by: rowBytes)
                where memcmp(xBase + row, yBase + row, rowBytes) != 0 {
                    for i in stride(from: row, to: row + rowBytes, by: 4) {
                        var delta = 0
                        for c in 0..<4 { delta = max(delta, abs(Int(x[i + c]) - Int(y[i + c]))) }
                        maxDelta = max(maxDelta, delta)
                        if delta > SnapshotTests.channelTolerance { differing += 1 }
                    }
                }
            }
        }
        let ratio = Double(differing) / Double(a.width * a.height)
        return ratio <= SnapshotTests.pixelTolerance ? nil : String(format: "%.3f%% of pixels differ (max delta %d)", ratio * 100, maxDelta)
    }
}
