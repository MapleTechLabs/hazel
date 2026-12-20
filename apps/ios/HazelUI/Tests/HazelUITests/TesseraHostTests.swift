import SwiftUI
import Tessera
import XCTest
@testable import HazelUI

final class TesseraHostTests: XCTestCase {
    @MainActor
    func testHazelAppleHostRendersAndScopedThemePropagatesToRegisteredControls() async throws {
        var sent: [String] = []
        var capturedDenseSpace: CGFloat?
        var capturedPrimaryColor: Color?

        let host = TesseraHost { sent.append($0) }
        HazelAppleHost.register(on: host)
        host.register("hazel:theme-probe") { ctx in
            capturedDenseSpace = ctx.space("2")
            capturedPrimaryColor = ctx.color("primary")
            ctx.emit("ready", ["tag": ctx.tag])
            return Text(ctx.string("label")).modifier(ctx.styleModifier)
        }

        try host.apply(#"""
        {"v":2,"seq":1,"ops":[
          ["props",0,{"$themes":{
            "root":{"id":"root","space":{"2":8,"3":12},"radius":{"lg":8},"color":{"primary":{"light":[0.411765,0.219608,0.937255,1],"dark":[0.411765,0.219608,0.937255,1]},"fg":{"light":[0.035,0.035,0.044,1],"dark":[0.98,0.98,0.98,1]}}},
            "dense":{"id":"dense","parentId":"root","space":{"2":5,"3":8}}
          }}],
          ["create",1,"ts:box"],["props",1,{"axis":"vertical","theme":"dense"}],
          ["create",2,"hazel:apple-toggle"],["props",2,{"label":"Notifications","checked":true}],["events",2,["change"]],
          ["create",3,"hazel:apple-menu"],["props",3,{"label":"Actions","entries":[{"id":"edit","label":"Edit"},{"id":"delete","label":"Delete","destructive":true}]}],["events",3,["select"]],
          ["create",4,"hazel:apple-date-picker"],["props",4,{"label":"Due Date","value":"2026-06-15"}],["events",4,["change"]],
          ["create",5,"hazel:apple-sheet"],["props",5,{"open":false,"title":"Details"}],["events",5,["dismiss"]],
          ["create",6,"hazel:theme-probe"],["props",6,{"label":"Probe"}],["events",6,["ready"]],
          ["insert",1,2,null],["insert",1,3,null],["insert",1,4,null],["insert",1,5,null],["insert",1,6,null],["insert",0,1,null]
        ]}
        """#)

        let view = TesseraView(host: host).frame(width: 320, height: 240)
        let renderer = ImageRenderer(content: view)
        XCTAssertNotNil(renderer.cgImage)
        XCTAssertEqual(capturedDenseSpace, 5)
        XCTAssertNotNil(capturedPrimaryColor)
        XCTAssertTrue(sent.contains { $0.contains("ready") && $0.contains("hazel:theme-probe") })
    }
}
