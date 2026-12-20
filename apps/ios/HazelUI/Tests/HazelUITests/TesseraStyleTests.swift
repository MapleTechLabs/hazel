import SwiftUI
import XCTest
@testable import HazelUI

final class TesseraStyleTests: XCTestCase {
    func testGeneratedThemesResolveScopedTokens() {
        XCTAssertEqual(TesseraTheme.space("2", theme: .root), 8)
        XCTAssertEqual(TesseraTheme.space("2", theme: .dense), 5)
        XCTAssertEqual(TesseraTheme.duration("fast", theme: .root), 150)
        XCTAssertEqual(TesseraTheme.duration("fast", theme: .dense), 75)
        XCTAssertEqual(TesseraTheme.colorScheme(for: .root), nil)
        XCTAssertEqual(TesseraTheme.colorScheme(for: .dark), .dark)
        XCTAssertEqual(TesseraTheme.colorScheme(for: .light), .light)
        XCTAssertEqual(TesseraTheme.colorScheme(for: .media), .dark)

        // `.media` overrides fg/bg for dark-over-photo chrome while inheriting unspecified tokens from `.root`.
        let mediaFg = TesseraTheme.color(TesseraTheme.Colors.fg, theme: .media)
        XCTAssertEqual(mediaFg.light.r, 1, accuracy: 0.001)
        XCTAssertEqual(mediaFg.light.g, 1, accuracy: 0.001)
        XCTAssertEqual(mediaFg.light.b, 1, accuracy: 0.001)
        let mediaBg = TesseraTheme.color(TesseraTheme.Colors.bg, theme: .media)
        XCTAssertEqual(mediaBg.light.r, 0, accuracy: 0.001)
        XCTAssertEqual(mediaBg.light.g, 0, accuracy: 0.001)
        XCTAssertEqual(mediaBg.light.b, 0, accuracy: 0.001)
    }

    func testChipSelectedPrecedenceOverHoverAndPress() {
        let chip = HazelControlStyles.button.style(
            options: ["variant": "chip"], states: [.selected, .hover], sizeClass: .compact)
        XCTAssertEqual(chip.background, HazelColor.token(TesseraTheme.Colors.chip_selected))
        XCTAssertEqual(chip.borderColor, HazelColor.token(TesseraTheme.Colors.chip_selected_border))
        XCTAssertEqual(chip.color, HazelColor.token(TesseraTheme.Colors.fg))

        let pressedChip = HazelControlStyles.button.style(
            options: ["variant": "chip"], states: [.selected, .pressed], sizeClass: .compact)
        XCTAssertEqual(pressedChip.background, HazelColor.token(TesseraTheme.Colors.chip_selected))

        let unselectedHover = HazelControlStyles.button.style(
            options: ["variant": "chip"], states: [.hover], sizeClass: .compact)
        XCTAssertEqual(unselectedHover.background, HazelColor.token(TesseraTheme.Colors.secondary))
    }

    func testDisabledAndLoadingInertness() {
        let idle = HazelControlStyles.button.style(
            options: ["variant": "primary"], states: [.disabled], sizeClass: .compact)
        let hovered = HazelControlStyles.button.style(
            options: ["variant": "primary"], states: [.disabled, .hover, .pressed], sizeClass: .compact)
        XCTAssertEqual(hovered.background, idle.background)
        XCTAssertEqual(hovered.opacity, idle.opacity)

        let loading = HazelControlStyles.button.style(
            options: ["variant": "primary"], states: [.loading], sizeClass: .compact)
        let loadingPressed = HazelControlStyles.button.style(
            options: ["variant": "primary"], states: [.loading, .pressed], sizeClass: .compact)
        XCTAssertEqual(loadingPressed.background, loading.background)
    }

    func testChoiceGroupCardUsesAppearanceOptionAndPartState() {
        let selected = HazelControlStyles.choiceGroup.style(
            part: "option", options: ["appearance": "cards"],
            partStates: ["option": [.selected, .hover]], sizeClass: .compact)
        XCTAssertEqual(selected.background, HazelColor.token(TesseraTheme.Colors.primary_subtle))
        XCTAssertEqual(selected.ring?.color, HazelColor.token(TesseraTheme.Colors.primary))

        let disabledSelected = HazelControlStyles.choiceGroup.style(
            part: "option", options: ["appearance": "cards"],
            states: [.disabled], partStates: ["option": [.selected, .hover]], sizeClass: .compact)
        XCTAssertEqual(disabledSelected.background, HazelColor.token(TesseraTheme.Colors.primary_subtle))
    }

    func testUnevenCornersAndScaledRadii() {
        let pinned = HazelControlStyles.message.style(flags: ["pinned"], sizeClass: .compact)
        XCTAssertNotNil(pinned.unevenShape)
        XCTAssertEqual(pinned.radiusTopStart, 0)
        XCTAssertGreaterThan(pinned.radiusTopEnd ?? 0, 0)
        XCTAssertEqual(pinned.radiusBottomStart, 0)
        XCTAssertGreaterThan(pinned.radiusBottomEnd ?? 0, 0)
    }

    @MainActor
    func testRuntimePaletteOverridesAndRestores() {
        let original = TesseraTheme.Runtime.shared.palette
        defer { TesseraTheme.Runtime.shared.install(original) }

        let custom = TesseraTheme.Palette(
            radiusScale: 1.5,
            colors: [
                TesseraTheme.Colors.primary: .init(
                    light: TesseraTheme.RGBA(0.2, 0.4, 0.8, 1),
                    dark: TesseraTheme.RGBA(0.3, 0.5, 0.9, 1)
                )
            ]
        )
        TesseraTheme.Runtime.shared.install(custom)
        let resolved = TesseraTheme.resolvedColor(TesseraTheme.Colors.primary)
        XCTAssertEqual(resolved.light.r, 0.2, accuracy: 0.001)
        XCTAssertEqual(resolved.dark.b, 0.9, accuracy: 0.001)
        XCTAssertEqual(TesseraTheme.resolvedRadius("lg"), 12, accuracy: 0.001)
        XCTAssertEqual(TesseraTheme.resolvedRadius("full"), 9999, accuracy: 0.001)
    }
}
