import CoreGraphics
import SwiftUI

extension HazelControlStyles {
    public static let attachmentGrid = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.rowGap = 8
        }
        if part == "mosaic" {
            s.columnGap = 4
        }
        if part == "media" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash_strong)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == "files" {
            s.layout = .column
            s.rowGap = 8
        }
        if part == "file" {
            s.layout = .row
            s.align = .center
            s.columnGap = 12
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == "fileName" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
            s.weight = 500
            s.lineClamp = 1
        }
        if part == "fileSize" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        return s
    })

    public static let embed = HazelStyleSheet(
        resolve: { part, _, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == "card" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.separator)
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == "cardText" {
            s.layout = .column
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 12
            s.paddingEnd = 12
        }
        if part == "title" {
            s.minWidth = .points(0)
            s.text = "label"
            s.lineClamp = 1
        }
        if part == "description" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
            s.text = "caption"
        }
        if part == "site" {
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
            s.text = "micro"
        }
        if part == "card" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash_strong)
        }
        return s
    })

    public static let message = HazelStyleSheet(
        resolve: { part, _, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 2
            s.paddingEnd = 2
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "reading"
        }
        if part == "main" {
            s.layout = .row
            s.columnGap = 16
        }
        if part == "avatarImage" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(40)
            s.height = .points(40)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.text = "caption"
            s.weight = 500
        }
        if part == "gutterTime" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "micro"
            s.numeric = true
        }
        if part == "body" {
            s.grow = true
        }
        if part == "header" {
            s.columnGap = 8
        }
        if part == "author" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 600
        }
        if part == "time" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.numeric = true
        }
        if part == "count" {
            s.numeric = true
        }
        if part == "reactions" {
            s.layout = .row
            s.wrap = true
            s.columnGap = 4
            s.rowGap = 4
        }
        if part == "thread" {
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.separator)
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "label"
        }
        if part == "call" {
            s.paddingTop = 10
            s.paddingBottom = 10
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.separator)
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "label"
        }
        if part == "failure" {
            s.columnGap = 6
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.text = "caption"
        }
        if part == "toolbar" {
            s.layout = .row
            s.align = .center
            s.columnGap = 2
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 2
            s.paddingEnd = 2
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.35), inset: false)])
        }
        if part == nil {
            s.layout = .column
            s.marginTop = 8
            s.textAlign = .start
            s.cursor = "default"
        }
        if part == "main" {

        }
        if part == "avatar" {
            s.alignSelf = .start
            s.shrink = false
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.cursor = "pointer"
        }
        if part == "avatarImage" {
            s.overflow = .clip
            s.cornerShape = .continuous
        }
        if part == "gutterTime" {
            s.layout = .row
            s.align = .center
            s.alignSelf = .start
            s.justify = .end
            s.width = .points(40)
            s.paddingEnd = 4
            s.opacity = 0
        }
        if part == "body" {
            s.minWidth = .points(0)
        }
        if part == "header" {
            s.layout = .row
            s.align = .baseline
        }
        if part == "author" {
            s.overflowWrap = "anywhere"
            s.cursor = "pointer"
        }
        if part == "text" {
            s.whitespace = "pre-wrap"
        }
        if part == nil && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
        }
        if part == nil && activeStates.contains(.focusVisible) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.focusRing = HazelStyle.FocusRing(color: HazelColor.token(TesseraTheme.Colors.ring), width: 2, offset: -2)
        }
        if part == nil && flags.contains("grouped") {
            s.marginTop = 0
        }
        if part == nil && flags.contains("pinned") {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.warning_tint)
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == nil && flags.contains("pinned") {
            s.paddingStart = 8
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 0
            s.baseRadiusBottomEnd = 8
        }
        if part == nil && flags.contains("pinned") && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.warning_tint_hover)
        }
        if part == nil && flags.contains("pinned") && activeStates.contains(.focusVisible) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.warning_tint_hover)
        }
        if part == nil && flags.contains("highlighted") {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_subtle)
        }
        if part == "main" && flags.contains("pending") {
            s.opacity = 0.6
        }
        return s
    })

    public static let reactionBar = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.wrap = true
            s.columnGap = 4
            s.rowGap = 4
        }
        if part == "reaction" {
            s.layout = .inlineRow
            s.align = .center
            s.columnGap = 4
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 10
            s.paddingEnd = 10
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash_strong)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.separator), width: 1, inset: true)
            s.text = "label"
            s.weight = 500
            s.whitespace = "nowrap"
        }
        if part == "count" {
            s.numeric = true
        }
        if part == "addReaction" {
            s.layout = .inlineRow
            s.align = .center
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 8
            s.paddingEnd = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash_strong)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.separator), width: 1, inset: true)
            s.text = "label"
        }
        return s
    })

    public static let typingIndicator = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.minHeight = .points(12)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "dots" {
            s.layout = .row
            s.columnGap = 4
        }
        if part == "dot" {
            s.width = .points(6)
            s.height = .points(6)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        return s
    })
}
