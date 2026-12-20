import XCTest
@testable import HazelUI

/// The recipe resolver (`TesseraTheme.Recipe.style`) against the web's selectors.
final class RecipeStyleTests: XCTestCase {
    private func chip(_ states: Set<TesseraTheme.State>) -> TesseraTheme.Style {
        TesseraTheme.Recipes.button.style(options: ["variant": "chip"], states: states, sizeClass: .compact)
    }

    /// The web's `:active:not([data-selected])`: a chosen chip keeps its tint under the finger and the
    /// pointer, where its `pressed` and `hover` would grey it.
    func testSelectedChipKeepsItsLookWhilePressedOrHovered() {
        let selected = chip([.selected])
        XCTAssertEqual(selected.background, TesseraTheme.Colors.chipSelected)
        for interaction: TesseraTheme.State in [.pressed, .hover] {
            let style = chip([.selected, interaction])
            XCTAssertEqual(style.background, selected.background, "\(interaction)")
            XCTAssertEqual(style.color, selected.color, "\(interaction)")
            XCTAssertEqual(style.borderColor, selected.borderColor, "\(interaction)")
        }
    }

    /// The rule is `selected`'s alone: an unselected chip still answers a press.
    func testUnselectedChipAnswersAPress() {
        XCTAssertEqual(chip([.pressed]).background, TesseraTheme.Colors.secondary)
        XCTAssertNotEqual(chip([.pressed]).background, chip([]).background)
    }

    func testLayerOverridesResetInsetsAndPreserveUnevenCorners() {
        let bar = TesseraTheme.Recipes.banner.style(options: ["style": "bar"], sizeClass: .compact)
        XCTAssertEqual(bar.radiusBottomStart, 8)
        XCTAssertEqual(bar.radiusBottomEnd, 8)
        XCTAssertEqual(bar.radiusTopStart, 0)
        XCTAssertEqual(bar.radiusTopEnd, 0)
        let remove = TesseraTheme.Recipes.button.style(
            part: "remove", options: ["variant": "tag"], sizeClass: .compact)
        XCTAssertEqual(remove.bleedX ?? 0, 0)
        let back = TesseraTheme.Recipes.screen.style(
            part: "back", options: ["surface": "detail"], sizeClass: .regular)
        XCTAssertEqual(back.bleedX ?? 0, 0)
        var edges = TesseraTheme.Style()
        edges.paddingStart = 10
        edges.paddingBottom = 8
        edges.marginStart = 6
        edges.marginEnd = 6
        edges.radiusTopStart = 1
        edges.radiusTopEnd = 1
        var override = TesseraTheme.Style(paddingY: 2, baseRadius: 4)
        override.paddingStart = 0
        override.paddingEnd = 0
        override.marginStart = -3
        override.marginEnd = -3
        let reset = edges.merged(override)
        XCTAssertEqual(reset.paddingStart, 0)
        XCTAssertEqual(reset.paddingBottom, 2)
        XCTAssertEqual(reset.radiusTopStart, 4)
        XCTAssertNil(reset.radiusTop)
        XCTAssertEqual(reset.bleedX, 3)
    }

    func testBottomOnlyRadiusPreservesTheInheritedTop() {
        var bottom = TesseraTheme.Style()
        bottom.radiusBottomStart = 8
        bottom.radiusBottomEnd = 8
        XCTAssertNil(bottom.radiusTopStart)
        XCTAssertEqual(bottom.radiusBottomStart, 8)
        XCTAssertNotNil(bottom.unevenShape)

        let inherited = TesseraTheme.Style(baseRadius: 4).merged(bottom)
        XCTAssertEqual(inherited.radiusTopStart, 4)
        XCTAssertEqual(inherited.radiusBottomStart, 8)
        XCTAssertEqual(inherited.radiusTop, 4)

        var top = TesseraTheme.Style()
        top.radiusTopStart = 2
        top.radiusTopEnd = 2
        XCTAssertEqual(top.merged(bottom).radiusTopStart, 2)
        XCTAssertEqual(bottom.merged(top).radiusBottomStart, 8)

        let uniform = inherited.merged(TesseraTheme.Style(baseRadius: 6))
        XCTAssertNil(uniform.radiusTop)
        XCTAssertNil(uniform.unevenShape)
        XCTAssertEqual(uniform.radius, 6)
    }

    /// Tessera v2 surfaces remap tokens with transitive closure resolved at codegen time.
    func testMediaSurfaceRemapsForegroundAndBackground() {
        let baseFg = TesseraTheme.Colors.fg.resolved(for: .base)
        let mediaFg = TesseraTheme.Colors.fg.resolved(for: .media)
        XCTAssertNotEqual(baseFg.light, mediaFg.light)
        XCTAssertEqual(mediaFg.light, TesseraTheme.RGBA(1, 1, 1, 1))
        XCTAssertEqual(mediaFg.dark, TesseraTheme.RGBA(1, 1, 1, 1))
    }

    /// Tessera v2 uniform `RecipeTarget` resolves primitive, extension, and role recipes cleanly.
    func testRecipeTargetResolvesExtensionsAndRoles() {
        let callVideo = TesseraTheme.Recipes.resolve(.`extension`("CallVideo"))
        XCTAssertNotNil(callVideo)
        let callVideoStyle = callVideo?.style(sizeClass: .compact)
        XCTAssertEqual(callVideoStyle?.marginX, 0)
        XCTAssertEqual(callVideoStyle?.marginBottom, 0)
        XCTAssertEqual(callVideoStyle?.fill, true)

        let gifRetry = TesseraTheme.Recipes.style(.role("gifRetry"), sizeClass: .compact)
        XCTAssertEqual(gifRetry.height?.pointsValue, TesseraTheme.space["8"])

        let cap = TesseraTheme.Recipes.style(.primitive("ext"), role: "shortcutCap", states: [.emphasized], sizeClass: .compact)
        XCTAssertEqual(cap.color, TesseraTheme.Colors.primary)
    }
}
