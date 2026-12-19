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
        XCTAssertEqual(bar.baseRadius, 8)
        XCTAssertEqual(bar.baseRadiusTop, 0)
        let remove = TesseraTheme.Recipes.button.style(
            part: "remove", options: ["variant": "tag"], sizeClass: .compact)
        XCTAssertEqual(remove.bleedX ?? 0, 0)
        let back = TesseraTheme.Recipes.screen.style(
            part: "back", options: ["surface": "detail"], sizeClass: .regular)
        XCTAssertEqual(back.bleedX ?? 0, 0)
        let edges = TesseraTheme.Style(paddingStart: 10, paddingBottom: 8, marginX: 6, baseRadiusTop: 1)
        let reset = edges.merged(TesseraTheme.Style(baseRadius: 4, paddingX: 0, paddingY: 2, bleedX: 3))
        XCTAssertNil(reset.paddingStart)
        XCTAssertNil(reset.paddingBottom)
        XCTAssertNil(reset.marginX)
        XCTAssertNil(reset.baseRadiusTop)
        XCTAssertEqual(reset.bleedX, 3)
    }

    func testBottomOnlyRadiusPreservesTheInheritedTop() {
        let bottom = TesseraTheme.Style(baseRadiusBottom: 8)
        XCTAssertEqual(bottom.radiusTop, 0)
        XCTAssertEqual(bottom.radius, TesseraTheme.scaledRadius(8))

        let inherited = TesseraTheme.Style(baseRadius: 4).merged(bottom)
        XCTAssertEqual(inherited.radiusTop, TesseraTheme.scaledRadius(4))
        XCTAssertEqual(inherited.radius, TesseraTheme.scaledRadius(8))
        let top = TesseraTheme.Style(baseRadiusTop: 2)
        XCTAssertEqual(top.merged(bottom).radiusTop, TesseraTheme.scaledRadius(2))
        XCTAssertEqual(bottom.merged(top).radius, TesseraTheme.scaledRadius(8))

        let uniform = inherited.merged(TesseraTheme.Style(baseRadius: 6))
        XCTAssertNil(uniform.radiusTop)
        XCTAssertEqual(uniform.radius, TesseraTheme.scaledRadius(6))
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
        XCTAssertEqual(gifRetry.height, TesseraTheme.space["8"])

        let cap = TesseraTheme.Recipes.style(.primitive("ext"), role: "shortcutCap", states: [.emphasized], sizeClass: .compact)
        XCTAssertEqual(cap.color, TesseraTheme.Colors.primary)
    }
}
