import SwiftUI
import UIKit
import XCTest
@testable import HazelUI

/// The composer's text view under a keyboard that composes words (Japanese, Chinese, Korean): the
/// marked text is the keyboard's, not the user's, until it is accepted.
@MainActor
final class ComposerTests: XCTestCase {
    private func composer() -> (ComposerUITextView, RevisionedText, ComposerTextView.Coordinator, UIWindow) {
        let input = RevisionedText()
        let parent = ComposerTextView(
            input: input, focused: .constant(true),
            style: ComposerMarkup.Style(font: .systemFont(ofSize: 17), color: .label, lineSpacing: 0,
                                        mentionColor: .tintColor, mentionBackground: .clear),
            names: [:], lineHeight: 22, maxLines: 8, disabled: false, suggesting: false
        ) { _ in true }
        let coordinator = parent.makeCoordinator()
        let view = ComposerUITextView()
        view.delegate = coordinator
        coordinator.view = view
        coordinator.parent = parent
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 320, height: 200))
        window.addSubview(view)
        view.frame = window.bounds
        window.makeKeyAndVisible()
        XCTAssertTrue(view.becomeFirstResponder())
        return (view, input, coordinator, window)
    }

    /// What UIKit tells the delegate after a keyboard edit (programmatic edits tell it nothing).
    private func typed(_ view: UITextView, _ coordinator: ComposerTextView.Coordinator) {
        coordinator.textViewDidChange(view)
        coordinator.textViewDidChangeSelection(view)
    }

    private func hasReturn(_ view: UITextView) -> Bool {
        (view.keyCommands ?? []).contains { $0.input == "\r" }
    }

    func testMarkedTextIsNotTypedUntilAccepted() {
        let (view, input, coordinator, window) = composer()
        defer { window.isHidden = true }
        view.insertText("hi ")
        typed(view, coordinator)
        XCTAssertEqual(input.text, "hi ")
        XCTAssertTrue(hasReturn(view))

        view.setMarkedText("か", selectedRange: NSRange(location: 1, length: 0))
        typed(view, coordinator)
        view.setMarkedText("かん", selectedRange: NSRange(location: 2, length: 0))
        typed(view, coordinator)
        XCTAssertNotNil(view.markedTextRange)
        XCTAssertEqual(input.text, "hi ", "a candidate never reaches the Model")
        XCTAssertFalse(hasReturn(view), "Return accepts the word, it does not send")

        // Accepting the word as typed changes no text: only the selection event follows.
        view.unmarkText()
        coordinator.textViewDidChangeSelection(view)
        XCTAssertNil(view.markedTextRange)
        XCTAssertEqual(input.text, "hi かん")
        XCTAssertTrue(hasReturn(view))
    }

    func testReplacingMarkedTextTypesTheAcceptedWord() {
        let (view, input, coordinator, window) = composer()
        defer { window.isHidden = true }
        view.setMarkedText("かん", selectedRange: NSRange(location: 2, length: 0))
        typed(view, coordinator)
        XCTAssertEqual(input.text, "")
        // Picking a candidate replaces the marked range with the chosen word.
        if let marked = view.markedTextRange { view.replace(marked, withText: "漢") }
        typed(view, coordinator)
        XCTAssertNil(view.markedTextRange)
        XCTAssertEqual(input.text, "漢")
    }
}
