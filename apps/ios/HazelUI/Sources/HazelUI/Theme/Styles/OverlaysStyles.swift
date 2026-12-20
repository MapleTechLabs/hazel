import CoreGraphics
import SwiftUI

extension HazelControlStyles {
    public static let commandPalette = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .contents
        }
        if part == "panel" {
            s.layout = .column
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.baseRadiusTopStart = 16
            s.baseRadiusTopEnd = 16
            s.baseRadiusBottomStart = 16
            s.baseRadiusBottomEnd = 16
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: TesseraTheme.RGBA(0.321182, 0.32109, 0.362108, 0.15), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 8, blur: 16, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.08), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 28, blur: 64, spread: -12, color: TesseraTheme.RGBA(0, 0, 0, 0.22), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: TesseraTheme.RGBA(1, 1, 1, 0.085), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.06), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 8, blur: 16, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.45), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 28, blur: 64, spread: -12, color: TesseraTheme.RGBA(0, 0, 0, 0.7), inset: false)])
        }
        if part == "field" {
            s.layout = .row
            s.align = .center
            s.width = .full
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 10
            s.paddingEnd = 10
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "fieldIcon" {
            s.shrink = false
            s.width = .points(20)
            s.height = .points(20)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "input" {
            s.grow = true
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 10
            s.paddingEnd = 10
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "body"
        }
        if part == "escape" {
            s.layout = .inlineRow
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.minHeight = .points(22)
            s.paddingStart = 6
            s.paddingEnd = 6
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
            s.text = "kbd"
            s.weight = 500
            s.whitespace = "nowrap"
        }
        if part == "results" {
            s.layout = .column
            s.rowGap = 12
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 8
            s.paddingEnd = 8
        }
        if part == "group" {
            s.layout = .column
            s.rowGap = 1
        }
        if part == "groupTitle" {
            s.minWidth = .points(0)
            s.paddingStart = 12
            s.paddingEnd = 12
            s.marginBottom = 4
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.weight = 500
            s.lineClamp = 1
        }
        if part == "item" {
            s.layout = .row
            s.align = .center
            s.columnGap = 10
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 12
            s.paddingEnd = 12
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "body"
            s.leading = .points(24)
        }
        if part == "itemIcon" {
            s.shrink = false
            s.width = .points(24)
            s.height = .points(24)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
        }
        if part == "itemFace" {
            s.shrink = false
            s.width = .points(24)
            s.height = .points(24)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.text = "micro"
            s.weight = 500
        }
        if part == "itemLabel" {
            s.grow = true
            s.minWidth = .points(0)
            s.lineClamp = 1
        }
        if part == "itemDescription" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
            s.lineClamp = 1
        }
        if part == "itemShortcut" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "tiny"
            s.leading = .points(24)
            s.whitespace = "nowrap"
        }
        if part == "empty" {
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
            s.textAlign = .center
        }
        if part == "header" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 10
            s.paddingEnd = 10
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "back" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(24)
            s.height = .points(24)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.transition = 0.15
        }
        if part == "title" {
            s.grow = true
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
            s.weight = 600
            s.lineClamp = 1
        }
        if part == "content" {
            s.layout = .column
            s.rowGap = 12
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 12
            s.paddingEnd = 12
        }
        if part == "panel" && sizeClass == .regular {
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "input" && sizeClass == .regular {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 8
            s.paddingEnd = 8
        }
        if part == "groupTitle" && sizeClass == .regular {
            s.paddingStart = 10
            s.paddingEnd = 10
        }
        if part == "item" && sizeClass == .regular {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 10
            s.paddingEnd = 10
        }
        if part == "itemIcon" && sizeClass == .regular {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == "itemFace" && sizeClass == .regular {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == "content" && sizeClass == .regular {
            s.paddingTop = 10
            s.paddingBottom = 10
            s.paddingStart = 10
            s.paddingEnd = 10
        }
        return s
    })

    public static let contextMenu = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .contents
        }
        if part == "panel" {
            s.layout = .column
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 4
            s.paddingEnd = 4
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.14), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.05), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.4), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.6), inset: false)])
        }
        if part == "group" {
            s.layout = .column
        }
        if part == "groupTitle" {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 10
            s.paddingEnd = 10
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.weight = 500
        }
        if part == "groupSubtitle" {
            s.minWidth = .points(0)
            s.paddingStart = 10
            s.paddingEnd = 10
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "body"
            s.lineClamp = 1
        }
        if part == "separator" {
            s.paddingTop = 2
            s.paddingBottom = 2
            s.marginBottom = 4
            s.marginStart = 4
            s.marginEnd = 4
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.separator)
        }
        if part == "item" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.minHeight = .points(36)
            s.paddingStart = 10
            s.paddingEnd = 10
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "body"
        }
        if part == "itemIcon" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "itemLabel" {
            s.grow = true
            s.minWidth = .points(0)
            s.lineClamp = 1
        }
        if part == "itemCheck" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "itemChevron" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "itemShortcut" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "itemRange" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.grow = true
        }
        if part == "itemRangeValue" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.numeric = true
        }
        if part == "itemRangeTrack" {
            s.width = .full
            s.minHeight = .points(6)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "itemRangeFill" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "itemRangeThumb" {
            s.width = .points(16)
            s.height = .points(16)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.toggle_thumb)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.thumb_edge)
            s.borderWidth = 1
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.35), inset: false)])
        }
        if part == "content" {
            s.layout = .contents
        }
        if part == "item" && sizeClass == .regular {
            s.minHeight = .points(32)
            s.text = "label"
        }
        return s
    })

    public static let dialog = HazelStyleSheet(
        defaults: ["size": "regular", "iconTone": "accent"],
        resolve: { part, opts, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .contents
        }
        if part == "panel" {
            s.layout = .column
            s.rowGap = 16
            s.paddingTop = 24
            s.paddingBottom = 24
            s.paddingStart = 24
            s.paddingEnd = 24
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.baseRadiusTopStart = 16
            s.baseRadiusTopEnd = 16
            s.baseRadiusBottomStart = 16
            s.baseRadiusBottomEnd = 16
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: TesseraTheme.RGBA(0.035374, 0.035359, 0.044318, 0.08), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 8, blur: 16, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.08), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 28, blur: 64, spread: -12, color: TesseraTheme.RGBA(0, 0, 0, 0.22), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: TesseraTheme.RGBA(0.980256, 0.980256, 0.980256, 0.1), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.06), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 8, blur: 16, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.45), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 28, blur: 64, spread: -12, color: TesseraTheme.RGBA(0, 0, 0, 0.7), inset: false)])
        }
        if part == "header" {
            s.layout = .column
            s.rowGap = 4
        }
        if part == "icon" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == "heading" {
            s.layout = .column
            s.rowGap = 4
        }
        if part == "title" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "modalTitle"
            s.weight = 600
        }
        if part == "description" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "modalText"
        }
        if part == "close" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.width = .points(32)
            s.height = .points(32)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.transition = 0.15
        }
        if part == "content" {
            s.rowGap = 16
        }
        if part == "actions" {
            s.columnGap = 12
            s.rowGap = 12
            s.paddingTop = 4
        }
        if part == "secondaryActions" {
            s.columnGap = 12
            s.rowGap = 12
            s.paddingTop = 4
        }
        if part == "panel" && sizeClass == .regular {
            s.rowGap = 24
            s.paddingTop = 32
            s.paddingBottom = 32
            s.paddingStart = 32
            s.paddingEnd = 32
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "close" && sizeClass == .regular {
            s.width = .points(28)
            s.height = .points(28)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "actions" && sizeClass == .regular {
            s.paddingTop = 12
        }
        if part == "secondaryActions" && sizeClass == .regular {
            s.paddingTop = 12
        }
        if part == "panel" && opts["size"] == "fullscreen" {
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "header" && opts["iconTone"] == "accent" {
            s.layout = .row
            s.align = .center
            s.columnGap = 12
        }
        if part == "icon" && opts["iconTone"] == "accent" {
            s.width = .points(40)
            s.height = .points(40)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
        }
        if part == "icon" && opts["iconTone"] == "danger" {
            s.width = .points(48)
            s.height = .points(48)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger_wash)
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.danger_tint)
            s.borderWidth = 1
        }
        if part == "title" && activeStates.contains(.destructive) {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        return s
    })

    public static let emojiPicker = HazelStyleSheet(
        resolve: { part, _, flags, _, partStates, inert, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .contents
        }
        if part == "panel" {
            s.layout = .column
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.14), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.05), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.4), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.6), inset: false)])
        }
        if part == "header" {
            s.shrink = false
            s.paddingTop = 8
            s.paddingBottom = 4
            s.paddingStart = 8
            s.paddingEnd = 8
        }
        if part == "searchBox" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.minHeight = .points(36)
            s.paddingStart = 10
            s.paddingEnd = 10
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.transition = 0.15
        }
        if part == "searchIcon" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "search" {
            s.grow = true
            s.minWidth = .points(0)
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "body"
        }
        if part == "grid" {
            s.layout = .column
            s.grow = true
            s.paddingBottom = 6
            s.overflow = .scrollY
        }
        if part == "category" {
            s.layout = .column
        }
        if part == "categoryTitle" {
            s.paddingTop = 12
            s.paddingBottom = 6
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.leading = .points(12)
            s.weight = 500
        }
        if part == "emojis" {
            s.paddingStart = 6
            s.paddingEnd = 6
        }
        if part == "emoji" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.width = .points(36)
            s.height = .points(36)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "display"
            s.leading = .points(24)
        }
        if part == "emojiImage" {
            s.width = .points(22)
            s.height = .points(22)
        }
        if part == "status" {
            s.layout = .column
            s.align = .center
            s.justify = .center
            s.rowGap = 12
            s.grow = true
            s.paddingStart = 24
            s.paddingEnd = 24
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
            s.textAlign = .center
        }
        if part == "statusTitle" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 500
        }
        if part == "footer" {
            s.layout = .row
            s.align = .center
            s.columnGap = 10
            s.shrink = false
            s.minHeight = .points(48)
            s.paddingStart = 12
            s.paddingEnd = 12
            s.text = "label"
        }
        if part == "footerEmoji" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(32)
            s.height = .points(32)
            s.text = "display"
            s.leading = .points(24)
        }
        if part == "footerImage" {
            s.width = .points(24)
            s.height = .points(24)
        }
        if part == "footerLabel" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 500
            s.lineClamp = 1
        }
        if part == "footerHint" {
            s.minWidth = .points(0)
            s.paddingStart = 2
            s.paddingEnd = 2
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.lineClamp = 1
        }
        if part == "search" && sizeClass == .regular {
            s.text = "label"
        }
        if part == "emoji" && sizeClass == .regular {
            s.width = .points(40)
            s.height = .points(40)
        }
        if part == "emojiImage" && sizeClass == .regular {
            s.width = .points(24)
            s.height = .points(24)
        }
        if part == "emoji" && matchesPartState(partStates, "emoji", all: [.selected], none: [], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash_strong)
        }
        if part == "emoji" && matchesPartState(partStates, "emoji", all: [.hover], none: [.selected], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash_strong)
        }
        return s
    })

    public static let lightbox = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .contents
        }
        if part == "panel" {
            s.layout = .column
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 4
            s.paddingEnd = 4
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.14), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.05), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.4), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.6), inset: false)])
        }
        if part == "group" {
            s.layout = .column
        }
        if part == "groupTitle" {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 10
            s.paddingEnd = 10
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.weight = 500
        }
        if part == "groupSubtitle" {
            s.minWidth = .points(0)
            s.paddingStart = 10
            s.paddingEnd = 10
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "body"
            s.lineClamp = 1
        }
        if part == "separator" {
            s.paddingTop = 2
            s.paddingBottom = 2
            s.marginBottom = 4
            s.marginStart = 4
            s.marginEnd = 4
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.separator)
        }
        if part == "item" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.minHeight = .points(36)
            s.paddingStart = 10
            s.paddingEnd = 10
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "body"
        }
        if part == "itemIcon" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "itemLabel" {
            s.grow = true
            s.minWidth = .points(0)
            s.lineClamp = 1
        }
        if part == "itemCheck" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "itemChevron" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "itemShortcut" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "itemRange" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.grow = true
        }
        if part == "itemRangeValue" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.numeric = true
        }
        if part == "itemRangeTrack" {
            s.width = .full
            s.minHeight = .points(6)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "itemRangeFill" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "itemRangeThumb" {
            s.width = .points(16)
            s.height = .points(16)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.toggle_thumb)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.thumb_edge)
            s.borderWidth = 1
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.35), inset: false)])
        }
        if part == "stage" {
            s.color = HazelColor.token(TesseraTheme.Colors.lightbox_fg)
        }
        if part == "backdrop" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.lightbox_scrim)
        }
        if part == "media" {
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "file" {
            s.text = "body"
            s.weight = 500
        }
        if part == "counter" {
            s.paddingTop = 10
            s.paddingBottom = 10
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.lightbox_chrome)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.text = "label"
            s.numeric = true
        }
        if part == "step" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.width = .points(44)
            s.height = .points(44)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.lightbox_chrome)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "stepIcon" {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == "toolbar" {
            s.layout = .row
            s.columnGap = 4
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 4
            s.paddingEnd = 4
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.lightbox_chrome)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.lightbox_edge)
            s.borderWidth = 1
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "tool" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.width = .points(40)
            s.height = .points(40)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == "toolIcon" {
            s.shrink = false
            s.width = .points(18)
            s.height = .points(18)
        }
        if part == "thumbs" {
            s.layout = .row
            s.columnGap = 8
            s.overflow = .scrollX
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "thumb" {
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "thumbIcon" {
            s.width = .points(24)
            s.height = .points(24)
        }
        if part == "author" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
        }
        if part == "authorAvatar" {
            s.shrink = false
            s.width = .points(40)
            s.height = .points(40)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "authorLines" {
            s.layout = .column
        }
        if part == "authorName" {
            s.color = HazelColor.token(TesseraTheme.Colors.lightbox_fg)
            s.text = "label"
        }
        if part == "authorMeta" {
            s.color = HazelColor.token(TesseraTheme.Colors.lightbox_muted)
            s.text = "caption"
        }
        if part == "caption" {
            s.textAlign = .center
        }
        if part == "captionTitle" {
            s.color = HazelColor.token(TesseraTheme.Colors.lightbox_fg)
            s.text = "label"
            s.weight = 500
        }
        if part == "captionDescription" {
            s.color = HazelColor.token(TesseraTheme.Colors.lightbox_muted)
            s.text = "caption"
        }
        if part == "item" && sizeClass == .regular {
            s.minHeight = .points(32)
            s.text = "label"
        }
        if part == "step" && sizeClass == .regular {
            s.width = .points(36)
            s.height = .points(36)
        }
        if part == "stepIcon" && sizeClass == .regular {
            s.width = .points(18)
            s.height = .points(18)
        }
        if part == "tool" && sizeClass == .regular {
            s.width = .points(32)
            s.height = .points(32)
        }
        if part == "toolIcon" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        return s
    })

    public static let menu = HazelStyleSheet(
        resolve: { part, _, flags, _, partStates, inert, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .inlineRow
            s.align = .center
        }
        if part == "panel" {
            s.layout = .column
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 4
            s.paddingEnd = 4
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.14), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.05), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.4), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.6), inset: false)])
        }
        if part == "group" {
            s.layout = .column
        }
        if part == "groupTitle" {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 10
            s.paddingEnd = 10
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.weight = 500
        }
        if part == "groupSubtitle" {
            s.minWidth = .points(0)
            s.paddingStart = 10
            s.paddingEnd = 10
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "body"
            s.lineClamp = 1
        }
        if part == "separator" {
            s.paddingTop = 2
            s.paddingBottom = 2
            s.marginBottom = 4
            s.marginStart = 4
            s.marginEnd = 4
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.separator)
        }
        if part == "item" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.minHeight = .points(36)
            s.paddingStart = 10
            s.paddingEnd = 10
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "body"
        }
        if part == "itemIcon" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "itemLabel" {
            s.grow = true
            s.minWidth = .points(0)
            s.lineClamp = 1
        }
        if part == "itemCheck" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "itemChevron" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "itemShortcut" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "itemRange" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.grow = true
        }
        if part == "itemRangeValue" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.numeric = true
        }
        if part == "itemRangeTrack" {
            s.width = .full
            s.minHeight = .points(6)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "itemRangeFill" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "itemRangeThumb" {
            s.width = .points(16)
            s.height = .points(16)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.toggle_thumb)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.thumb_edge)
            s.borderWidth = 1
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.35), inset: false)])
        }
        if part == "content" {
            s.layout = .contents
        }
        if part == "button" {
            s.layout = .inlineRow
            s.align = .center
            s.columnGap = 6
            s.minHeight = .points(36)
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
            s.text = "label"
            s.weight = 500
            s.transition = 0.15
        }
        if part == "buttonIcon" {
            s.width = .points(16)
            s.height = .points(16)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "item" && sizeClass == .regular {
            s.minHeight = .points(32)
            s.text = "label"
        }
        if part == "button" && sizeClass == .regular {
            s.minHeight = .points(32)
        }
        if part == "button" && matchesPartState(partStates, "button", all: [.hover], none: [.selected], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border_hover)
        }
        if part == "button" && matchesPartState(partStates, "button", all: [.pressed], none: [.selected], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
        }
        return s
    })

    public static let popover = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .contents
        }
        if part == "panel" {
            s.layout = .column
            s.rowGap = 8
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.14), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.05), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.4), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.6), inset: false)])
        }
        return s
    })

    public static let sheet = HazelStyleSheet(
        defaults: ["appearance": "panel", "width": "regular", "placement": "center", "chrome": "standard"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .contents
        }
        if part == "panel" {
            s.layout = .column
            s.rowGap = 16
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.sheet_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 16
            s.baseRadiusTopEnd = 16
            s.baseRadiusBottomStart = 16
            s.baseRadiusBottomEnd = 16
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.14), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.05), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.4), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.6), inset: false)])
        }
        if part == "header" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
        }
        if part == "title" {
            s.grow = true
            s.minWidth = .points(0)
            s.text = "title"
            s.weight = 600
            s.lineClamp = 1
        }
        if part == "close" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(32)
            s.height = .points(32)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.transition = 0.15
        }
        if part == "content" {
            s.layout = .column
            s.rowGap = 16
        }
        if part == "panel" && sizeClass == .regular {
            s.paddingTop = 24
            s.paddingBottom = 24
            s.paddingStart = 24
            s.paddingEnd = 24
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "close" && sizeClass == .regular {
            s.width = .points(28)
            s.height = .points(28)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "panel" && opts["appearance"] == "card" {
            s.rowGap = 0
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderWidth = 0
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: TesseraTheme.RGBA(0.035374, 0.035359, 0.044318, 0.05), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.14), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 0, blur: 0, spread: 1, color: TesseraTheme.RGBA(1, 1, 1, 0.085), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.05), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.4), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.6), inset: false)])
        }
        if part == "panel" && opts["appearance"] == "card" && sizeClass == .regular {
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == "panel" && opts["chrome"] == "none" {
            s.rowGap = 0
            s.paddingTop = 0
            s.paddingBottom = 0
            s.paddingStart = 0
            s.paddingEnd = 0
        }
        if part == "panel" && opts["chrome"] == "none" && sizeClass == .regular {
            s.paddingTop = 0
            s.paddingBottom = 0
            s.paddingStart = 0
            s.paddingEnd = 0
        }
        return s
    })

    public static let toast = HazelStyleSheet(
        defaults: ["tone": "neutral"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .contents
        }
        if part == "panel" {
            s.layout = .row
            s.columnGap = 12
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 16
            s.paddingEnd = 16
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.14), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.05), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.4), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.6), inset: false)])
        }
        if part == "spinner" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
        }
        if part == "body" {
            s.layout = .column
            s.rowGap = 2
        }
        if part == "title" {
            s.text = "label"
            s.weight = 500
        }
        if part == "description" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "content" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
        }
        if part == "close" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(24)
            s.height = .points(24)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.transition = 0.15
        }
        if part == "title" && opts["tone"] == "accent" {
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
        }
        if part == "title" && opts["tone"] == "success" {
            s.color = HazelColor.token(TesseraTheme.Colors.success_subtle_fg)
        }
        if part == "title" && opts["tone"] == "warning" {
            s.color = HazelColor.token(TesseraTheme.Colors.warning_subtle_fg)
        }
        if part == "title" && opts["tone"] == "danger" {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == "title" && opts["tone"] == "info" {
            s.color = HazelColor.token(TesseraTheme.Colors.info_subtle_fg)
        }
        return s
    })

    public static let tooltip = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .contents
        }
        if part == "content" {
            s.layout = .contents
        }
        if part == "bubble" {
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 8
            s.paddingEnd = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.inverse)
            s.color = HazelColor.token(TesseraTheme.Colors.inverse_fg)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 2, blur: 4, spread: -2, color: TesseraTheme.RGBA(0, 0, 0, 0.05), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 6, blur: 16, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.1), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.04), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 2, blur: 4, spread: -2, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 6, blur: 16, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.45), inset: false)])
            s.text = "caption"
            s.leading = .points(16)
        }
        return s
    })
}
