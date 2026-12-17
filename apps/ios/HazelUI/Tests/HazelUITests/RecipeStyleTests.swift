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
}
