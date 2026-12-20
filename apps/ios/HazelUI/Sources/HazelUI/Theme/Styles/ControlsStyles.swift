import CoreGraphics
import SwiftUI

extension HazelControlStyles {
    public static let button = HazelStyleSheet(
        defaults: ["variant": "primary", "size": "regular"],
        inert: [.disabled, .loading],
        resolve: { part, opts, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .inlineRow
            s.align = .center
            s.justify = .center
            s.borderColor = HazelColor.clear
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.weight = 500
            s.whitespace = "nowrap"
            s.transition = 0.15
        }
        if part == "icon" {
            s.shrink = false
            s.marginStart = -2
            s.marginEnd = -2
        }
        if part == "detail" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "trailingIcon" {
            s.shrink = false
            s.width = .points(12)
            s.height = .points(12)
            s.marginStart = -1
            s.marginEnd = -1
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "shortcut" {
            s.layout = .inlineRow
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.minWidth = .points(16)
            s.minHeight = .points(16)
            s.paddingStart = 4
            s.paddingEnd = 4
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
            s.text = "micro"
            s.weight = 500
            s.whitespace = "nowrap"
        }
        if part == "remove" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
            s.marginStart = -2
            s.marginEnd = -2
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.transition = 0.15
        }
        if part == nil && opts["variant"] == "primary" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.color = HazelColor.token(TesseraTheme.Colors.primary_fg)
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.16), inset: true), TesseraTheme.ShadowLayer(x: 0, y: -1, blur: 0, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.12), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.08), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.14), inset: true), TesseraTheme.ShadowLayer(x: 0, y: -1, blur: 0, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.2), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == "icon" && opts["variant"] == "primary" {
            s.color = HazelColor.token(TesseraTheme.Colors.primary_icon)
        }
        if part == nil && opts["variant"] == "primary" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_hover)
        }
        if part == "icon" && opts["variant"] == "primary" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.primary_icon_hover)
        }
        if part == nil && opts["variant"] == "primary" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_hover)
        }
        if part == nil && opts["variant"] == "secondary" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.secondary_fg)
        }
        if part == "icon" && opts["variant"] == "secondary" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == nil && opts["variant"] == "secondary" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary_hover)
        }
        if part == "icon" && opts["variant"] == "secondary" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.secondary_icon_hover)
        }
        if part == nil && opts["variant"] == "secondary" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary_hover)
        }
        if part == nil && opts["variant"] == "outline" {
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == "icon" && opts["variant"] == "outline" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == nil && opts["variant"] == "outline" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border_hover)
        }
        if part == "icon" && opts["variant"] == "outline" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["variant"] == "outline" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
        }
        if part == nil && opts["variant"] == "ghost" {
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "icon" && opts["variant"] == "ghost" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == nil && opts["variant"] == "ghost" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
        }
        if part == "icon" && opts["variant"] == "ghost" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["variant"] == "ghost" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
        }
        if part == nil && opts["variant"] == "chip" {
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "icon" && opts["variant"] == "chip" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == nil && opts["variant"] == "chip" && activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.chip_selected)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.chip_selected_border)
        }
        if part == nil && opts["variant"] == "chip" && activeStates.contains(.hover) && !activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["variant"] == "chip" && activeStates.contains(.pressed) && !activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["variant"] == "filter" {
            s.paddingTop = 0
            s.paddingBottom = 0
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary_half)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "label"
            s.weight = 400
        }
        if part == "detail" && opts["variant"] == "filter" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "label" && opts["variant"] == "filter" {
            s.minWidth = .points(0)
            s.weight = 500
            s.lineClamp = 1
        }
        if part == "remove" && opts["variant"] == "filter" {
            s.marginStart = 0
            s.marginEnd = 0
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 0
            s.baseRadiusBottomStart = 0
            s.baseRadiusBottomEnd = 0
        }
        if part == nil && opts["variant"] == "filter" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
        }
        if part == nil && opts["variant"] == "quiet" {
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 2
            s.baseRadiusTopEnd = 2
            s.baseRadiusBottomStart = 2
            s.baseRadiusBottomEnd = 2
            s.weight = 600
        }
        if part == "icon" && opts["variant"] == "quiet" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == nil && opts["variant"] == "quiet" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["variant"] == "quiet" && activeStates.contains(.pressed) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["variant"] == "tag" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.secondary_fg)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.weight = 400
        }
        if part == "remove" && opts["variant"] == "tag" {
            s.width = .points(10)
            s.height = .points(10)
            s.marginStart = 0
            s.marginEnd = 0
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "remove" && opts["variant"] == "tag" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["variant"] == "tag" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary_hover)
        }
        if part == nil && opts["variant"] == "dashed" {
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderStyle = .dashed
        }
        if part == "icon" && opts["variant"] == "dashed" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == nil && opts["variant"] == "dashed" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "icon" && opts["variant"] == "dashed" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["variant"] == "dashed" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
        }
        if part == nil && opts["variant"] == "warning" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.warning)
            s.color = HazelColor.token(TesseraTheme.Colors.warning_fg)
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.16), inset: true), TesseraTheme.ShadowLayer(x: 0, y: -1, blur: 0, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.12), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.08), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.14), inset: true), TesseraTheme.ShadowLayer(x: 0, y: -1, blur: 0, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.2), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == "icon" && opts["variant"] == "warning" {
            s.color = HazelColor.token(TesseraTheme.Colors.warning_icon)
        }
        if part == nil && opts["variant"] == "warning" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.warning_hover)
        }
        if part == "icon" && opts["variant"] == "warning" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.warning_icon_hover)
        }
        if part == nil && opts["variant"] == "warning" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.warning_hover)
        }
        if part == nil && opts["variant"] == "danger" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger)
            s.color = HazelColor.token(TesseraTheme.Colors.danger_fg)
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.16), inset: true), TesseraTheme.ShadowLayer(x: 0, y: -1, blur: 0, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.12), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.08), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.14), inset: true), TesseraTheme.ShadowLayer(x: 0, y: -1, blur: 0, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.2), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == "icon" && opts["variant"] == "danger" {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_icon)
        }
        if part == nil && opts["variant"] == "danger" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger_hover)
        }
        if part == "icon" && opts["variant"] == "danger" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_icon_hover)
        }
        if part == nil && opts["variant"] == "danger" && activeStates.contains(.pressed) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger_hover)
        }
        if part == nil && opts["size"] == "large" {
            s.columnGap = 8
            s.minHeight = .points(40)
            s.paddingTop = 11
            s.paddingBottom = 11
            s.paddingStart = 13
            s.paddingEnd = 13
            s.text = "body"
        }
        if part == "icon" && opts["size"] == "large" {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == nil && opts["size"] == "large" && sizeClass == .regular {
            s.minHeight = .points(36)
            s.paddingTop = 5
            s.paddingBottom = 5
            s.paddingStart = 12
            s.paddingEnd = 12
            s.leading = .points(28)
        }
        if part == "icon" && opts["size"] == "large" && sizeClass == .regular {
            s.width = .points(18)
            s.height = .points(18)
        }
        if part == nil && opts["size"] == "regular" {
            s.columnGap = 8
            s.minHeight = .points(40)
            s.paddingTop = 9
            s.paddingBottom = 9
            s.paddingStart = 13
            s.paddingEnd = 13
            s.text = "body"
        }
        if part == "icon" && opts["size"] == "regular" {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == nil && opts["size"] == "regular" && sizeClass == .regular {
            s.minHeight = .points(36)
            s.paddingTop = 5
            s.paddingBottom = 5
            s.paddingStart = 12
            s.paddingEnd = 12
            s.leading = .points(24)
        }
        if part == "icon" && opts["size"] == "regular" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == nil && opts["size"] == "small" {
            s.columnGap = 6
            s.minHeight = .points(36)
            s.paddingTop = 7
            s.paddingBottom = 7
            s.paddingStart = 12
            s.paddingEnd = 12
            s.text = "body"
        }
        if part == "icon" && opts["size"] == "small" {
            s.width = .points(18)
            s.height = .points(18)
        }
        if part == nil && opts["size"] == "small" && sizeClass == .regular {
            s.minHeight = .points(32)
            s.paddingTop = 5
            s.paddingBottom = 5
            s.paddingStart = 11
            s.paddingEnd = 11
        }
        if part == "icon" && opts["size"] == "small" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == nil && opts["size"] == "xsmall" {
            s.columnGap = 6
            s.minHeight = .points(32)
            s.paddingTop = 5
            s.paddingBottom = 5
            s.paddingStart = 11
            s.paddingEnd = 11
            s.text = "label"
        }
        if part == "icon" && opts["size"] == "xsmall" {
            s.width = .points(14)
            s.height = .points(14)
            s.marginStart = -1
            s.marginEnd = -1
        }
        if part == nil && opts["size"] == "xsmall" && sizeClass == .regular {
            s.minHeight = .points(28)
            s.paddingTop = 5
            s.paddingBottom = 5
            s.paddingStart = 8
            s.paddingEnd = 8
            s.text = "caption"
        }
        if part == "icon" && opts["size"] == "xsmall" && sizeClass == .regular {
            s.width = .points(12)
            s.height = .points(12)
        }
        if part == nil && opts["size"] == "toolbar" {
            s.columnGap = 6
            s.minHeight = .points(40)
            s.paddingTop = 5
            s.paddingBottom = 5
            s.paddingStart = 11
            s.paddingEnd = 11
            s.text = "label"
        }
        if part == "icon" && opts["size"] == "toolbar" {
            s.width = .points(14)
            s.height = .points(14)
            s.marginStart = -1
            s.marginEnd = -1
        }
        if part == "trailingIcon" && opts["size"] == "toolbar" {
            s.width = .points(14)
            s.height = .points(14)
        }
        if part == nil && opts["size"] == "toolbar" && sizeClass == .regular {
            s.minHeight = .points(32)
            s.paddingTop = 5
            s.paddingBottom = 5
            s.paddingStart = 8
            s.paddingEnd = 8
            s.text = "caption"
        }
        if part == "icon" && opts["size"] == "toolbar" && sizeClass == .regular {
            s.width = .points(12)
            s.height = .points(12)
        }
        if part == "trailingIcon" && opts["size"] == "toolbar" && sizeClass == .regular {
            s.width = .points(12)
            s.height = .points(12)
        }
        if part == nil && flags.contains("iconOnly") {
            s.shrink = false
            s.paddingTop = 0
            s.paddingBottom = 0
            s.paddingStart = 0
            s.paddingEnd = 0
        }
        if part == nil && flags.contains("circle") {
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == nil && flags.contains("regularOnly") {
            s.hidden = true
        }
        if part == nil && flags.contains("regularOnly") && sizeClass == .regular {
            s.layout = .inlineRow
            s.hidden = false
        }
        if part == nil && opts["variant"] == "ghost" && flags.contains("toggle") && activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
        }
        if part == "icon" && opts["variant"] == "ghost" && flags.contains("toggle") && activeStates.contains(.selected) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["variant"] == "ghost" && flags.contains("destructive") {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == "icon" && opts["variant"] == "ghost" && flags.contains("destructive") {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == nil && opts["variant"] == "ghost" && flags.contains("destructive") && activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger_tint)
        }
        if part == "icon" && opts["variant"] == "ghost" && flags.contains("destructive") && activeStates.contains(.selected) {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == nil && opts["variant"] == "ghost" && flags.contains("destructive") && activeStates.contains(.hover) && !activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger_tint)
        }
        if part == "icon" && opts["variant"] == "ghost" && flags.contains("destructive") && activeStates.contains(.hover) && !activeStates.contains(.selected) {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == nil && opts["variant"] == "ghost" && flags.contains("destructive") && activeStates.contains(.pressed) && !activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger_tint)
        }
        if part == nil && opts["variant"] == "chip" {
            s.columnGap = 6
            s.minHeight = .points(32)
            s.paddingTop = 0
            s.paddingBottom = 0
            s.paddingStart = 14
            s.paddingEnd = 14
            s.text = "label"
        }
        if part == nil && opts["variant"] == "chip" && sizeClass == .regular {
            s.minHeight = .points(28)
            s.paddingTop = 0
            s.paddingBottom = 0
            s.paddingStart = 14
            s.paddingEnd = 14
            s.text = "label"
        }
        if part == nil && opts["variant"] == "filter" {
            s.columnGap = 4
            s.paddingStart = 10
            s.paddingEnd = 0
            s.text = "label"
        }
        if part == nil && opts["variant"] == "filter" && sizeClass == .regular {
            s.columnGap = 4
            s.paddingStart = 10
            s.paddingEnd = 0
            s.text = "label"
        }
        if part == nil && opts["variant"] == "tag" {
            s.columnGap = 4
            s.minHeight = .points(20)
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 6
            s.paddingEnd = 4
            s.text = "caption"
            s.leading = .points(16)
        }
        if part == nil && opts["variant"] == "tag" && sizeClass == .regular {
            s.columnGap = 4
            s.minHeight = .points(20)
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 6
            s.paddingEnd = 4
            s.text = "caption"
            s.leading = .points(16)
        }
        if part == nil && opts["variant"] == "quiet" {
            s.columnGap = 6
            s.minHeight = .points(0)
            s.paddingTop = 0
            s.paddingBottom = 0
            s.paddingStart = 0
            s.paddingEnd = 0
            s.text = "caption"
        }
        if part == "icon" && opts["variant"] == "quiet" {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == nil && opts["variant"] == "quiet" && sizeClass == .regular {
            s.columnGap = 6
            s.minHeight = .points(0)
            s.paddingTop = 0
            s.paddingBottom = 0
            s.paddingStart = 0
            s.paddingEnd = 0
            s.text = "caption"
        }
        if part == "icon" && opts["variant"] == "quiet" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == nil && opts["size"] == "toolbar" && opts["variant"] == "ghost" {
            s.columnGap = 4
        }
        if part == nil && opts["size"] == "large" && flags.contains("iconOnly") {
            s.width = .points(48)
            s.height = .points(48)
        }
        if part == "icon" && opts["size"] == "large" && flags.contains("iconOnly") {
            s.width = .points(24)
            s.height = .points(24)
        }
        if part == nil && opts["size"] == "large" && flags.contains("iconOnly") && sizeClass == .regular {
            s.width = .points(40)
            s.height = .points(40)
        }
        if part == "icon" && opts["size"] == "large" && flags.contains("iconOnly") && sizeClass == .regular {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == nil && opts["size"] == "regular" && flags.contains("iconOnly") {
            s.width = .points(44)
            s.height = .points(44)
        }
        if part == "icon" && opts["size"] == "regular" && flags.contains("iconOnly") {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == nil && opts["size"] == "regular" && flags.contains("iconOnly") && sizeClass == .regular {
            s.width = .points(36)
            s.height = .points(36)
        }
        if part == "icon" && opts["size"] == "regular" && flags.contains("iconOnly") && sizeClass == .regular {
            s.width = .points(18)
            s.height = .points(18)
        }
        if part == nil && opts["size"] == "small" && flags.contains("iconOnly") {
            s.width = .points(40)
            s.height = .points(40)
        }
        if part == "icon" && opts["size"] == "small" && flags.contains("iconOnly") {
            s.width = .points(18)
            s.height = .points(18)
        }
        if part == nil && opts["size"] == "small" && flags.contains("iconOnly") && sizeClass == .regular {
            s.width = .points(32)
            s.height = .points(32)
        }
        if part == "icon" && opts["size"] == "small" && flags.contains("iconOnly") && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == nil && opts["size"] == "xsmall" && flags.contains("iconOnly") {
            s.width = .points(32)
            s.height = .points(32)
        }
        if part == "icon" && opts["size"] == "xsmall" && flags.contains("iconOnly") {
            s.width = .points(14)
            s.height = .points(14)
            s.marginStart = -2
            s.marginEnd = -2
        }
        if part == nil && opts["size"] == "xsmall" && flags.contains("iconOnly") && sizeClass == .regular {
            s.width = .points(28)
            s.height = .points(28)
        }
        if part == "icon" && opts["size"] == "xsmall" && flags.contains("iconOnly") && sizeClass == .regular {
            s.width = .points(12)
            s.height = .points(12)
        }
        if part == nil && opts["variant"] == "tag" {
            s.tracking = nil
        }
        if part == nil && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        if part == nil && activeStates.contains(.loading) {
            s.opacity = 0.7
        }
        return s
    })

    public static let choiceGroup = HazelStyleSheet(
        defaults: ["appearance": "list", "columns": "1"],
        inert: [.disabled],
        resolve: { part, opts, flags, activeStates, partStates, inert, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.rowGap = 8
            s.width = .full
        }
        if part == "label" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
            s.weight = 500
        }
        if part == "description" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "error" {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.text = "caption"
        }
        if part == "options" {
            s.layout = .column
            s.rowGap = 12
        }
        if part == "option" {
            s.layout = .row
            s.align = .start
            s.columnGap = 12
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "body"
        }
        if part == "indicator" {
            s.layout = .row
            s.align = .center
            s.shrink = false
            s.minHeight = .points(24)
        }
        if part == "box" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(18)
            s.height = .points(18)
            s.color = HazelColor.token(TesseraTheme.Colors.primary_fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.input), width: 1, inset: true)
            s.transition = 0.15
        }
        if part == "mark" {
            s.width = .points(8)
            s.height = .points(8)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "optionIcon" {
            s.shrink = false
            s.width = .points(24)
            s.height = .points(24)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "optionText" {
            s.layout = .column
            s.rowGap = 4
            s.grow = true
        }
        if part == "optionImage" {
            s.width = .full
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "optionLabel" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "body"
        }
        if part == "optionDescription" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "body"
        }
        if part == "optionBadge" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.numeric = true
        }
        if part == "indicator" && sizeClass == .regular {
            s.minHeight = .points(20)
        }
        if part == "box" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "optionIcon" && sizeClass == .regular {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == "box" && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.primary), width: 1, inset: true)
        }
        if part == "mark" && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
        }
        if part == "mark" && opts["appearance"] == "list" && matchesPartState(partStates, "option", all: [.hover], none: [.selected], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.control_hover_fill)
        }
        if part == "option" && opts["appearance"] == "cards" {
            s.columnGap = 12
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 12
            s.paddingEnd = 12
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.border), width: 1, inset: true)
        }
        if part == "optionLabel" && opts["appearance"] == "cards" {
            s.weight = 500
        }
        if part == "option" && opts["appearance"] == "cards" && sizeClass == .regular {
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == "option" && opts["appearance"] == "cards" && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.primary_subtle_fg)
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.primary), width: 1, inset: true)
        }
        if part == "optionLabel" && opts["appearance"] == "cards" && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.color = HazelColor.token(TesseraTheme.Colors.primary_subtle_fg)
        }
        if part == "optionDescription" && opts["appearance"] == "cards" && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.color = HazelColor.token(TesseraTheme.Colors.primary_subtle_fg)
        }
        if part == "optionIcon" && opts["appearance"] == "cards" && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.color = HazelColor.token(TesseraTheme.Colors.primary_subtle_fg)
        }
        if part == "option" && opts["appearance"] == "cards" && matchesPartState(partStates, "option", all: [.hover], none: [.selected], isInert: inert) {
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.control_hover_edge), width: 1, inset: true)
        }
        if part == nil && opts["appearance"] == "segmented" {
            s.align = .start
        }
        if part == "options" && opts["appearance"] == "segmented" {
            s.layout = .inlineRow
            s.align = .center
            s.columnGap = 2
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 2
            s.paddingEnd = 2
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary_track)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == "option" && opts["appearance"] == "segmented" {
            s.layout = .inlineRow
            s.align = .center
            s.columnGap = 6
            s.minHeight = .points(36)
            s.paddingStart = 10
            s.paddingEnd = 10
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.text = "label"
            s.weight = 500
            s.whitespace = "nowrap"
            s.numeric = true
            s.transition = 0.15
        }
        if part == "optionText" && opts["appearance"] == "segmented" {
            s.layout = .row
            s.rowGap = 0
        }
        if part == "optionLabel" && opts["appearance"] == "segmented" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
        }
        if part == "optionIcon" && opts["appearance"] == "segmented" {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "option" && opts["appearance"] == "segmented" && sizeClass == .regular {
            s.minHeight = .points(28)
            s.text = "caption"
        }
        if part == "optionLabel" && opts["appearance"] == "segmented" && sizeClass == .regular {
            s.text = "caption"
        }
        if part == "option" && opts["appearance"] == "segmented" && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.segment_selected)
        }
        if part == "optionLabel" && opts["appearance"] == "segmented" && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "optionLabel" && opts["appearance"] == "segmented" && matchesPartState(partStates, "option", all: [.hover], none: [.selected], isInert: inert) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["appearance"] == "chips" {
            s.align = .start
        }
        if part == "options" && opts["appearance"] == "chips" {
            s.layout = .row
            s.wrap = true
            s.columnGap = 8
            s.rowGap = 8
        }
        if part == "option" && opts["appearance"] == "chips" {
            s.layout = .inlineRow
            s.align = .center
            s.justify = .center
            s.columnGap = 6
            s.minHeight = .points(32)
            s.paddingStart = 10
            s.paddingEnd = 10
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.text = "label"
            s.weight = 500
            s.whitespace = "nowrap"
            s.transition = 0.15
        }
        if part == "optionText" && opts["appearance"] == "chips" {
            s.layout = .row
            s.rowGap = 0
        }
        if part == "optionLabel" && opts["appearance"] == "chips" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
            s.lineClamp = 1
        }
        if part == "optionIcon" && opts["appearance"] == "chips" {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "option" && opts["appearance"] == "chips" && sizeClass == .regular {
            s.minHeight = .points(28)
        }
        if part == "option" && opts["appearance"] == "chips" && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.chip_selected)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.chip_selected_border)
        }
        if part == "optionLabel" && opts["appearance"] == "chips" && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == "option" && opts["appearance"] == "chips" && matchesPartState(partStates, "option", all: [.hover], none: [.selected], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
        }
        if part == "optionLabel" && opts["appearance"] == "chips" && matchesPartState(partStates, "option", all: [.hover], none: [.selected], isInert: inert) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["appearance"] == "swatches" {
            s.align = .start
        }
        if part == "options" && opts["appearance"] == "swatches" {
            s.layout = .row
            s.wrap = true
            s.columnGap = 8
            s.rowGap = 8
        }
        if part == "option" && opts["appearance"] == "swatches" {
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "indicator" && opts["appearance"] == "swatches" {
            s.minHeight = .points(0)
        }
        if part == "box" && opts["appearance"] == "swatches" {
            s.width = .points(32)
            s.height = .points(32)
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.swatch_edge), width: 1, inset: true)
        }
        if part == "box" && opts["appearance"] == "swatches" && sizeClass == .regular {
            s.width = .points(28)
            s.height = .points(28)
        }
        if part == "box" && flags.contains("multiple") {
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == "mark" && flags.contains("multiple") {
            s.width = .points(16)
            s.height = .points(16)
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 0
            s.baseRadiusBottomStart = 0
            s.baseRadiusBottomEnd = 0
        }
        if part == "mark" && flags.contains("multiple") && sizeClass == .regular {
            s.width = .points(14)
            s.height = .points(14)
        }
        if part == "box" && flags.contains("multiple") && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.primary), width: 1, inset: true)
        }
        if part == "mark" && flags.contains("multiple") && matchesPartState(partStates, "option", all: [.selected], none: [], isInert: inert) {
            s.material = nil; s.background = HazelColor.clear
        }
        if part == "box" && flags.contains("multiple") && matchesPartState(partStates, "option", all: [.hover], none: [.selected], isInert: inert) {
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.control_hover_edge), width: 1, inset: true)
        }
        if part == "mark" && flags.contains("multiple") && matchesPartState(partStates, "option", all: [.hover], none: [.selected], isInert: inert) {
            s.material = nil; s.background = HazelColor.clear
        }
        if part == "options" && opts["appearance"] == "cards" && opts["columns"] == "1" {
            s.rowGap = 0
        }
        if part == "options" && opts["appearance"] == "cards" && opts["columns"] == "2" {
            s.columnGap = 16
            s.rowGap = 16
        }
        if part == "options" && opts["appearance"] == "cards" && opts["columns"] == "3" {
            s.columnGap = 16
            s.rowGap = 16
        }
        if part == nil && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        return s
    })

    public static let composer = HazelStyleSheet(
        inert: [.disabled],
        resolve: { part, _, flags, activeStates, partStates, inert, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.columnGap = 0
            s.width = .full
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.input_card)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == "input" {
            s.width = .full
            s.minHeight = .points(40)
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "body"
        }
        if part == "send" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(32)
            s.height = .points(32)
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.borderColor = HazelColor.clear
            s.borderWidth = 1
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.transition = 0.15
        }
        if part == "sendIcon" {
            s.width = .points(14)
            s.height = .points(14)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "above" {
            s.layout = .row
            s.wrap = true
            s.columnGap = 4
        }
        if part == "actions" {
            s.layout = .row
            s.align = .center
            s.columnGap = 12
        }
        if part == "quote" {
            s.paddingStart = 16
        }
        if part == "codeBlock" {
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "code"
        }
        if part == "subtext" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "context" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "contextLabel" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.grow = true
            s.minWidth = .points(0)
            s.text = "label"
        }
        if part == "contextPrefix" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "contextAuthor" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 600
            s.lineClamp = 1
        }
        if part == "contextText" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.lineClamp = 1
        }
        if part == "contextIcon" {
            s.layout = .row
            s.shrink = false
            s.width = .points(14)
            s.height = .points(14)
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
        }
        if part == "contextTitle" {
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
            s.weight = 600
        }
        if part == "suggestions" {
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 8
            s.paddingEnd = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.14), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.05), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 4, blur: 8, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.4), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 16, blur: 36, spread: -8, color: TesseraTheme.RGBA(0, 0, 0, 0.6), inset: false)])
        }
        if part == "suggestionGroup" {
            s.paddingTop = 8
            s.paddingBottom = 4
            s.paddingStart = 12
            s.paddingEnd = 12
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.weight = 500
        }
        if part == "suggestionEmpty" {
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 8
            s.paddingEnd = 8
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
            s.textAlign = .center
        }
        if part == "suggestion" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 12
            s.paddingEnd = 12
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "label"
        }
        if part == "suggestionFace" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(24)
            s.height = .points(24)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.text = "micro"
            s.weight = 500
        }
        if part == "suggestionIcon" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(24)
            s.height = .points(24)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.color = HazelColor.token(TesseraTheme.Colors.primary_fg)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "suggestionEmoji" {
            s.shrink = false
        }
        if part == "suggestionText" {
            s.layout = .column
            s.grow = true
            s.minWidth = .points(0)
        }
        if part == "suggestionLine" {
            s.layout = .row
            s.wrap = true
            s.align = .center
            s.columnGap = 6
            s.rowGap = 4
            s.minWidth = .points(0)
        }
        if part == "suggestionLabel" {
            s.minWidth = .points(0)
            s.weight = 500
            s.lineClamp = 1
        }
        if part == "suggestionChip" {
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 6
            s.paddingEnd = 6
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.text = "caption"
        }
        if part == "suggestionDescription" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.lineClamp = 1
        }
        if part == nil {
            s.transition = 0.15
            s.transitionEase = "out"
        }
        if part == "input" {
            s.whitespace = "pre-wrap"
            s.overflowWrap = "anywhere"
            s.caretColor = HazelColor.token(TesseraTheme.Colors.primary)
            s.cursor = "text"
        }
        if part == "quote" {
            s.marginTop = 4
            s.marginBottom = 4
            s.italic = true
        }
        if part == "codeBlock" {
            s.marginTop = 8
            s.marginBottom = 8
            s.overflow = .scrollX
            s.whitespace = "pre-wrap"
        }
        if part == "suggestion" {
            s.cursor = "pointer"
        }
        if part == "suggestionFace" {
            s.cornerShape = .continuous
        }
        if part == "send" && sizeClass == .regular {
            s.width = .points(28)
            s.height = .points(28)
        }
        if part == "sendIcon" && sizeClass == .regular {
            s.width = .points(12)
            s.height = .points(12)
        }
        if part == "suggestion" && matchesPartState(partStates, "suggestion", all: [.selected], none: [], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_tint)
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
        }
        if part == "suggestion" && matchesPartState(partStates, "suggestion", all: [.hover], none: [.selected], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash_strong)
        }
        if part == "suggestionChip" && matchesPartState(partStates, "suggestionChip", all: [.emphasized], none: [], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.warning_chip)
            s.color = HazelColor.token(TesseraTheme.Colors.warning_subtle_fg)
        }
        if part == nil && activeStates.contains(.hover) {
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border_hover)
        }
        if part == nil && activeStates.contains(.focusWithin) {
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border_hover)
        }
        if part == "send" && flags.contains("canSend") {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.color = HazelColor.token(TesseraTheme.Colors.primary_fg)
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.16), inset: true), TesseraTheme.ShadowLayer(x: 0, y: -1, blur: 0, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.12), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.08), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.14), inset: true), TesseraTheme.ShadowLayer(x: 0, y: -1, blur: 0, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.2), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == "sendIcon" && flags.contains("canSend") {
            s.color = HazelColor.token(TesseraTheme.Colors.primary_icon)
        }
        if part == "send" && flags.contains("canSend") {
            s.cursor = "pointer"
        }
        if part == "send" && flags.contains("canSend") && matchesPartState(partStates, "send", all: [.hover], none: [.selected], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_hover)
        }
        if part == "sendIcon" && flags.contains("canSend") && matchesPartState(partStates, "send", all: [.hover], none: [.selected], isInert: inert) {
            s.color = HazelColor.token(TesseraTheme.Colors.primary_icon_hover)
        }
        if part == "send" && flags.contains("canSend") && matchesPartState(partStates, "send", all: [.pressed], none: [.selected], isInert: inert) {
            s.scale = 0.96
        }
        if part == nil && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        return s
    })

    public static let datePicker = HazelStyleSheet(
        defaults: ["granularity": "date"],
        inert: [.disabled],
        resolve: { part, opts, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.rowGap = 8
            s.width = .full
        }
        if part == "label" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
            s.weight = 500
        }
        if part == "field" {
            s.layout = .row
            s.align = .center
            s.width = .full
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.clear
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "body"
            s.transition = 0.15
        }
        if part == "segments" {
            s.grow = true
            s.paddingTop = 9
            s.paddingBottom = 9
            s.paddingStart = 13
            s.paddingEnd = 13
        }
        if part == "segment" {
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 2
            s.paddingEnd = 2
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.numeric = true
        }
        if part == "clear" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.paddingTop = 9
            s.paddingBottom = 9
            s.paddingStart = 4
            s.paddingEnd = 4
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "clearIcon" {
            s.width = .points(14)
            s.height = .points(14)
        }
        if part == "trigger" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.paddingTop = 9
            s.paddingBottom = 9
            s.paddingStart = 13
            s.paddingEnd = 13
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.transition = 0.15
        }
        if part == "triggerIcon" {
            s.width = .points(18)
            s.height = .points(18)
        }
        if part == "description" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "error" {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.text = "caption"
        }
        if part == "panel" {
            s.layout = .column
            s.paddingTop = 16
            s.paddingBottom = 16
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
        if part == "calendar" {
            s.layout = .column
        }
        if part == "header" {
            s.layout = .row
            s.align = .center
            s.columnGap = 6
            s.paddingTop = 4
            s.paddingBottom = 20
            s.paddingStart = 6
            s.paddingEnd = 4
        }
        if part == "pickers" {
            s.layout = .row
            s.align = .center
            s.columnGap = 6
            s.grow = true
        }
        if part == "month" {
            s.minWidth = .points(80)
            s.paddingTop = 9
            s.paddingBottom = 9
            s.paddingStart = 13
            s.paddingEnd = 13
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.clear
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "label"
        }
        if part == "year" {
            s.paddingTop = 9
            s.paddingBottom = 9
            s.paddingStart = 13
            s.paddingEnd = 13
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.clear
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "label"
        }
        if part == "pages" {
            s.layout = .row
            s.align = .center
            s.columnGap = 4
        }
        if part == "previous" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.width = .points(32)
            s.height = .points(32)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.transition = 0.15
        }
        if part == "previousIcon" {
            s.width = .points(18)
            s.height = .points(18)
        }
        if part == "next" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.width = .points(32)
            s.height = .points(32)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.transition = 0.15
        }
        if part == "nextIcon" {
            s.width = .points(18)
            s.height = .points(18)
        }
        if part == "grid" {
            s.layout = .column
        }
        if part == "weekdays" {
            s.layout = .row
        }
        if part == "weekday" {
            s.minWidth = .points(44)
            s.paddingBottom = 8
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
            s.leading = .points(24)
            s.weight = 600
            s.textAlign = .center
        }
        if part == "week" {
            s.layout = .row
        }
        if part == "day" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.width = .points(44)
            s.height = .points(44)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.numeric = true
        }
        if part == "label" && sizeClass == .regular {
            s.leading = .points(24)
        }
        if part == "field" && sizeClass == .regular {
            s.leading = .points(24)
        }
        if part == "segments" && sizeClass == .regular {
            s.paddingTop = 5
            s.paddingBottom = 5
            s.paddingStart = 11
            s.paddingEnd = 11
        }
        if part == "clear" && sizeClass == .regular {
            s.paddingTop = 5
            s.paddingBottom = 5
        }
        if part == "trigger" && sizeClass == .regular {
            s.paddingTop = 5
            s.paddingBottom = 5
            s.paddingStart = 11
            s.paddingEnd = 11
        }
        if part == "triggerIcon" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "description" && sizeClass == .regular {
            s.leading = .points(24)
        }
        if part == "error" && sizeClass == .regular {
            s.leading = .points(24)
        }
        if part == "panel" && sizeClass == .regular {
            s.paddingTop = 12
            s.paddingBottom = 8
            s.paddingStart = 8
            s.paddingEnd = 8
            s.text = "label"
        }
        if part == "header" && sizeClass == .regular {
            s.paddingBottom = 16
        }
        if part == "month" && sizeClass == .regular {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 10
            s.paddingEnd = 10
        }
        if part == "year" && sizeClass == .regular {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 10
            s.paddingEnd = 10
        }
        if part == "previous" && sizeClass == .regular {
            s.width = .points(28)
            s.height = .points(28)
        }
        if part == "previousIcon" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "next" && sizeClass == .regular {
            s.width = .points(28)
            s.height = .points(28)
        }
        if part == "nextIcon" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "weekday" && sizeClass == .regular {
            s.minWidth = .points(36)
            s.paddingTop = 2
            s.paddingBottom = 2
        }
        if part == "day" && sizeClass == .regular {
            s.width = .points(36)
            s.height = .points(36)
            s.text = "label"
            s.leading = .points(24)
        }
        if part == "field" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field_hover)
        }
        if part == "field" && flags.contains("invalid") {
            s.borderColor = HazelColor.token(TesseraTheme.Colors.invalid_border)
        }
        if part == "field" && flags.contains("open") {
            s.borderColor = HazelColor.token(TesseraTheme.Colors.focus_ring)
        }
        if part == "label" && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        if part == "field" && activeStates.contains(.disabled) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "description" && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        if part == "error" && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        return s
    })

    public static let dropZone = HazelStyleSheet(
        inert: [.disabled, .loading],
        resolve: { part, _, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.align = .center
            s.rowGap = 8
            s.width = .full
            s.paddingTop = 32
            s.paddingBottom = 32
            s.paddingStart = 16
            s.paddingEnd = 16
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary_faint)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 2
            s.borderStyle = .dashed
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.textAlign = .center
            s.transition = 0.15
        }
        if part == "icon" {
            s.shrink = false
            s.width = .points(32)
            s.height = .points(32)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "text" {
            s.layout = .column
            s.align = .center
            s.rowGap = 2
        }
        if part == "label" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
            s.weight = 500
        }
        if part == "description" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == nil && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary_band)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border_hover)
        }
        if part == nil && flags.contains("over") {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_tint)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.primary)
        }
        if part == nil && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        if part == nil && activeStates.contains(.loading) {
            s.opacity = 0.7
        }
        return s
    })

    public static let link = HazelStyleSheet(
        defaults: ["tone": "accent"],
        resolve: { part, opts, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .inlineRow
        }
        if part == "control" {
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
            s.weight = 500
            s.transition = 0.15
        }
        if part == "icon" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "control" && opts["tone"] == "inline" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 400
        }
        if part == "control" && opts["tone"] == "muted" {
            s.layout = .inlineRow
            s.align = .center
            s.columnGap = 8
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
            s.weight = 400
        }
        if part == "control" && opts["tone"] == "muted" && activeStates.contains(.hover) {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        return s
    })

    public static let searchField = HazelStyleSheet(
        defaults: ["appearance": "field", "width": "auto"],
        resolve: { part, opts, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.width = .full
            s.minWidth = .points(0)
            s.paddingStart = 11
            s.paddingEnd = 11
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field)
            s.borderColor = HazelColor.clear
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.transition = 0.15
        }
        if part == "icon" {
            s.shrink = false
            s.width = .points(20)
            s.height = .points(20)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "input" {
            s.grow = true
            s.minWidth = .points(0)
            s.paddingTop = 9
            s.paddingBottom = 9
            s.paddingStart = 1
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "body"
        }
        if part == "token" {
            s.layout = .inlineRow
            s.align = .center
            s.shrink = false
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 6
            s.paddingEnd = 6
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.wash_strong)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.text = "caption"
            s.weight = 500
            s.whitespace = "nowrap"
        }
        if part == "completion" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "body"
            s.whitespace = "nowrap"
        }
        if part == "shortcut" {
            s.align = .center
            s.justify = .center
            s.hidden = true
            s.minWidth = .points(18)
            s.minHeight = .points(18)
            s.paddingStart = 4
            s.paddingEnd = 4
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
            s.text = "micro"
            s.weight = 500
            s.whitespace = "nowrap"
        }
        if part == nil && sizeClass == .regular {
            s.columnGap = 6
            s.paddingStart = 9
            s.paddingEnd = 9
        }
        if part == "icon" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "input" && sizeClass == .regular {
            s.paddingTop = 5
            s.paddingBottom = 5
            s.leading = .points(24)
        }
        if part == "shortcut" && sizeClass == .regular {
            s.layout = .inlineRow
        }
        if part == nil && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field_hover)
        }
        if part == nil && opts["appearance"] == "bare" {
            s.columnGap = 8
            s.paddingStart = 0
            s.paddingEnd = 0
            s.material = nil; s.background = HazelColor.clear
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 0
            s.baseRadiusBottomStart = 0
            s.baseRadiusBottomEnd = 0
        }
        if part == "icon" && opts["appearance"] == "bare" {
            s.hidden = true
        }
        if part == "input" && opts["appearance"] == "bare" {
            s.paddingTop = 0
            s.paddingBottom = 0
            s.text = "title"
        }
        if part == "completion" && opts["appearance"] == "bare" {
            s.text = "title"
        }
        if part == nil && opts["appearance"] == "bare" && sizeClass == .regular {
            s.columnGap = 8
            s.paddingStart = 0
            s.paddingEnd = 0
        }
        if part == "input" && opts["appearance"] == "bare" && sizeClass == .regular {
            s.paddingTop = 0
            s.paddingBottom = 0
            s.leading = .points(28)
        }
        if part == nil && opts["appearance"] == "bare" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.clear
        }
        if part == nil && opts["width"] == "narrow" {
            s.shrink = false
            s.width = .points(144)
        }
        if part == nil && opts["width"] == "regular" && sizeClass == .regular {
            s.shrink = false
            s.width = .points(256)
        }
        return s
    })

    public static let select = HazelStyleSheet(
        defaults: ["width": "auto"],
        inert: [.disabled],
        resolve: { part, opts, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.width = .full
        }
        if part == "label" {
            s.layout = .column
            s.rowGap = 8
            s.width = .full
        }
        if part == "caption" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
            s.weight = 500
        }
        if part == "control" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.width = .full
            s.paddingStart = 13
            s.paddingEnd = 13
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field)
            s.borderColor = HazelColor.clear
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.transition = 0.15
        }
        if part == "input" {
            s.grow = true
            s.paddingTop = 9
            s.paddingBottom = 9
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "body"
        }
        if part == "icon" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "button" {
            s.shrink = false
            s.width = .points(20)
            s.height = .points(20)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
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
        if part == "listbox" {
            s.layout = .column
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 4
            s.paddingEnd = 4
            s.overflow = .scrollY
        }
        if part == "group" {
            s.layout = .column
        }
        if part == "groupTitle" {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 12
            s.paddingEnd = 12
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.weight = 500
        }
        if part == "option" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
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
        }
        if part == "optionCheck" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "optionText" {
            s.layout = .column
            s.grow = true
        }
        if part == "optionLabel" {
            s.minWidth = .points(0)
            s.lineClamp = 1
        }
        if part == "optionDescription" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
        }
        if part == "content" {
            s.layout = .column
            s.paddingBottom = 4
            s.paddingStart = 4
            s.paddingEnd = 4
        }
        if part == "control" && sizeClass == .regular {
            s.paddingStart = 11
            s.paddingEnd = 11
        }
        if part == "input" && sizeClass == .regular {
            s.paddingTop = 5
            s.paddingBottom = 5
            s.leading = .points(24)
        }
        if part == "button" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "groupTitle" && sizeClass == .regular {
            s.paddingStart = 10
            s.paddingEnd = 10
        }
        if part == "option" && sizeClass == .regular {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 10
            s.paddingEnd = 10
            s.leading = .points(24)
        }
        if part == "control" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field_hover)
        }
        if part == "control" && opts["width"] == "narrow" {
            s.width = .points(144)
        }
        if part == nil && opts["width"] == "narrow" && sizeClass == .regular {
            s.grow = true
            s.width = .points(144)
        }
        if part == "control" && opts["width"] == "regular" && sizeClass == .regular {
            s.width = .points(256)
        }
        if part == "input" && flags.contains("placeholder") {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "caption" && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        if part == "control" && activeStates.contains(.disabled) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
        }
        if part == "input" && activeStates.contains(.disabled) {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "icon" && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        if part == "button" && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        return s
    })

    public static let slider = HazelStyleSheet(
        inert: [.disabled],
        resolve: { part, _, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.rowGap = 8
            s.width = .full
        }
        if part == "header" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
        }
        if part == "label" {
            s.grow = true
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
            s.weight = 500
        }
        if part == "value" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
            s.weight = 500
            s.numeric = true
        }
        if part == "track" {
            s.width = .full
            s.minHeight = .points(6)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "fill" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "level" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "thumb" {
            s.width = .points(20)
            s.height = .points(20)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.toggle_thumb)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.thumb_edge)
            s.borderWidth = 1
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.35), inset: false)])
        }
        if part == nil && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        return s
    })

    public static let textArea = HazelStyleSheet(
        inert: [.disabled],
        resolve: { part, _, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.rowGap = 8
            s.width = .full
        }
        if part == "label" {
            s.layout = .row
            s.wrap = true
            s.columnGap = 4
            s.rowGap = 8
            s.width = .full
        }
        if part == "caption" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
            s.weight = 500
        }
        if part == "required" {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.text = "label"
        }
        if part == "input" {
            s.width = .full
            s.minHeight = .points(56)
            s.paddingTop = 9
            s.paddingBottom = 9
            s.paddingStart = 13
            s.paddingEnd = 13
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.borderColor = HazelColor.clear
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "body"
            s.transition = 0.15
        }
        if part == "description" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "error" {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.text = "caption"
        }
        if part == "input" && sizeClass == .regular {
            s.paddingTop = 5
            s.paddingBottom = 5
            s.paddingStart = 11
            s.paddingEnd = 11
            s.leading = .points(24)
        }
        if part == "input" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field_hover)
        }
        if part == "input" && flags.contains("invalid") {
            s.borderColor = HazelColor.token(TesseraTheme.Colors.invalid_border)
        }
        if part == "caption" && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        if part == "input" && activeStates.contains(.disabled) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "description" && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        return s
    })

    public static let textField = HazelStyleSheet(
        inert: [.disabled],
        resolve: { part, _, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.rowGap = 8
            s.width = .full
        }
        if part == "label" {
            s.layout = .row
            s.wrap = true
            s.columnGap = 4
            s.rowGap = 8
            s.width = .full
        }
        if part == "caption" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
            s.weight = 500
        }
        if part == "required" {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.text = "label"
        }
        if part == "control" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.width = .full
            s.paddingStart = 13
            s.paddingEnd = 13
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field)
            s.borderColor = HazelColor.clear
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.transition = 0.15
        }
        if part == "prefix" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "body"
            s.whitespace = "nowrap"
        }
        if part == "input" {
            s.grow = true
            s.paddingTop = 9
            s.paddingBottom = 9
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "body"
        }
        if part == "suffix" {
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "body"
            s.whitespace = "nowrap"
        }
        if part == "reveal" {
            s.shrink = false
            s.width = .points(20)
            s.height = .points(20)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.transition = 0.15
        }
        if part == "copy" {
            s.shrink = false
            s.width = .points(20)
            s.height = .points(20)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.transition = 0.15
        }
        if part == "description" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "error" {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.text = "caption"
        }
        if part == "control" && sizeClass == .regular {
            s.paddingStart = 11
            s.paddingEnd = 11
        }
        if part == "input" && sizeClass == .regular {
            s.paddingTop = 5
            s.paddingBottom = 5
            s.leading = .points(24)
        }
        if part == "reveal" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "copy" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "control" && activeStates.contains(.hover) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.field_hover)
        }
        if part == "control" && flags.contains("readOnly") {
            s.material = nil; s.background = HazelColor.clear
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "input" && flags.contains("monospace") {
            s.text = "code"
        }
        if part == "control" && flags.contains("invalid") {
            s.borderColor = HazelColor.token(TesseraTheme.Colors.invalid_border)
        }
        if part == "copy" && flags.contains("copied") {
            s.color = HazelColor.token(TesseraTheme.Colors.success)
        }
        if part == "caption" && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        if part == "control" && activeStates.contains(.disabled) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
        }
        if part == "input" && activeStates.contains(.disabled) {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "description" && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        return s
    })

    public static let toggle = HazelStyleSheet(
        defaults: ["appearance": "switch"],
        inert: [.disabled],
        resolve: { part, opts, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.columnGap = 24
            s.width = .full
        }
        if part == "text" {
            s.layout = .column
            s.rowGap = 4
            s.grow = true
        }
        if part == "label" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "body"
            s.weight = 500
        }
        if part == "description" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "control" {
            s.layout = .row
            s.shrink = false
        }
        if part == "control" && opts["appearance"] == "switch" {
            s.paddingTop = 3
            s.paddingBottom = 3
            s.paddingStart = 3
            s.paddingEnd = 3
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.toggle_track)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.toggle_edge), width: 1, inset: true)
            s.transition = 0.2
        }
        if part == "thumb" && opts["appearance"] == "switch" {
            s.width = .points(18)
            s.height = .points(18)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.toggle_thumb)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.35), inset: false)])
        }
        if part == "thumb" && opts["appearance"] == "switch" && sizeClass == .regular {
            s.width = .points(14)
            s.height = .points(14)
        }
        if part == "control" && opts["appearance"] == "switch" && activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
        }
        if part == nil && opts["appearance"] == "checkbox" {
            s.align = .start
            s.columnGap = 12
        }
        if part == "control" && opts["appearance"] == "checkbox" {
            s.align = .center
            s.minHeight = .points(24)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == "box" && opts["appearance"] == "checkbox" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.width = .points(18)
            s.height = .points(18)
            s.color = HazelColor.token(TesseraTheme.Colors.primary_fg)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.input), width: 1, inset: true)
            s.transition = 0.15
        }
        if part == "mark" && opts["appearance"] == "checkbox" {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "control" && opts["appearance"] == "checkbox" && sizeClass == .regular {
            s.minHeight = .points(20)
        }
        if part == "box" && opts["appearance"] == "checkbox" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "mark" && opts["appearance"] == "checkbox" && sizeClass == .regular {
            s.width = .points(14)
            s.height = .points(14)
        }
        if part == "box" && opts["appearance"] == "checkbox" && activeStates.contains(.selected) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.primary), width: 1, inset: true)
        }
        if part == "box" && flags.contains("indeterminate") {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.primary), width: 1, inset: true)
        }
        if part == nil && activeStates.contains(.disabled) {
            s.opacity = 0.5
        }
        return s
    })
}
