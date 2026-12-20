import CoreGraphics
import SwiftUI

extension HazelControlStyles {
    public static let list = HazelStyleSheet(
        defaults: ["anchor": "start"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.width = .full
        }
        if part == "viewport" {
            s.width = .full
        }
        if part == "content" {
            s.paddingTop = 8
            s.paddingBottom = 8
        }
        if part == "loadingStart" {
            s.layout = .row
            s.justify = .center
            s.columnGap = 4
            s.paddingTop = 12
            s.paddingBottom = 12
        }
        if part == "loadingEnd" {
            s.layout = .row
            s.justify = .center
            s.columnGap = 4
            s.paddingTop = 12
            s.paddingBottom = 12
        }
        if part == "overlay" {
            s.columnGap = 8
        }
        if part == "content" && opts["anchor"] == "end" {
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        return s
    })

    public static let listDivider = HazelStyleSheet(
        defaults: ["kind": "date"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.align = .center
            s.width = .full
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == "lineStart" {
            s.grow = true
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "lineEnd" {
            s.grow = true
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "label" {
            s.shrink = false
            s.text = "caption"
            s.whitespace = "nowrap"
        }
        if part == "label" && opts["kind"] == "date" {
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.35), inset: false)])
            s.font = "mono"
        }
        if part == nil && opts["kind"] == "unread" {
            s.columnGap = 8
        }
        if part == "lineStart" && opts["kind"] == "unread" {
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.danger)
        }
        if part == "label" && opts["kind"] == "unread" {
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 8
            s.paddingEnd = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.danger_subtle), width: 1, inset: true)
            s.weight = 500
        }
        return s
    })

    public static let table = HazelStyleSheet(
        defaults: ["frame": "none", "rowActions": "lastCell"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.width = .full
        }
        if part == "grid" {
            s.width = .full
        }
        if part == "headCell" {
            s.paddingStart = 12
            s.paddingEnd = 12
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
            s.text = "caption"
            s.weight = 500
            s.whitespace = "nowrap"
        }
        if part == "sort" {
            s.layout = .inlineRow
            s.align = .center
            s.columnGap = 4
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.transition = 0.15
        }
        if part == "sortMark" {
            s.layout = .inlineRow
            s.align = .center
            s.justify = .center
            s.width = .points(16)
            s.height = .points(16)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == "selectCell" {
            s.paddingStart = 16
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "skeletonCell" {
            s.paddingStart = 12
            s.paddingEnd = 12
        }
        if part == "skeletonBar" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == nil && opts["frame"] == "card" {
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        return s
    })

    public static let tableCell = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.paddingStart = 12
            s.paddingEnd = 12
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
            s.numeric = true
        }
        return s
    })

    public static let tableRow = HazelStyleSheet(
        inert: [.selected, .disabled],
        resolve: { part, _, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == "selectCell" {
            s.paddingStart = 16
        }
        if part == "heading" {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 16
            s.paddingEnd = 16
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary_band)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.weight = 500
        }
        if part == "actions" {
            s.layout = .row
            s.align = .center
            s.columnGap = 4
        }
        if part == nil && flags.contains("current") {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
        }
        if part == nil && flags.contains("footer") {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
        }
        if part == nil && activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.row_selected)
        }
        if part == nil && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        if part == nil && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
        }
        if part == nil && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
        }
        return s
    })
}
