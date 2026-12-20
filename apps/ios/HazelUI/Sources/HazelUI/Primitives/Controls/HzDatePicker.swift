import SwiftUI

// Owned by lane S2. `ts:datePicker`: the recipe's field (the value or placeholder, a clear button when
// `clearable`, the calendar or clock trigger) that opens the system `DatePicker` in a popover: the
// graphical calendar for `date` and `dateTime`, the wheels for `time`, within `min` and `max`. Each
// change raises `change {value}` with ISO text (`2026-11-30`, `09:30`, `2026-11-30T09:30`), clearing
// raises `change {value: null}`; what shows follows the Model's `value`. `focus` opens the picker.
struct HzDatePicker: View {
    let tree: Tree
    let node: Node
    @State private var open = false
    /// The picker's date while no `value` is set (today, within the range). A pick sends at once;
    /// Done commits the untouched default (picking the already highlighted day is no change).
    @State private var draft = Date()
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    /// The device's locale in the app; a snapshot pins one, so a reference does not depend on the machine.
    @Environment(\.locale) private var locale
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontalSizeClass)
        let granularity = ["time", "dateTime"].contains(node.string("granularity") ?? "") ? node.string("granularity")! : "date"
        let value = node.string("value").flatMap { Self.parse($0, granularity) }
        let disabled = node.flag("disabled")
        let error = node.string("error")
        var flags: Set<String> = []
        if error != nil { flags.insert("invalid") }
        if open { flags.insert("open") }
        let s = HazelControlStyles.datePicker.styles(
            ["label", "field", "segments", "clear", "clearIcon", "trigger", "triggerIcon", "description", "error"],
            options: ["granularity": granularity], flags: flags, states: disabled ? [.disabled] : [], sizeClass: sizeClass)
        let root = s[""]!, field = s["field"]!, segments = s["segments"]!
        let label = node.string("label")
        let shown = value.map { Self.display($0, granularity, locale) }
        let clearable = node.flag("clearable") && !disabled && value != nil
        let border = field.borderWidth ?? 0

        return VStack(alignment: .leading, spacing: root.rowGap ?? 0) {
            if let label { Text(label).hzText(s["label"]!, sizeClass).opacity(s["label"]!.opacity ?? 1) }
            HStack(spacing: 0) {
                Text(shown ?? node.string("placeholder") ?? Self.placeholder(granularity, locale))
                    .font(field.font(sizeClass))
                    .monospacedDigit()
                    .tracking(segments.tracking == .wider ? TesseraTheme.textMetrics(field.text ?? "body", sizeClass).size * 0.05 : 0)
                    .foregroundStyle((shown == nil ? .token(TesseraTheme.Colors.muted_fg) : field.color ?? .token(TesseraTheme.Colors.fg)).color)
                    .lineLimit(1)
                    .frame(minHeight: field.lineHeight(sizeClass))
                    .padding(.horizontal, (segments.paddingX ?? 0) - border)
                    .padding(.vertical, (segments.paddingY ?? 0) - border)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if clearable {
                    let clear = s["clear"]!, icon = s["clearIcon"]!
                    Button { tree.fire(node.id, "change", ["value": .null]) } label: {
                        ControlIcon(name: "close", size: icon.size ?? 14, color: clear.color?.color ?? .secondary)
                            .padding(.horizontal, clear.paddingX ?? 0)
                            .frame(maxHeight: .infinity)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear")
                }
                let trigger = s["trigger"]!, icon = s["triggerIcon"]!
                Image(systemName: granularity == "time" ? "clock" : "calendar")
                    .resizable()
                    .scaledToFit()
                    .frame(width: icon.size ?? 18, height: icon.size ?? 18)
                    .foregroundStyle((open ? .token(TesseraTheme.Colors.fg) : trigger.color ?? .token(TesseraTheme.Colors.muted_fg)).color)
                    .padding(.horizontal, (trigger.paddingX ?? 0) - border)
                    .accessibilityHidden(true)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(minHeight: 44)
            .background(field.shape.fill(field.background?.color ?? .clear))
            .overlay {
                if let color = field.borderColor { field.shape.strokeBorder(color.color, lineWidth: border) }
            }
            .hzFocusRing(open, field.shape)
            .contentShape(field.shape)
            .onTapGesture { if !disabled { show(value, granularity) } }
            .accessibilityElement(children: .contain)
            .accessibilityRepresentation {
                Button(label ?? "") { show(value, granularity) }
                    .accessibilityValue(shown ?? node.string("placeholder") ?? "")
                    .accessibilityHint(error ?? "")
                    .disabled(disabled)
                    // The clear mark is drawn only for touch; VoiceOver reaches it as an action.
                    .accessibilityActions {
                        if clearable {
                            Button("Clear") { tree.fire(node.id, "change", ["value": .null]) }
                        }
                    }
            }
            .popover(isPresented: $open) {
                panel(value: value, granularity: granularity)
                    .presentationCompactAdaptation(.popover)
            }
            .animation(controlAnimation(field, reduceMotion: reduceMotion), value: open)
            if let description = node.string("description") {
                Text(description).hzText(s["description"]!, sizeClass).opacity(s["description"]!.opacity ?? 1)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let error {
                Text(error).hzText(s["error"]!, sizeClass).opacity(s["error"]!.opacity ?? 1)
                    .fixedSize(horizontal: false, vertical: true)
                    .hzEnter("datePicker", part: "error", sizeClass: sizeClass)
            }
        }
        .frame(maxWidth: root.fill == true ? .infinity : nil, alignment: .leading)
        .hazelCommands(tree, node) { name, _ in
            guard name == .focus else { throw CommandError("ts:datePicker does not handle \(name.rawValue)") }
            if !disabled { show(value, granularity) }
            return nil
        }
    }

    private func show(_ value: Date?, _ granularity: String) {
        if value == nil { draft = clamp(Date(), granularity) }
        open = true
    }

    /// The system picker over the field, sending each change (a pick on an empty field too, so closing
    /// the popover by tapping outside keeps it); with no value yet, Done commits the draft.
    private func panel(value: Date?, granularity: String) -> some View {
        let binding = Binding(get: { value ?? draft }, set: { next in
            if value == nil { draft = next }
            send(next, granularity)
        })
        let components: DatePickerComponents = granularity == "time" ? .hourAndMinute
            : granularity == "dateTime" ? [.date, .hourAndMinute] : .date
        let label = node.string("label") ?? ""
        return VStack(alignment: .trailing, spacing: 8) {
            Group {
                let range = bounds(granularity)
                if let lower = range.lower, let upper = range.upper, lower <= upper {
                    DatePicker(label, selection: binding, in: lower...upper, displayedComponents: components)
                } else if let lower = range.lower {
                    DatePicker(label, selection: binding, in: lower..., displayedComponents: components)
                } else if let upper = range.upper {
                    DatePicker(label, selection: binding, in: ...upper, displayedComponents: components)
                } else {
                    DatePicker(label, selection: binding, displayedComponents: components)
                }
            }
            .labelsHidden()
            .pickerLook(wheels: granularity == "time")
            .tint(TesseraTheme.resolvedColor(TesseraTheme.Colors.primary).color)
            if value == nil {
                Button("Done") {
                    send(draft, granularity)
                    open = false
                }
                .font(HazelControlStyles.datePicker.style(part: "label", sizeClass: .compact).font(.compact))
                .tint(TesseraTheme.resolvedColor(TesseraTheme.Colors.primary).color)
                .frame(minHeight: 44)
            }
        }
        .padding()
        .frame(minWidth: 320)
    }

    private func send(_ date: Date, _ granularity: String) {
        let text = Self.iso(date, granularity)
        if text != node.string("value") { tree.fire(node.id, "change", ["value": .string(text)]) }
    }

    private func bounds(_ granularity: String) -> (lower: Date?, upper: Date?) {
        let lower = node.string("min").flatMap { Self.parse($0, granularity, edge: .start) }
        let upper = node.string("max").flatMap { Self.parse($0, granularity, edge: .end) }
        return (lower, upper)
    }

    private func clamp(_ date: Date, _ granularity: String) -> Date {
        let range = bounds(granularity)
        var out = date
        if let lower = range.lower, out < lower { out = lower }
        if let upper = range.upper, out > upper { out = upper }
        return out
    }

    // MARK: ISO text

    private enum Edge { case start, end }

    private static func formatter(_ format: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = .current
        f.dateFormat = format
        return f
    }

    /// A date from ISO text: a day (`2026-11-30`), a time (`09:30`) or both (`T` or a space between).
    /// A bare day for a `dateTime` bound is its start, or its end for `max`.
    private static func parse(_ text: String, _ granularity: String, edge: Edge = .start) -> Date? {
        let trimmed = text.replacingOccurrences(of: " ", with: "T")
        if granularity == "time" {
            let time = trimmed.split(separator: "T").last.map(String.init) ?? trimmed
            // On today, as the picker's draft is: a time on the formatter's own day (2000-01-01)
            // would sit outside every bound measured against today.
            guard let parsed = formatter("HH:mm").date(from: String(time.prefix(5))) else { return nil }
            let parts = Calendar.current.dateComponents([.hour, .minute], from: parsed)
            return Calendar.current.date(bySettingHour: parts.hour ?? 0, minute: parts.minute ?? 0, second: 0, of: Date())
        }
        if trimmed.count >= 16, let both = formatter("yyyy-MM-dd'T'HH:mm").date(from: String(trimmed.prefix(16))) {
            return granularity == "date" ? Calendar.current.startOfDay(for: both) : both
        }
        guard let day = formatter("yyyy-MM-dd").date(from: String(trimmed.prefix(10))) else { return nil }
        guard edge == .end, granularity == "dateTime" else { return day }
        return Calendar.current.date(byAdding: DateComponents(day: 1, minute: -1), to: day) ?? day
    }

    private static func iso(_ date: Date, _ granularity: String) -> String {
        formatter(granularity == "time" ? "HH:mm" : granularity == "dateTime" ? "yyyy-MM-dd'T'HH:mm" : "yyyy-MM-dd")
            .string(from: date)
    }

    /// The value as the field shows it, in `locale` (the user's).
    private static func display(_ date: Date, _ granularity: String, _ locale: Locale) -> String {
        switch granularity {
        case "time": date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale))
        case "dateTime": date.formatted(Date.FormatStyle(date: .numeric, time: .shortened, locale: locale))
        default: date.formatted(Date.FormatStyle(date: .numeric, time: .omitted, locale: locale))
        }
    }

    /// The empty field's text when the page gives no `placeholder`: the format the value will show in
    /// (the device's locale, as `display`), drawn as the web's segments (`dd/mm/yyyy`, `––:–– ––`).
    private static func placeholder(_ granularity: String, _ locale: Locale) -> String {
        let day = (DateFormatter.dateFormat(fromTemplate: "yyyyMMdd", options: 0, locale: locale) ?? "MM/dd/yyyy")
            .replacingOccurrences(of: "y+", with: "yyyy", options: .regularExpression)
            .replacingOccurrences(of: "M+", with: "mm", options: .regularExpression)
            .replacingOccurrences(of: "d+", with: "dd", options: .regularExpression)
        let twelveHour = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: locale)?.contains("a") ?? false
        let time = twelveHour ? "––:–– ––" : "––:––"
        switch granularity {
        case "time": return time
        case "dateTime": return "\(day), \(time)"
        default: return day
        }
    }
}

private extension View {
    /// The wheels (a time) or the graphical calendar (a date, a date and time).
    @ViewBuilder func pickerLook(wheels: Bool) -> some View {
        if wheels { datePickerStyle(WheelDatePickerStyle()) } else { datePickerStyle(GraphicalDatePickerStyle()) }
    }
}
