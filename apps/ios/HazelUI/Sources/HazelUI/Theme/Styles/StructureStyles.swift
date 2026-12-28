import CoreGraphics
import SwiftUI

extension HazelControlStyles {
    public static let action = HazelStyleSheet(
        resolve: { part, _, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(32)
            s.height = .points(32)
            s.color = HazelColor.token(TesseraTheme.Colors.sidebar_title)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.transition = 0.15
        }
        if part == "icon" {
            s.width = .points(14)
            s.height = .points(14)
        }
        if part == nil && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        return s
    })

    public static let actionBar = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.align = .center
            s.columnGap = 4
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 6
            s.paddingEnd = 6
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.14), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.05), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.4), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.6), inset: false)])
            s.text = "label"
        }
        if part == "label" {
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 8
            s.paddingEnd = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.text = "caption"
            s.weight = 500
            s.whitespace = "nowrap"
            s.numeric = true
        }
        if part == "actions" {
            s.layout = .row
            s.wrap = true
            s.align = .center
            s.columnGap = 4
        }
        if part == "dismiss" {
            s.shrink = false
            s.width = .points(28)
            s.height = .points(28)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.transition = 0.15
        }
        return s
    })

    public static let disclosure = HazelStyleSheet(
        defaults: ["tone": "default"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.wrap = true
            s.align = .center
            s.columnGap = 8
            s.rowGap = 8
        }
        if part == "header" {
            s.layout = .row
            s.align = .center
            s.columnGap = 6
            s.shrink = true
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.text = "caption"
            s.weight = 500
            s.transition = 0.15
        }
        if part == "icon" {
            s.shrink = false
            s.width = .points(14)
            s.height = .points(14)
            s.opacity = 0.55
            s.transition = 0.15
        }
        if part == "chevron" {
            s.shrink = false
            s.width = .points(12)
            s.height = .points(12)
            s.opacity = 0.55
            s.transition = 0.15
        }
        if part == "title" {
            s.minWidth = .points(0)
            s.lineClamp = 1
        }
        if part == "subtitle" {
            s.minWidth = .points(0)
            s.opacity = 0.85
            s.lineClamp = 1
        }
        if part == "body" {
            s.layout = .contents
        }
        if part == "trailing" {
            s.layout = .row
            s.align = .center
            s.columnGap = 4
        }
        if part == "header" && opts["tone"] == "danger" {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == "chevron" && flags.contains("open") {
            s.opacity = 1
        }
        if part == "icon" && flags.contains("running") {
            s.opacity = 1
        }
        return s
    })

    public static let ext = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.marginBottom = 12
            s.marginStart = 16
            s.marginEnd = 16
        }
        if part == "content" {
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
        return s
    })

    public static let item = HazelStyleSheet(
        defaults: ["nested": "none", "titleLines": "1", "subtitleLines": "1", "leadingSize": "regular", "appearance": "row"],
        inert: [.disabled],
        resolve: { part, opts, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.width = .full
        }
        if part == "control" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.width = .full
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 8
            s.paddingEnd = 8
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "body"
            s.weight = 400
        }
        if part == "content" {
            s.layout = .contents
        }
        if part == "leading" {
            s.shrink = false
            s.width = .points(20)
            s.height = .points(20)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
        }
        if part == "title" {
            s.grow = true
            s.minWidth = .points(0)
            s.lineClamp = 1
        }
        if part == "trailing" {
            s.layout = .row
            s.align = .center
            s.columnGap = 4
            s.shrink = false
        }
        if part == "detail" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.lineClamp = 1
        }
        if part == "subtitle" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
            s.text = "caption"
            s.lineClamp = 1
        }
        if part == "shortcut" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "badge" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.minWidth = .points(20)
            s.minHeight = .points(20)
            s.paddingStart = 6
            s.paddingEnd = 6
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.color = HazelColor.token(TesseraTheme.Colors.primary_fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.text = "tiny"
            s.weight = 500
            s.numeric = true
        }
        if part == "leading" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "control" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "leading" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
        }
        if part == "control" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "leading" && activeStates.contains(.pressed) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
        }
        if part == "control" && opts["nested"] == "middle" {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.text = "label"
        }
        if part == "control" && opts["nested"] == "last" {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.text = "label"
        }
        if part == "title" && opts["titleLines"] == "2" {
            s.lineClamp = 2
        }
        if part == "subtitle" && opts["subtitleLines"] == "2" {
            s.lineClamp = 2
        }
        if part == "control" && opts["leadingSize"] == "regular" && activeStates.contains(.linked) {
            s.weight = 500
        }
        if part == "control" && opts["leadingSize"] == "large" {
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 16
            s.paddingEnd = 16
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 0
            s.baseRadiusBottomStart = 0
            s.baseRadiusBottomEnd = 0
            s.text = "label"
        }
        if part == "title" && opts["leadingSize"] == "large" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "subtitle" && opts["leadingSize"] == "large" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "control" && opts["leadingSize"] == "conversation" {
            s.paddingTop = 10
            s.paddingBottom = 10
            s.paddingStart = 16
            s.paddingEnd = 16
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 0
            s.baseRadiusBottomStart = 0
            s.baseRadiusBottomEnd = 0
            s.text = "label"
        }
        if part == "title" && opts["leadingSize"] == "conversation" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 500
        }
        if part == "subtitle" && opts["leadingSize"] == "conversation" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "snug"
        }
        if part == "subtitle" && opts["leadingSize"] == "conversation" && activeStates.contains(.emphasized) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "control" && opts["appearance"] == "nav" && activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.sidebar_accent)
            s.color = HazelColor.token(TesseraTheme.Colors.sidebar_accent_fg)
            s.weight = 500
            s.stroke = false
        }
        if part == "leading" && opts["appearance"] == "nav" && activeStates.contains(.selected) {
            s.color = HazelColor.token(TesseraTheme.Colors.sidebar_accent_fg)
        }
        if part == "control" && opts["appearance"] == "switcher" {
            s.paddingTop = 0
            s.paddingBottom = 0
            s.paddingStart = 0
            s.paddingEnd = 0
            s.color = HazelColor.token(TesseraTheme.Colors.switcher_fg)
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 0
            s.baseRadiusBottomStart = 0
            s.baseRadiusBottomEnd = 0
            s.text = "label"
            s.leading = .points(24)
            s.weight = 500
        }
        if part == "leading" && opts["appearance"] == "switcher" {
            s.width = .points(32)
            s.height = .points(32)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "trailing" && opts["appearance"] == "switcher" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "leading" && opts["appearance"] == "switcher" && sizeClass == .regular {
            s.width = .points(32)
            s.height = .points(32)
        }
        if part == "control" && opts["appearance"] == "switcher" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "leading" && opts["appearance"] == "switcher" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "trailing" && opts["appearance"] == "switcher" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "control" && opts["appearance"] == "switcher" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "control" && opts["appearance"] == "account" {
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 8
            s.paddingEnd = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.account_card)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "label"
        }
        if part == "leading" && opts["appearance"] == "account" {
            s.width = .points(32)
            s.height = .points(32)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "subtitle" && opts["appearance"] == "account" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
        }
        if part == "trailing" && opts["appearance"] == "account" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "leading" && opts["appearance"] == "account" && sizeClass == .regular {
            s.width = .points(32)
            s.height = .points(32)
        }
        if part == "control" && opts["appearance"] == "account" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.account_card_hover)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "control" && opts["appearance"] == "account" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.account_card_hover)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "control" && flags.contains("current") {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "leading" && flags.contains("current") {
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
        }
        if part == "title" && flags.contains("muted") {
            s.opacity = 0.75
        }
        if part == "leading" && flags.contains("muted") {
            s.opacity = 0.6
        }
        if part == "control" && flags.contains("destructive") {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == "leading" && flags.contains("destructive") {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == "control" && flags.contains("destructive") && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == "leading" && flags.contains("destructive") && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == "control" && flags.contains("destructive") && activeStates.contains(.pressed) {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == "leading" && flags.contains("destructive") && activeStates.contains(.pressed) {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == "title" && opts["leadingSize"] == "conversation" && flags.contains("muted") {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.opacity = 1
        }
        if part == "leading" && opts["leadingSize"] == "conversation" && flags.contains("muted") {
            s.opacity = 1
        }
        if part == "control" && activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash_strong)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 500
            s.stroke = true
        }
        if part == "leading" && activeStates.contains(.selected) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
        }
        if part == "control" && activeStates.contains(.selected) && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash_stacked)
        }
        if part == "control" && activeStates.contains(.selected) && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash_stacked)
        }
        if part == "title" && activeStates.contains(.emphasized) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 500
        }
        // After the rule above: the last write wins, and an unread conversation's name is semibold.
        if part == "title" && opts["leadingSize"] == "conversation" && activeStates.contains(.emphasized) {
            s.weight = 600
        }
        if part == "control" && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        return s
    })

    public static let navigation = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.width = .full
        }
        return s
    })

    public static let property = HazelStyleSheet(
        defaults: ["appearance": "column"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.columnGap = 8
            s.minHeight = .points(32)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
        }
        if part == "label" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.lineClamp = 1
        }
        if part == "description" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.opacity = 0.8
            s.text = "caption"
        }
        if part == "value" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["appearance"] == "justified" {
            s.columnGap = 16
            s.minHeight = .points(0)
        }
        if part == "label" && opts["appearance"] == "justified" {
            s.lineClamp = nil
        }
        if part == "value" && opts["appearance"] == "justified" {
            s.numeric = true
        }
        return s
    })

    public static let screen = HazelStyleSheet(
        defaults: ["surface": "sidebar"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.sidebar)
        }
        if part == "header" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.minHeight = .points(56)
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 24
            s.paddingEnd = 24
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.bar_divider)
        }
        if part == "back" {
            s.shrink = false
            s.width = .points(32)
            s.height = .points(32)
            s.paddingStart = 8
            s.paddingEnd = 8
            s.marginStart = -8
            s.marginEnd = -8
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.transition = 0.15
        }
        if part == "crumbs" {
            s.layout = .row
            s.align = .center
            s.columnGap = 6
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
        }
        if part == "crumb" {
            s.minWidth = .points(0)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.lineClamp = 1
            s.transition = 0.15
        }
        if part == "crumbSeparator" {
            s.shrink = false
            s.width = .points(12)
            s.height = .points(12)
        }
        if part == "title" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.opacity = 0.8
            s.text = "label"
            s.weight = 500
            s.lineClamp = 1
        }
        if part == "metaRoom" {
            s.shrink = false
        }
        if part == "subtitle" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
        }
        if part == "largeTitle" {
            s.hidden = true
            s.paddingTop = 8
            s.paddingBottom = 4
            s.paddingStart = 16
            s.paddingEnd = 16
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "display"
            s.weight = 700
        }
        if part == "content" {
            s.layout = .column
            s.paddingTop = 12
            s.paddingBottom = 12
        }
        if part == "toolbar" {
            s.columnGap = 4
        }
        if part == "meta" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
        }
        if part == nil && opts["surface"] == "page" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
        }
        if part == "header" && opts["surface"] == "page" {
            s.columnGap = 4
            s.paddingStart = 16
            s.paddingEnd = 16
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "title" && opts["surface"] == "page" {
            s.opacity = 1
            s.text = "title"
            s.weight = 600
        }
        if part == "content" && opts["surface"] == "page" {
            s.grow = true
            s.paddingTop = 0
            s.paddingBottom = 0
        }
        if part == nil && opts["surface"] == "detail" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
        }
        if part == "header" && opts["surface"] == "detail" {
            s.columnGap = 12
            s.rowGap = 0
            s.minHeight = .points(0)
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 16
            s.paddingEnd = 16
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "back" && opts["surface"] == "detail" {
            s.width = .points(40)
            s.height = .points(40)
            s.paddingStart = 10
            s.paddingEnd = 10
            s.marginStart = 0
            s.marginEnd = 0
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "title" && opts["surface"] == "detail" {
            s.opacity = 1
            s.text = "headline"
            s.weight = 600
        }
        if part == "content" && opts["surface"] == "detail" {
            s.grow = true
            s.paddingTop = 0
            s.paddingBottom = 0
        }
        if part == "back" && opts["surface"] == "detail" && sizeClass == .regular {
            s.width = .points(32)
            s.height = .points(32)
            s.paddingStart = 8
            s.paddingEnd = 8
        }
        if part == nil && opts["surface"] == "panel" {
            s.material = nil; s.background = HazelColor.clear
        }
        if part == "header" && opts["surface"] == "panel" {
            s.columnGap = 4
            s.paddingStart = 16
            s.paddingEnd = 16
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "title" && opts["surface"] == "panel" {
            s.opacity = 1
            s.text = "label"
            s.weight = 600
        }
        if part == "content" && opts["surface"] == "panel" {
            s.grow = true
            s.paddingTop = 0
            s.paddingBottom = 0
        }
        if part == nil && opts["surface"] == "centered" {
            s.paddingTop = 24
            s.paddingBottom = 24
            s.paddingStart = 24
            s.paddingEnd = 24
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
        }
        if part == "header" && opts["surface"] == "centered" {
            s.minHeight = .points(0)
            s.paddingTop = 0
            s.paddingBottom = 0
            s.paddingStart = 0
            s.paddingEnd = 0
            s.marginBottom = 32
            s.borderWidth = 0
        }
        if part == "title" && opts["surface"] == "centered" {
            s.opacity = 1
            s.text = "display"
            s.weight = 600
        }
        if part == "content" && opts["surface"] == "centered" {
            s.layout = .contents
            s.paddingTop = 0
            s.paddingBottom = 0
        }
        if part == "leading" && opts["surface"] == "centered" {
            s.marginBottom = 24
        }
        if part == nil && opts["surface"] == "centered" && sizeClass == .regular {
            s.paddingTop = 48
            s.paddingBottom = 48
            s.paddingStart = 48
            s.paddingEnd = 48
        }
        if part == "largeTitle" && flags.contains("largeTitle") {
            s.layout = .column
            s.hidden = false
        }
        if part == "largeTitle" && flags.contains("largeTitle") && sizeClass == .regular {
            s.hidden = true
        }
        return s
    })

    public static let section = HazelStyleSheet(
        defaults: ["appearance": "sidebar"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.wrap = true
            s.align = .center
            s.rowGap = 2
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == "title" {
            s.layout = .row
            s.align = .center
            s.grow = true
            s.paddingStart = 8
            s.paddingEnd = 8
            s.marginBottom = 4
            s.color = HazelColor.token(TesseraTheme.Colors.sidebar_title)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.text = "caption"
            s.leading = .points(24)
            s.weight = 500
        }
        if part == "label" {
            s.minWidth = .points(0)
            s.lineClamp = 1
        }
        if part == "disclosure" {
            s.layout = .inlineRow
            s.align = .center
            s.columnGap = 4
            s.color = HazelColor.token(TesseraTheme.Colors.sidebar_title)
            s.transition = 0.15
        }
        if part == "chevron" {
            s.width = .points(12)
            s.height = .points(12)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
        }
        if part == "content" {
            s.layout = .contents
        }
        if part == nil && opts["appearance"] == "tree" {
            s.paddingTop = 8
            s.paddingBottom = 8
        }
        if part == "title" && opts["appearance"] == "tree" {
            s.paddingStart = 10
            s.paddingEnd = 0
            s.marginBottom = 0
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.leading = .points(20)
        }
        if part == nil && opts["appearance"] == "tree" && sizeClass == .regular {
            s.paddingTop = 16
            s.paddingBottom = 16
        }
        if part == nil && opts["appearance"] == "list" {
            s.rowGap = 0
            s.paddingTop = 12
            s.paddingBottom = 4
        }
        if part == "title" && opts["appearance"] == "list" {
            s.paddingStart = 0
            s.paddingEnd = 0
            s.marginBottom = 4
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
            s.text = "overline"
            s.leading = .points(16)
            s.uppercase = true
        }
        if part == nil && opts["appearance"] == "eyebrow" {
            s.paddingTop = 12
        }
        if part == "title" && opts["appearance"] == "eyebrow" {
            s.paddingStart = 0
            s.paddingEnd = 0
            s.marginBottom = 20
            s.marginStart = -4
            s.marginEnd = -4
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 0
            s.baseRadiusBottomStart = 0
            s.baseRadiusBottomEnd = 0
            s.text = "overline"
            s.leading = .points(16)
            s.uppercase = true
        }
        if part == nil && opts["appearance"] == "sticky" {
            s.rowGap = 0
            s.paddingTop = 0
            s.paddingBottom = 0
            s.paddingStart = 0
            s.paddingEnd = 0
        }
        if part == "title" && opts["appearance"] == "sticky" {
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 16
            s.paddingEnd = 16
            s.marginBottom = 0
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 0
            s.baseRadiusBottomStart = 0
            s.baseRadiusBottomEnd = 0
            s.text = "overline"
            s.leading = .points(16)
            s.uppercase = true
        }
        return s
    })

    public static let splitView = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.width = .full
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
        }
        if part == "sidebar" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.sidebar)
        }
        return s
    })

    public static let stepper = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.rowGap = 8
        }
        if part == "label" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.weight = 500
            s.numeric = true
        }
        if part == "track" {
            s.layout = .row
            s.columnGap = 4
            s.width = .full
        }
        if part == "step" {
            s.grow = true
            s.minHeight = .points(4)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.transition = 0.2
        }
        return s
    })

    public static let tabBar = HazelStyleSheet(
        defaults: ["appearance": "app"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.width = .full
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
        }
        if part == "panel" {
            s.layout = .column
            s.grow = true
        }
        if part == "bar" {
            s.layout = .row
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 8
            s.paddingEnd = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.sidebar)
        }
        if part == "tab" {
            s.layout = .column
            s.align = .center
            s.justify = .center
            s.rowGap = 2
            s.grow = true
            s.minHeight = .points(48)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "micro"
            s.weight = 500
            s.transition = 0.15
        }
        if part == "tabIcon" {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == "tabDot" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "tabDotMark" {
            s.width = .points(8)
            s.height = .points(8)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "tabLabel" {
            s.minWidth = .points(0)
            s.lineClamp = 1
        }
        if part == "tabBadge" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.minWidth = .points(16)
            s.minHeight = .points(16)
            s.paddingStart = 4
            s.paddingEnd = 4
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.color = HazelColor.token(TesseraTheme.Colors.primary_fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.text = "micro"
            s.weight = 500
            s.numeric = true
        }
        if part == "tab" && sizeClass == .regular {
            s.text = "tiny"
        }
        if part == nil && opts["appearance"] == "page" {
            s.rowGap = 16
            s.material = nil; s.background = HazelColor.clear
        }
        if part == "bar" && opts["appearance"] == "page" {
            s.columnGap = 4
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 0
            s.paddingEnd = 0
            s.material = nil; s.background = HazelColor.clear
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "tab" && opts["appearance"] == "page" {
            s.layout = .row
            s.columnGap = 6
            s.grow = false
            s.shrink = false
            s.minHeight = .points(0)
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 10
            s.paddingEnd = 10
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
            s.leading = .points(24)
            s.whitespace = "nowrap"
        }
        if part == "tabIcon" && opts["appearance"] == "page" {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "tabBadge" && opts["appearance"] == "page" {
            s.minWidth = .points(0)
            s.minHeight = .points(0)
            s.paddingStart = 0
            s.paddingEnd = 0
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 0
            s.baseRadiusBottomStart = 0
            s.baseRadiusBottomEnd = 0
            s.text = "caption"
            s.weight = 400
        }
        if part == "tab" && opts["appearance"] == "page" && sizeClass == .regular {
            s.text = "label"
        }
        return s
    })
}
