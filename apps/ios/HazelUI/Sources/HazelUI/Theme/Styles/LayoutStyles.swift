import CoreGraphics
import SwiftUI

extension HazelControlStyles {
    public static let divider = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.width = .full
            s.minHeight = .points(1)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.border)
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
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.whitespace = "nowrap"
        }
        if part == nil && flags.contains("labelled") {
            s.layout = .row
            s.align = .center
            s.columnGap = 12
            s.material = nil; s.background = HazelColor.clear
        }
        return s
    })

    public static let frame = HazelStyleSheet(
        defaults: ["surface": "card"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.rowGap = 16
        }
        if part == "footer" {
            s.layout = .row
            s.align = .center
            s.columnGap = 16
            s.paddingTop = 16
        }
        if part == nil && opts["surface"] == "card" {
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == nil && opts["surface"] == "card" && sizeClass == .regular {
            s.paddingTop = 24
            s.paddingBottom = 24
            s.paddingStart = 24
            s.paddingEnd = 24
        }
        if part == nil && opts["surface"] == "tile" {
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == nil && opts["surface"] == "tile" && sizeClass == .regular {
            s.paddingTop = 20
            s.paddingBottom = 20
            s.paddingStart = 20
            s.paddingEnd = 20
        }
        if part == nil && opts["surface"] == "danger" {
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
            s.borderColor = HazelColor.token(TesseraTheme.Colors.danger_subtle)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == nil && opts["surface"] == "danger" && sizeClass == .regular {
            s.paddingTop = 24
            s.paddingBottom = 24
            s.paddingStart = 24
            s.paddingEnd = 24
        }
        if part == nil && opts["surface"] == "muted" {
            s.rowGap = 8
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == nil && opts["surface"] == "inset" {
            s.rowGap = 12
            s.paddingTop = 10
            s.paddingBottom = 10
            s.paddingStart = 12
            s.paddingEnd = 12
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.border), width: 1, inset: true)
        }
        if part == nil && opts["surface"] == "row" {
            s.justify = .center
            s.rowGap = 4
            s.minHeight = .points(32)
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 12
            s.paddingEnd = 12
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.border), width: 1, inset: true)
        }
        if part == nil && opts["surface"] == "flush" {
            s.rowGap = 0
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == nil && opts["surface"] == "hint" {
            s.rowGap = 8
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 10
            s.paddingEnd = 10
            s.marginBottom = 4
            s.marginStart = 8
            s.marginEnd = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary_half)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == nil && opts["surface"] == "overlay" {
            s.rowGap = 8
        }
        return s
    })

    public static let grid = HazelStyleSheet(
        defaults: ["columns": "auto", "compact": "1", "density": "regular"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.width = .full
        }
        if part == nil && opts["density"] == "tight" {
            s.columnGap = 2
            s.rowGap = 2
        }
        if part == nil && opts["density"] == "snug" {
            s.columnGap = 6
            s.rowGap = 6
        }
        if part == nil && opts["density"] == "compact" {
            s.columnGap = 8
            s.rowGap = 8
        }
        if part == nil && opts["density"] == "cozy" {
            s.columnGap = 12
            s.rowGap = 12
        }
        if part == nil && opts["density"] == "regular" {
            s.columnGap = 16
            s.rowGap = 16
        }
        if part == nil && opts["density"] == "relaxed" {
            s.columnGap = 24
            s.rowGap = 24
        }
        if part == nil && opts["density"] == "none" {
            s.columnGap = 0
            s.rowGap = 0
        }
        if part == nil && opts["density"] == "loose" {
            s.columnGap = 20
            s.rowGap = 20
        }
        return s
    })

    public static let scroll = HazelStyleSheet(
        defaults: ["axis": "vertical", "inset": "none"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.grow = true
            s.shrink = true
            s.minHeight = .points(0)
        }
        if part == nil && opts["axis"] == "vertical" {
            s.layout = .column
            s.overflow = .scrollY
        }
        if part == nil && opts["axis"] == "horizontal" {
            s.layout = .row
            s.overflow = .scrollX
        }
        if part == nil && opts["inset"] == "page" {
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == nil && opts["inset"] == "bar" {
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        return s
    })

    public static let spacer = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.grow = true
            s.shrink = true
        }
        return s
    })

    public static let stack = HazelStyleSheet(
        defaults: ["axis": "vertical", "density": "regular", "align": "stretch", "inset": "none"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
        }
        if part == nil && opts["axis"] == "vertical" {
            s.layout = .column
        }
        if part == nil && opts["axis"] == "horizontal" {
            s.layout = .row
        }
        if part == nil && opts["axis"] == "reflow" {
            s.layout = .column
        }
        if part == nil && opts["axis"] == "reflow" && sizeClass == .regular {
            s.layout = .row
            s.align = .center
        }
        if part == nil && opts["density"] == "tight" {
            s.columnGap = 2
            s.rowGap = 2
        }
        if part == nil && opts["density"] == "snug" {
            s.columnGap = 6
            s.rowGap = 6
        }
        if part == nil && opts["density"] == "compact" {
            s.columnGap = 8
            s.rowGap = 8
        }
        if part == nil && opts["density"] == "cozy" {
            s.columnGap = 12
            s.rowGap = 12
        }
        if part == nil && opts["density"] == "regular" {
            s.columnGap = 16
            s.rowGap = 16
        }
        if part == nil && opts["density"] == "relaxed" {
            s.columnGap = 24
            s.rowGap = 24
        }
        if part == nil && opts["density"] == "none" {
            s.columnGap = 0
            s.rowGap = 0
        }
        if part == nil && opts["density"] == "loose" {
            s.columnGap = 20
            s.rowGap = 20
        }
        if part == nil && opts["align"] == "start" {
            s.align = .start
        }
        if part == nil && opts["align"] == "center" {
            s.align = .center
        }
        if part == nil && opts["align"] == "end" {
            s.align = .end
            s.textAlign = .end
        }
        if part == nil && opts["inset"] == "page" {
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == nil && opts["inset"] == "bar" {
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == nil && flags.contains("wrap") {
            s.wrap = true
        }
        if part == nil && flags.contains("pinned") {
            s.paddingTop = 16
            s.paddingBottom = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
        }
        if part == nil && flags.contains("regularOnly") && sizeClass == .compact {
            s.hidden = true
        }
        if part == nil && flags.contains("compactOnly") && sizeClass == .regular {
            s.hidden = true
        }
        return s
    })

    public static let callStage = HazelStyleSheet(
        defaults: ["layout": "gallery"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "header" {
            s.layout = .column
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 12
            s.paddingEnd = 12
        }
        if part == "tiles" {
            s.columnGap = 8
            s.rowGap = 8
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 12
            s.paddingEnd = 12
        }
        if part == "strip" {
            s.layout = .row
            s.columnGap = 8
            s.paddingTop = 4
            s.paddingStart = 12
            s.paddingEnd = 12
            s.overflow = .scrollX
        }
        if part == "controls" {
            s.layout = .column
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 12
            s.paddingEnd = 12
        }
        if part == nil {
            s.width = .full
            s.height = .full
            s.overflow = .clip
        }
        if part == "header" {
            s.minWidth = .points(0)
        }
        if part == "tiles" {
            s.layout = .row
            s.wrap = true
            s.justify = .center
            s.minWidth = .points(0)
            s.minHeight = .points(0)
            s.overflow = .clip
        }
        if part == "strip" {
            s.minWidth = .points(0)
            s.scrollbar = "hidden"
        }
        if part == "controls" {
            s.minWidth = .points(0)
        }
        if part == "header" && sizeClass == .regular {
            s.justify = .center
            s.minHeight = .points(56)
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 16
            s.paddingEnd = 16
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "tiles" && sizeClass == .regular {
            s.columnGap = 12
            s.rowGap = 12
            s.paddingTop = 12
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == "strip" && sizeClass == .regular {
            s.columnGap = 12
            s.paddingTop = 8
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == "controls" && sizeClass == .regular {
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == "tiles" && opts["layout"] == "spotlight" {
            s.wrap = false
            s.align = .stretch
        }
        return s
    })
}
