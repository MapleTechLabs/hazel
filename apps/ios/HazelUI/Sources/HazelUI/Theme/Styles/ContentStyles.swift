import CoreGraphics
import SwiftUI

extension HazelControlStyles {
    public static let avatar = HazelStyleSheet(
        defaults: ["size": "regular", "presence": "none", "mark": "none", "corners": "auto", "tint": "none"],
        resolve: { part, opts, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(20)
            s.height = .points(20)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.text = "micro"
            s.weight = 500
        }
        if part == "image" {
            s.width = .points(20)
            s.height = .points(20)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "presence" {
            s.width = .points(8)
            s.height = .points(8)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.bg)
            s.borderWidth = 1
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "mark" {
            s.width = .points(10)
            s.height = .points(10)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 2
            s.baseRadiusTopEnd = 2
            s.baseRadiusBottomStart = 2
            s.baseRadiusBottomEnd = 2
        }
        if part == nil && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "image" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "presence" && sizeClass == .regular {
            s.width = .points(6)
            s.height = .points(6)
        }
        if part == nil && activeStates.contains(.focusVisible) {
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.ring), width: 1, inset: true)
        }
        if part == nil && opts["size"] == "medium" {
            s.width = .points(40)
            s.height = .points(40)
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.text = "label"
        }
        if part == "image" && opts["size"] == "medium" {
            s.width = .points(40)
            s.height = .points(40)
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "presence" && opts["size"] == "medium" {
            s.width = .points(10)
            s.height = .points(10)
        }
        if part == "mark" && opts["size"] == "medium" {
            s.width = .points(14)
            s.height = .points(14)
        }
        if part == nil && opts["size"] == "medium" && sizeClass == .regular {
            s.width = .points(40)
            s.height = .points(40)
        }
        if part == "image" && opts["size"] == "medium" && sizeClass == .regular {
            s.width = .points(40)
            s.height = .points(40)
        }
        if part == "presence" && opts["size"] == "medium" && sizeClass == .regular {
            s.width = .points(10)
            s.height = .points(10)
        }
        if part == nil && opts["size"] == "large" {
            s.width = .points(48)
            s.height = .points(48)
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.text = "title"
        }
        if part == "image" && opts["size"] == "large" {
            s.width = .points(48)
            s.height = .points(48)
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "presence" && opts["size"] == "large" {
            s.width = .points(12)
            s.height = .points(12)
        }
        if part == "mark" && opts["size"] == "large" {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == nil && opts["size"] == "large" && sizeClass == .regular {
            s.width = .points(48)
            s.height = .points(48)
        }
        if part == "image" && opts["size"] == "large" && sizeClass == .regular {
            s.width = .points(48)
            s.height = .points(48)
        }
        if part == "presence" && opts["size"] == "large" && sizeClass == .regular {
            s.width = .points(12)
            s.height = .points(12)
        }
        if part == nil && opts["size"] == "xxsmall" {
            s.width = .points(16)
            s.height = .points(16)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.text = "micro"
        }
        if part == "image" && opts["size"] == "xxsmall" {
            s.width = .points(16)
            s.height = .points(16)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == nil && opts["size"] == "xxsmall" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "image" && opts["size"] == "xxsmall" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == nil && opts["size"] == "xsmall" {
            s.width = .points(24)
            s.height = .points(24)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.text = "micro"
        }
        if part == "image" && opts["size"] == "xsmall" {
            s.width = .points(24)
            s.height = .points(24)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == nil && opts["size"] == "xsmall" && sizeClass == .regular {
            s.width = .points(24)
            s.height = .points(24)
        }
        if part == "image" && opts["size"] == "xsmall" && sizeClass == .regular {
            s.width = .points(24)
            s.height = .points(24)
        }
        if part == nil && opts["size"] == "small" {
            s.width = .points(32)
            s.height = .points(32)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.text = "caption"
        }
        if part == "image" && opts["size"] == "small" {
            s.width = .points(32)
            s.height = .points(32)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == nil && opts["size"] == "small" && sizeClass == .regular {
            s.width = .points(32)
            s.height = .points(32)
        }
        if part == "image" && opts["size"] == "small" && sizeClass == .regular {
            s.width = .points(32)
            s.height = .points(32)
        }
        if part == nil && opts["size"] == "xlarge" {
            s.width = .points(56)
            s.height = .points(56)
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.text = "title"
        }
        if part == "image" && opts["size"] == "xlarge" {
            s.width = .points(56)
            s.height = .points(56)
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == nil && opts["size"] == "xlarge" && sizeClass == .regular {
            s.width = .points(56)
            s.height = .points(56)
        }
        if part == "image" && opts["size"] == "xlarge" && sizeClass == .regular {
            s.width = .points(56)
            s.height = .points(56)
        }
        if part == nil && opts["size"] == "inline" {
            s.width = .points(20)
            s.height = .points(20)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.text = "micro"
        }
        if part == "image" && opts["size"] == "inline" {
            s.width = .points(20)
            s.height = .points(20)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == nil && opts["size"] == "inline" && sizeClass == .regular {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == "image" && opts["size"] == "inline" && sizeClass == .regular {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == nil && opts["size"] == "row" {
            s.width = .points(28)
            s.height = .points(28)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
            s.text = "tiny"
        }
        if part == "image" && opts["size"] == "row" {
            s.width = .points(28)
            s.height = .points(28)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == nil && opts["size"] == "row" && sizeClass == .regular {
            s.width = .points(28)
            s.height = .points(28)
        }
        if part == "image" && opts["size"] == "row" && sizeClass == .regular {
            s.width = .points(28)
            s.height = .points(28)
        }
        if part == "presence" && opts["presence"] == "online" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.presence_online)
        }
        if part == "presence" && opts["presence"] == "away" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.presence_away)
        }
        if part == "presence" && opts["presence"] == "busy" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.presence_busy)
        }
        if part == "presence" && opts["presence"] == "offline" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.presence_offline), width: 1, inset: true)
        }
        if part == nil && opts["corners"] == "round" {
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "image" && opts["corners"] == "round" {
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == nil && opts["tint"] == "accent" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.primary_subtle_fg)
            s.weight = 600
        }
        if part == nil && opts["tint"] == "info" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.info_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.info_subtle_fg)
            s.weight = 600
        }
        if part == nil && opts["tint"] == "success" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.success_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.success_subtle_fg)
            s.weight = 600
        }
        if part == nil && opts["tint"] == "warning" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.warning_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.warning_subtle_fg)
            s.weight = 600
        }
        if part == nil && opts["tint"] == "danger" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.weight = 600
        }
        if part == nil && opts["tint"] == "neutral" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.secondary_fg)
            s.weight = 600
        }
        if part == nil && flags.contains("placeholder") {
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.placeholder_edge)
            s.borderWidth = 1
        }
        if part == nil && opts["corners"] == "square" && opts["size"] == "xxsmall" {
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == "image" && opts["corners"] == "square" && opts["size"] == "xxsmall" {
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == nil && opts["corners"] == "square" && opts["size"] == "inline" {
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == "image" && opts["corners"] == "square" && opts["size"] == "inline" {
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == nil && opts["corners"] == "square" && opts["size"] == "regular" {
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == "image" && opts["corners"] == "square" && opts["size"] == "regular" {
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == nil && opts["corners"] == "square" && opts["size"] == "xsmall" {
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "image" && opts["corners"] == "square" && opts["size"] == "xsmall" {
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == nil && opts["corners"] == "square" && opts["size"] == "row" {
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "image" && opts["corners"] == "square" && opts["size"] == "row" {
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == nil && opts["corners"] == "square" && opts["size"] == "small" {
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == "image" && opts["corners"] == "square" && opts["size"] == "small" {
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == nil && opts["corners"] == "square" && opts["size"] == "medium" {
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == "image" && opts["corners"] == "square" && opts["size"] == "medium" {
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == nil && opts["corners"] == "square" && opts["size"] == "large" {
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "image" && opts["corners"] == "square" && opts["size"] == "large" {
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == nil && opts["corners"] == "square" && opts["size"] == "xlarge" {
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "image" && opts["corners"] == "square" && opts["size"] == "xlarge" {
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        return s
    })

    public static let avatarStack = HazelStyleSheet(
        defaults: ["layout": "row"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .inlineRow
            s.align = .center
            s.shrink = false
        }
        if part == "children" {
            s.marginStart = -2
            s.marginEnd = -2
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.bg), width: 1, inset: true)
        }
        if part == "overflow" {
            s.paddingStart = 6
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "tiny"
            s.whitespace = "nowrap"
            s.numeric = true
        }
        return s
    })

    public static let badge = HazelStyleSheet(
        defaults: ["tone": "neutral", "appearance": "solid", "size": "regular", "severity": "none"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .inlineRow
            s.align = .center
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.weight = 500
            s.whitespace = "nowrap"
            s.numeric = true
        }
        if part == "icon" {
            s.shrink = false
        }
        if part == "label" {
            s.minWidth = .points(0)
        }
        if part == "detail" {
            s.opacity = 0.8
            s.weight = 400
        }
        if part == nil && opts["tone"] == "neutral" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.secondary_fg)
        }
        if part == nil && opts["tone"] == "accent" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
        }
        if part == nil && opts["tone"] == "success" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.success_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.success_subtle_fg)
        }
        if part == nil && opts["tone"] == "warning" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.warning_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.warning_subtle_fg)
        }
        if part == nil && opts["tone"] == "danger" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == nil && opts["tone"] == "info" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.info_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.info_subtle_fg)
        }
        if part == nil && opts["appearance"] == "outline" {
            s.material = nil; s.background = HazelColor.clear
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.border), width: 1, inset: true)
        }
        if part == nil && opts["appearance"] == "quiet" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == nil && opts["appearance"] == "quietOutline" {
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.ring = HazelStyle.Ring(color: HazelColor.token(TesseraTheme.Colors.border), width: 1, inset: true)
        }
        if part == nil && opts["appearance"] == "plain" {
            s.material = nil; s.background = HazelColor.clear
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["size"] == "regular" {
            s.columnGap = 6
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 6
            s.paddingEnd = 6
            s.text = "caption"
            s.leading = .points(16)
        }
        if part == "icon" && opts["size"] == "regular" {
            s.width = .points(12)
            s.height = .points(12)
        }
        if part == nil && opts["size"] == "small" {
            s.columnGap = 4
            s.paddingTop = 1
            s.paddingBottom = 1
            s.paddingStart = 4
            s.paddingEnd = 4
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.text = "micro"
        }
        if part == "icon" && opts["size"] == "small" {
            s.width = .points(10)
            s.height = .points(10)
        }
        if part == nil && opts["size"] == "large" {
            s.columnGap = 6
            s.minHeight = .points(28)
            s.paddingStart = 6
            s.paddingEnd = 8
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.text = "caption"
        }
        if part == "icon" && opts["size"] == "large" {
            s.width = .points(16)
            s.height = .points(16)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == nil && flags.contains("pill") {
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == nil && flags.contains("truncate") {
            s.shrink = true
            s.minWidth = .points(0)
        }
        if part == "label" && flags.contains("truncate") {
            s.minWidth = .points(0)
            s.lineClamp = 1
        }
        if part == nil && flags.contains("regularOnly") {
            s.hidden = true
        }
        if part == nil && flags.contains("regularOnly") && sizeClass == .regular {
            s.layout = .inlineRow
            s.hidden = false
        }
        if part == nil && opts["size"] == "regular" && flags.contains("pill") {
            s.paddingStart = 8
            s.paddingEnd = 8
        }
        if part == nil && opts["size"] == "small" && flags.contains("pill") {
            s.paddingStart = 6
            s.paddingEnd = 6
        }
        if part == nil && opts["appearance"] == "plain" {
            s.columnGap = 4
            s.paddingTop = 0
            s.paddingBottom = 0
            s.paddingStart = 0
            s.paddingEnd = 0
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 0
            s.baseRadiusBottomStart = 0
            s.baseRadiusBottomEnd = 0
            s.text = "label"
            s.leading = .points(20)
            s.weight = 400
        }
        if part == nil && opts["appearance"] == "plain" && opts["tone"] == "info" {
            s.color = HazelColor.token(TesseraTheme.Colors.info_subtle_fg)
        }
        if part == nil && opts["appearance"] == "solid" && opts["size"] == "regular" {
            s.columnGap = 4
        }
        if part == nil && opts["appearance"] == "outline" && opts["size"] == "large" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["appearance"] == "outline" && opts["severity"] == "low" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["appearance"] == "outline" && opts["severity"] == "medium" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["appearance"] == "outline" && opts["severity"] == "high" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        return s
    })

    public static let banner = HazelStyleSheet(
        defaults: ["tone": "info", "appearance": "callout"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.columnGap = 12
            s.borderWidth = 1
            s.text = "label"
        }
        if part == "icon" {
            s.shrink = false
            s.width = .points(20)
            s.height = .points(20)
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 2
            s.paddingEnd = 2
            s.marginStart = -2
            s.marginEnd = -2
        }
        if part == "content" {
            s.layout = .column
            s.rowGap = 4
            s.grow = true
            s.shrink = true
            s.minWidth = .points(0)
        }
        if part == "title" {
            s.weight = 500
        }
        if part == "actions" {
            s.layout = .row
            s.wrap = true
            s.align = .center
            s.columnGap = 8
            s.paddingTop = 8
        }
        if part == "dismiss" {
            s.shrink = false
            s.width = .points(20)
            s.height = .points(20)
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 2
            s.paddingEnd = 2
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.opacity = 0.7
            s.transition = 0.15
        }
        if part == nil && opts["tone"] == "neutral" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.secondary_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == nil && opts["tone"] == "accent" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.primary_tint)
        }
        if part == nil && opts["tone"] == "success" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.success_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.success_subtle_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.success_edge)
        }
        if part == nil && opts["tone"] == "warning" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.warning_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.warning_subtle_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.warning_edge)
        }
        if part == nil && opts["tone"] == "danger" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.danger_edge)
        }
        if part == nil && opts["tone"] == "info" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.info_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.info_subtle_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.info_edge)
        }
        if part == nil && opts["appearance"] == "callout" {
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 12
            s.paddingEnd = 12
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == nil && opts["appearance"] == "bar" {
            s.align = .center
            s.columnGap = 0
            s.shrink = false
            s.minHeight = .points(28)
            s.marginStart = 12
            s.marginEnd = 12
            s.borderWidth = 0
            s.baseRadiusTopStart = 0
            s.baseRadiusTopEnd = 0
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.06), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: -1, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 3, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.35), inset: false)])
            s.text = "caption"
        }
        if part == "content" && opts["appearance"] == "bar" {
            s.layout = .row
            s.align = .center
            s.columnGap = 0
            s.rowGap = 0
        }
        if part == "title" && opts["appearance"] == "bar" {
            s.grow = true
            s.minWidth = .points(0)
            s.paddingStart = 12
            s.paddingEnd = 12
            s.lineClamp = 1
        }
        if part == "actions" && opts["appearance"] == "bar" {
            s.wrap = false
            s.columnGap = 0
            s.paddingTop = 0
        }
        if part == "dismiss" && opts["appearance"] == "bar" {
            s.marginStart = 4
            s.marginEnd = 4
        }
        if part == nil && opts["appearance"] == "bar" && opts["tone"] == "accent" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.color = HazelColor.token(TesseraTheme.Colors.primary_fg)
        }
        return s
    })

    public static let callTile = HazelStyleSheet(
        defaults: ["kind": "person"],
        resolve: { part, opts, flags, activeStates, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "label" {
            s.layout = .row
            s.align = .center
            s.columnGap = 6
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 8
            s.paddingEnd = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
            s.text = "caption"
        }
        if part == "name" {
            s.minWidth = .points(0)
            s.weight = 500
            s.lineClamp = 1
        }
        if part == "detail" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.lineClamp = 1
        }
        if part == "marks" {
            s.layout = .row
            s.align = .center
            s.columnGap = 4
            s.paddingTop = 4
            s.paddingBottom = 4
            s.paddingStart = 6
            s.paddingEnd = 6
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == "actions" {
            s.layout = .row
            s.align = .center
            s.columnGap = 2
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 2
            s.paddingEnd = 2
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == nil {
            s.width = .full
            s.minWidth = .points(0)
            s.minHeight = .points(0)
            s.aspectRatio = 1.777778
            s.overflow = .clip
        }
        if part == "media" {
            s.hidden = true
            s.pin = .fill(top: nil, bottom: nil, start: nil, end: nil)
            s.zIndex = 0
        }
        if part == "label" {
            s.minWidth = .points(0)
            s.pin = .anchor("bottomStart", x: 8, y: 8)
            s.zIndex = 1
        }
        if part == "name" {
            s.shrink = true
            s.minWidth = .points(0)
        }
        if part == "detail" {
            s.minWidth = .points(0)
        }
        if part == "marks" {
            s.pin = .anchor("bottomEnd", x: 8, y: 8)
            s.zIndex = 1
        }
        if part == "actions" {
            s.pin = .anchor("topEnd", x: 8, y: 8)
            s.zIndex = 2
            s.opacity = 0
            s.transition = 0.15
            s.transitionEase = "out"
        }
        if part == "actions" && activeStates.contains(.hover) {
            s.opacity = 1
        }
        if part == "actions" && activeStates.contains(.focusWithin) {
            s.opacity = 1
        }
        if part == "media" && flags.contains("video") {

        }
        return s
    })

    public static let channelIcon = HazelStyleSheet(
        defaults: ["sync": "none"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .inlineRow
            s.align = .center
            s.justify = .center
            s.shrink = false
        }
        if part == "glyph" {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == "emoji" {
            s.layout = .inlineRow
            s.align = .center
            s.justify = .center
            s.width = .points(20)
            s.height = .points(20)
            s.text = "body"
            s.leading = .points(16)
        }
        if part == "logo" {
            s.layout = .inlineRow
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(20)
            s.height = .points(20)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.text = "micro"
            s.weight = 600
        }
        if part == "lock" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.width = .points(12)
            s.height = .points(12)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "lockIcon" {
            s.width = .points(8)
            s.height = .points(8)
        }
        if part == "partners" {
            s.layout = .row
            s.align = .end
        }
        if part == "partner" {
            s.layout = .inlineRow
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(12)
            s.height = .points(12)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.text = "micro"
            s.leading = .points(12)
            s.weight = 600
        }
        if part == "sync" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.width = .points(12)
            s.height = .points(12)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "syncLogo" {
            s.width = .points(8)
            s.height = .points(8)
        }
        if part == "glyph" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "emoji" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
            s.leading = .points(14)
        }
        if part == "logo" && sizeClass == .regular {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == "syncLogo" && opts["sync"] == "discord" {
            s.color = HazelColor.token(TesseraTheme.Colors.discord)
        }
        if part == nil && flags.contains("tile") {
            s.width = .points(40)
            s.height = .points(40)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == "glyph" && flags.contains("tile") {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == "emoji" && flags.contains("tile") {
            s.width = .points(20)
            s.height = .points(20)
            s.text = "title"
            s.leading = .points(18)
        }
        if part == "logo" && flags.contains("tile") {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == "glyph" && flags.contains("tile") && sizeClass == .regular {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == "emoji" && flags.contains("tile") && sizeClass == .regular {
            s.width = .points(20)
            s.height = .points(20)
            s.leading = .points(18)
        }
        if part == "logo" && flags.contains("tile") && sizeClass == .regular {
            s.width = .points(20)
            s.height = .points(20)
        }
        if part == nil && flags.contains("tileBorder") {
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
        }
        return s
    })

    public static let chart = HazelStyleSheet(
        defaults: ["kind": "line", "size": "regular"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == "axis" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.numeric = true
        }
        if part == "legend" {
            s.layout = .row
            s.wrap = true
            s.align = .center
            s.columnGap = 16
            s.rowGap = 4
            s.marginBottom = 16
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
        }
        if part == "legendItem" {
            s.layout = .inlineRow
            s.align = .center
            s.columnGap = 6
        }
        if part == "tooltip" {
            s.paddingTop = 10
            s.paddingBottom = 10
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 2, blur: 4, spread: -2, color: TesseraTheme.RGBA(0, 0, 0, 0.05), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 6, blur: 16, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.1), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.04), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 2, blur: 4, spread: -2, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 6, blur: 16, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.45), inset: false)])
            s.text = "label"
        }
        if part == "tooltipHeading" {
            s.marginBottom = 8
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 500
        }
        if part == "tooltipLabel" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "tooltipValue" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 500
            s.numeric = true
        }
        if part == "skeleton" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        return s
    })

    public static let codeBlock = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == "header" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 12
            s.paddingEnd = 12
            s.ruleBottom = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == "title" {
            s.grow = true
            s.shrink = true
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.lineClamp = 1
        }
        if part == "copy" {
            s.layout = .row
            s.align = .center
            s.columnGap = 4
            s.shrink = false
            s.minHeight = .points(24)
            s.paddingStart = 8
            s.paddingEnd = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.fg_tint)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.text = "caption"
            s.weight = 500
            s.transition = 0.15
        }
        if part == "copyIcon" {
            s.shrink = false
            s.width = .points(14)
            s.height = .points(14)
        }
        if part == "code" {
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 16
            s.paddingEnd = 16
            s.overflow = .scrollX
            s.text = "code"
        }
        return s
    })

    public static let emptyState = HazelStyleSheet(
        defaults: ["illustration": "none"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.align = .center
            s.justify = .center
            s.rowGap = 4
            s.width = .full
            s.paddingTop = 56
            s.paddingBottom = 56
            s.textAlign = .center
        }
        if part == "illustration" {
            s.marginBottom = 12
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
            s.opacity = 0.5
        }
        if part == "tile" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(48)
            s.height = .points(48)
            s.marginBottom = 16
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "icon" {
            s.width = .points(24)
            s.height = .points(24)
        }
        if part == "title" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "body"
            s.weight = 600
        }
        if part == "description" {
            s.marginBottom = 16
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
        }
        if part == "content" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
        }
        if part == nil && opts["illustration"] == "squirrel" {
            s.rowGap = 12
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == "illustration" && opts["illustration"] == "squirrel" {
            s.width = .points(144)
            s.height = .points(144)
            s.marginBottom = 0
        }
        if part == "title" && opts["illustration"] == "squirrel" {
            s.text = "hero"
            s.font = "mono"
            s.weight = 700
            s.textAlign = .center
        }
        if part == nil && opts["illustration"] == "squirrel" && sizeClass == .regular {
            s.rowGap = 0
            s.paddingTop = 32
            s.paddingBottom = 32
            s.paddingStart = 32
            s.paddingEnd = 32
        }
        if part == "illustration" && opts["illustration"] == "squirrel" && sizeClass == .regular {
            s.width = .points(420)
            s.height = .points(420)
        }
        if part == "title" && opts["illustration"] == "squirrel" && sizeClass == .regular {
            s.textAlign = .start
        }
        return s
    })

    public static let heading = HazelStyleSheet(
        defaults: ["level": "2", "size": "auto"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 600
        }
        if part == nil && opts["level"] == "1" {
            s.text = "display"
        }
        if part == nil && opts["level"] == "2" {
            s.text = "title"
        }
        if part == nil && opts["level"] == "3" {
            s.text = "label"
        }
        if part == nil && opts["size"] == "large" {
            s.text = "headline"
        }
        return s
    })

    public static let heatmap = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == "months" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.leading = .points(12)
        }
        if part == "weekdays" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.leading = .points(12)
        }
        if part == "tooltip" {
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 10
            s.paddingEnd = 10
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 2, blur: 4, spread: -2, color: TesseraTheme.RGBA(0, 0, 0, 0.05), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 6, blur: 16, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.1), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.04), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 2, blur: 4, spread: -2, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 6, blur: 16, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.45), inset: false)])
            s.text = "caption"
        }
        if part == "tooltipValue" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.weight = 500
        }
        if part == "tooltipDate" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "legend" {
            s.layout = .row
            s.align = .center
            s.columnGap = 4
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
        }
        if part == "swatch" {
            s.width = .points(10)
            s.height = .points(10)
            s.baseRadiusTopStart = 2
            s.baseRadiusTopEnd = 2
            s.baseRadiusBottomStart = 2
            s.baseRadiusBottomEnd = 2
        }
        return s
    })

    public static let iconTile = HazelStyleSheet(
        defaults: ["tone": "neutral", "size": "regular"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        if part == "icon" {
            s.width = .points(20)
            s.height = .points(20)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == nil && opts["tone"] == "neutral" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
        }
        if part == nil && opts["tone"] == "accent" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_wash)
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.primary_tint)
        }
        if part == nil && opts["tone"] == "danger" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.danger_wash)
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.danger_tint)
        }
        if part == nil && opts["tone"] == "warning" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.warning_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.warning_subtle_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.warning_edge)
        }
        if part == nil && opts["tone"] == "success" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.success_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.success_subtle_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.success_edge)
        }
        if part == nil && opts["tone"] == "mark" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.borderWidth = 0
        }
        if part == nil && opts["size"] == "regular" {
            s.width = .points(40)
            s.height = .points(40)
        }
        if part == nil && opts["size"] == "small" {
            s.width = .points(32)
            s.height = .points(32)
        }
        if part == nil && opts["size"] == "xsmall" {
            s.width = .points(24)
            s.height = .points(24)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "icon" && opts["size"] == "xsmall" {
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == nil && opts["size"] == "fill" {
            s.width = .full
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "icon" && opts["size"] == "fill" {
            s.width = .points(40)
            s.height = .points(40)
        }
        return s
    })

    public static let image = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.shrink = false
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
        }
        return s
    })

    public static let peopleStrip = HazelStyleSheet(
        resolve: { part, _, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .row
            s.columnGap = 12
            s.paddingStart = 16
            s.paddingEnd = 16
            s.overflow = .scrollX
        }
        if part == "tile" {
            s.layout = .column
            s.align = .center
            s.rowGap = 6
            s.shrink = false
        }
        if part == "avatar" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.shrink = false
            s.width = .points(56)
            s.height = .points(56)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
        }
        if part == "presence" {
            s.width = .points(12)
            s.height = .points(12)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "label" {
            s.width = .full
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.textAlign = .center
            s.lineClamp = 1
        }
        return s
    })

    public static let progress = HazelStyleSheet(
        defaults: ["appearance": "bar"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.rowGap = 8
        }
        if part == "label" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "label"
            s.weight = 500
            s.lineClamp = 1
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
            s.minHeight = .points(6)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary)
            s.baseRadiusTopStart = 9999
            s.baseRadiusTopEnd = 9999
            s.baseRadiusBottomStart = 9999
            s.baseRadiusBottomEnd = 9999
        }
        if part == "spinner" {
            s.shrink = false
            s.width = .points(16)
            s.height = .points(16)
        }
        if part == nil && opts["appearance"] == "bar" {
            s.grow = true
            s.shrink = true
            s.width = .full
        }
        if part == nil && opts["appearance"] == "spinner" {
            s.layout = .column
            s.align = .center
            s.justify = .center
            s.rowGap = 12
            s.shrink = false
            s.width = .full
            s.paddingTop = 40
            s.paddingBottom = 40
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "label" && opts["appearance"] == "spinner" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.weight = 400
            s.textAlign = .center
        }
        if part == "spinner" && opts["appearance"] == "spinner" {
            s.width = .points(24)
            s.height = .points(24)
        }
        if part == nil && opts["appearance"] == "meter" {
            s.rowGap = 0
            s.minWidth = .points(80)
        }
        if part == "track" && opts["appearance"] == "meter" {
            s.minHeight = .points(4)
        }
        if part == "fill" && opts["appearance"] == "meter" {
            s.minHeight = .points(4)
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.chart_expansion)
        }
        if part == nil && opts["appearance"] == "inline" {
            s.layout = .inlineRow
            s.align = .center
            s.shrink = false
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
        }
        if part == "spinner" && opts["appearance"] == "inline" {
            s.width = .points(14)
            s.height = .points(14)
        }
        return s
    })

    public static let richText = HazelStyleSheet(
        resolve: { part, _, flags, _, partStates, inert, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.layout = .column
            s.rowGap = 4
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "body"
        }
        if part == "marker" {
            s.paddingStart = 4
            s.paddingEnd = 4
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == "mention" {
            s.paddingStart = 4
            s.paddingEnd = 4
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.weight = 500
            s.transition = 0.15
        }
        if part == "link" {
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
            s.transition = 0.15
        }
        if part == "code" {
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 4
            s.paddingEnd = 4
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.muted)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.text = "code"
        }
        if part == "strong" {
            s.weight = 700
        }
        if part == "codeFrame" {
            s.layout = .column
        }
        if part == "codeTools" {
            s.layout = .row
            s.align = .center
            s.columnGap = 8
        }
        if part == "codeLanguage" {
            s.layout = .inlineRow
            s.align = .center
            s.paddingTop = 2
            s.paddingBottom = 2
            s.paddingStart = 8
            s.paddingEnd = 8
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.info_subtle)
            s.color = HazelColor.token(TesseraTheme.Colors.info_subtle_fg)
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.text = "caption"
            s.leading = .points(20)
            s.weight = 500
            s.whitespace = "nowrap"
        }
        if part == "codeCopy" {
            s.layout = .row
            s.align = .center
            s.justify = .center
            s.paddingTop = 6
            s.paddingBottom = 6
            s.paddingStart = 6
            s.paddingEnd = 6
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.fg_tint)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
            s.opacity = 0
            s.transition = 0.15
        }
        if part == "codeCopyIcon" {
            s.width = .points(14)
            s.height = .points(14)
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
        if part == "quote" {
            s.paddingStart = 16
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
        }
        if part == "mention" && matchesPartState(partStates, "mention", all: [.hover], none: [.selected], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_tint_hover)
        }
        if part == "mention" && matchesPartState(partStates, "mention", all: [.pressed], none: [.selected], isInert: inert) {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.primary_tint_hover)
        }
        return s
    })

    public static let statTile = HazelStyleSheet(
        defaults: ["trend": "none", "deltaTone": "neutral"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.rowGap = 6
            s.paddingTop = 12
            s.paddingBottom = 12
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.surface)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 12
            s.baseRadiusTopEnd = 12
            s.baseRadiusBottomStart = 12
            s.baseRadiusBottomEnd = 12
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.04), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 2, spread: 0, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false)])
        }
        if part == "label" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "caption"
            s.leading = .points(20)
            s.weight = 500
        }
        if part == "definition" {
            s.paddingTop = 8
            s.paddingBottom = 8
            s.paddingStart = 12
            s.paddingEnd = 12
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.overlay)
            s.color = HazelColor.token(TesseraTheme.Colors.overlay_fg)
            s.borderColor = HazelColor.token(TesseraTheme.Colors.overlay_border)
            s.borderWidth = 1
            s.baseRadiusTopStart = 8
            s.baseRadiusTopEnd = 8
            s.baseRadiusBottomStart = 8
            s.baseRadiusBottomEnd = 8
            s.shadow = TesseraTheme.ShadowPair(light: [TesseraTheme.ShadowLayer(x: 0, y: 2, blur: 4, spread: -2, color: TesseraTheme.RGBA(0, 0, 0, 0.05), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 6, blur: 16, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.1), inset: false)], dark: [TesseraTheme.ShadowLayer(x: 0, y: 1, blur: 0, spread: 0, color: TesseraTheme.RGBA(1, 1, 1, 0.04), inset: true), TesseraTheme.ShadowLayer(x: 0, y: 2, blur: 4, spread: -2, color: TesseraTheme.RGBA(0, 0, 0, 0.3), inset: false), TesseraTheme.ShadowLayer(x: 0, y: 6, blur: 16, spread: -4, color: TesseraTheme.RGBA(0, 0, 0, 0.45), inset: false)])
            s.text = "caption"
            s.leading = .points(20)
        }
        if part == "value" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
            s.text = "stat"
            s.weight = 600
            s.numeric = true
        }
        if part == "detail" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.text = "label"
            s.lineClamp = 1
            s.numeric = true
        }
        if part == "footer" {
            s.layout = .row
            s.align = .center
            s.columnGap = 6
            s.text = "caption"
            s.leading = .points(20)
        }
        if part == "delta" {
            s.layout = .inlineRow
            s.align = .center
            s.columnGap = 2
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.weight = 500
            s.whitespace = "nowrap"
            s.numeric = true
        }
        if part == "comparison" {
            s.minWidth = .points(0)
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
            s.lineClamp = 1
        }
        if part == "skeleton" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.baseRadiusTopStart = 6
            s.baseRadiusTopEnd = 6
            s.baseRadiusBottomStart = 6
            s.baseRadiusBottomEnd = 6
        }
        if part == "skeletonLine" {
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.secondary)
            s.baseRadiusTopStart = 4
            s.baseRadiusTopEnd = 4
            s.baseRadiusBottomStart = 4
            s.baseRadiusBottomEnd = 4
        }
        if part == nil && sizeClass == .regular {
            s.paddingTop = 16
            s.paddingBottom = 16
            s.paddingStart = 16
            s.paddingEnd = 16
        }
        if part == "delta" && opts["deltaTone"] == "success" {
            s.color = HazelColor.token(TesseraTheme.Colors.success_subtle_fg)
        }
        if part == "delta" && opts["deltaTone"] == "danger" {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        return s
    })

    public static let text = HazelStyleSheet(
        defaults: ["role": "body", "tone": "default"],
        resolve: { part, opts, flags, _, _, _, sizeClass in
        var s = HazelStyle()
        if part == nil {
            s.weight = 400
        }
        if part == nil && opts["role"] == "body" {
            s.text = "body"
        }
        if part == nil && opts["role"] == "label" {
            s.text = "label"
        }
        if part == nil && opts["role"] == "caption" {
            s.text = "caption"
        }
        if part == nil && opts["role"] == "title" {
            s.text = "title"
        }
        if part == nil && opts["role"] == "display" {
            s.text = "display"
        }
        if part == nil && opts["role"] == "code" {
            s.text = "code"
        }
        if part == nil && opts["role"] == "overline" {
            s.text = "overline"
            s.weight = 500
            s.uppercase = true
        }
        if part == nil && opts["role"] == "kbd" {
            s.layout = .inlineRow
            s.align = .center
            s.justify = .center
            s.minHeight = .points(22)
            s.paddingStart = 6
            s.paddingEnd = 6
            s.material = nil; s.background = HazelColor.token(TesseraTheme.Colors.bg)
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
        if part == nil && opts["tone"] == "default" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg)
        }
        if part == nil && opts["tone"] == "muted" {
            s.color = HazelColor.token(TesseraTheme.Colors.muted_fg)
        }
        if part == nil && opts["tone"] == "subtle" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg_2)
        }
        if part == nil && opts["tone"] == "accent" {
            s.color = HazelColor.token(TesseraTheme.Colors.accent_fg)
        }
        if part == nil && opts["tone"] == "success" {
            s.color = HazelColor.token(TesseraTheme.Colors.success_subtle_fg)
        }
        if part == nil && opts["tone"] == "warning" {
            s.color = HazelColor.token(TesseraTheme.Colors.warning_subtle_fg)
        }
        if part == nil && opts["tone"] == "danger" {
            s.color = HazelColor.token(TesseraTheme.Colors.danger_subtle_fg)
        }
        if part == nil && opts["tone"] == "info" {
            s.color = HazelColor.token(TesseraTheme.Colors.info_subtle_fg)
        }
        if part == nil && flags.contains("strong") {
            s.weight = 500
        }
        if part == nil && flags.contains("numeric") {
            s.numeric = true
        }
        if part == nil && flags.contains("truncate") {
            s.minWidth = .points(0)
            s.lineClamp = 1
        }
        if part == nil && flags.contains("clamp") {
            s.lineClamp = 3
        }
        if part == nil && flags.contains("regularOnly") {
            s.hidden = true
        }
        if part == nil && flags.contains("regularOnly") && sizeClass == .regular {
            s.hidden = false
        }
        if part == nil && opts["role"] == "kbd" && opts["tone"] == "default" {
            s.color = HazelColor.token(TesseraTheme.Colors.fg_3)
        }
        return s
    })
}
