import XCTest
@testable import HazelUI

/// The recipe resolver (`HazelTheme.Recipe.style`) against the web's selectors.
final class RecipeStyleTests: XCTestCase {
    private func chip(_ states: Set<HazelTheme.State>) -> HazelTheme.Style {
        HazelTheme.Recipes.button.style(options: ["variant": "chip"], states: states, sizeClass: .compact)
    }

    /// The web's `:active:not([data-selected])`: a chosen chip keeps its tint under the finger and the
    /// pointer, where its `pressed` and `hover` would grey it.
    func testSelectedChipKeepsItsLookWhilePressedOrHovered() {
        let selected = chip([.selected])
        XCTAssertEqual(selected.background, HazelTheme.Colors.chipSelected)
        for interaction: HazelTheme.State in [.pressed, .hover] {
            let style = chip([.selected, interaction])
            XCTAssertEqual(style.background, selected.background, "\(interaction)")
            XCTAssertEqual(style.color, selected.color, "\(interaction)")
            XCTAssertEqual(style.borderColor, selected.borderColor, "\(interaction)")
        }
    }

    /// The rule is `selected`'s alone: an unselected chip still answers a press.
    func testUnselectedChipAnswersAPress() {
        XCTAssertEqual(chip([.pressed]).background, HazelTheme.Colors.secondary)
        XCTAssertNotEqual(chip([.pressed]).background, chip([]).background)
    }
}
