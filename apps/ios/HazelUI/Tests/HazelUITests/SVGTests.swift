import SwiftUI
import XCTest
@testable import HazelUI

/// The SVG reader's lengths: a `rect` in percent of the viewport, as a browser draws it.
@MainActor
final class SVGTests: XCTestCase {
    func testRectLengthsInPercentResolveAgainstTheViewport() throws {
        let markup = """
        <svg xmlns="http://www.w3.org/2000/svg" width="64" height="32">\
        <rect x="25%" width="50%" height="100%" rx="4" fill="#7c5cfc"/></svg>
        """
        let image = try XCTUnwrap(SVGImage(markup: markup))
        let rect = try XCTUnwrap(image.shapes.first?.path).boundingRect
        XCTAssertEqual(rect, CGRect(x: 16, y: 0, width: 32, height: 32))
    }

    func testRectLengthsInUserUnitsStayAsGiven() throws {
        let markup = """
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect x="2" y="3" width="10" height="8"/></svg>
        """
        let image = try XCTUnwrap(SVGImage(markup: markup))
        XCTAssertEqual(try XCTUnwrap(image.shapes.first?.path).boundingRect, CGRect(x: 2, y: 3, width: 10, height: 8))
    }
}
