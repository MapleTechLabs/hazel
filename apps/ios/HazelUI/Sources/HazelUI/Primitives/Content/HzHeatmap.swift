import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). `ts:heatmap`: the year calendar
// (`web/primitives/content/heatmap.ts`): a square per day shaded by level (mixes of `chart-series-1`),
// month and weekday labels, the selected day's tooltip and the legend. A tap selects a day (`select`);
// VoiceOver steps the days as an adjustable element. On a phone the year scrolls, opened on its latest
// weeks (the web's `min-w-160` below `sm`); `scrollTo` reaches a day (`{key: date}`) or an edge.
struct HzHeatmap: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    /// The day a tap or VoiceOver moved to, until the view's `selected` catches up.
    @State private var cursor: Int?

    var body: some View {
        let sizeClass = TesseraTheme.SizeClass(horizontal)
        let recipe = HazelControlStyles.heatmap
        let part = { (name: String) in recipe.style(part: name, sizeClass: sizeClass) }
        let plan = HeatmapPlan(node[prop: "days"])
        let selected = node.string("selected").flatMap { date in plan.cells.firstIndex { $0.date == date } }
        let active = cursor.flatMap { $0 < plan.cells.count ? $0 : nil } ?? selected
        let label = node.string("label") ?? ""
        let tree = tree, node = node
        VStack(alignment: .trailing, spacing: 16) {
            if plan.weeks > 0 {
                ScrollViewReader { proxy in
                    calendar(plan, active: active, part: part, sizeClass: sizeClass)
                        .hazelCommands(tree, node) { name, args in
                            guard name == .scrollTo else { throw CommandError("heatmap does not handle \(name.rawValue)") }
                            let animation = Animation.easeOut(duration: TesseraTheme.durationSeconds("normal"))
                            if let key = args.object?["key"]?.string {
                                guard let cell = plan.cells.first(where: { $0.date == key }) else { return .null }
                                withAnimation(animation) { proxy.scrollTo(HeatmapPlan.weekId(cell.week), anchor: .center) }
                                return .null
                            }
                            guard let to = args.object?["to"]?.string else { throw CommandError("scrollTo: needs {to: start|end} or {key}") }
                            withAnimation(animation) {
                                proxy.scrollTo(HeatmapPlan.weekId(to == "end" ? plan.weeks - 1 : 0), anchor: to == "end" ? .trailing : .leading)
                            }
                            return .null
                        }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label)
                .accessibilityValue(active.map { plan.spoken($0) } ?? "No day selected")
                .accessibilityHint("Swipe up or down to read each day.")
                .accessibilityAdjustableAction { direction in
                    let from = active ?? plan.cells.count - 1
                    let to = direction == .increment ? from + 1 : from - 1
                    guard plan.cells.indices.contains(to) else { return }
                    choose(plan, to)
                }
            } else {
                // Keep the grid-to-legend spacing when no day is available.
                Color.clear.frame(height: 0).accessibilityHidden(true)
            }
            legend(part, sizeClass)
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .modifier(EmptyHeatmapLabel(isEmpty: plan.weeks == 0, label: label))
        // The view's own selection wins once it arrives.
        .onChange(of: node.string("selected")) { cursor = nil }
    }

    /// The calendar at its size. A year fills a wide screen; a phone draws it at the web's 640pt (its
    /// `min-w-160`) in a scroll view opened on the latest weeks. Fewer weeks keep a year's cell size
    /// rather than growing to fill the width.
    @ViewBuilder private func calendar(
        _ plan: HeatmapPlan, active: Int?, part: @escaping (String) -> HazelStyle, sizeClass: TesseraTheme.SizeClass
    ) -> some View {
        let span = max(plan.width, HeatmapPlan.yearWidth)
        if sizeClass == .regular {
            Color.clear
                .aspectRatio(span / HeatmapPlan.height, contentMode: .fit)
                .frame(maxWidth: .infinity)
                .overlay(alignment: .topLeading) {
                    GeometryReader { geometry in
                        grid(plan, active: active, part: part, sizeClass: sizeClass, scale: geometry.size.width / span)
                    }
                }
        } else {
            let scale = 640 / HeatmapPlan.yearWidth
            ScrollView(.horizontal, showsIndicators: false) {
                grid(plan, active: active, part: part, sizeClass: sizeClass, scale: scale)
            }
            .frame(height: HeatmapPlan.height * scale)
            .defaultScrollAnchor(.trailing)
        }
    }

    /// The days, labels and tooltip, `scale` points to the calendar's unit.
    private func grid(
        _ plan: HeatmapPlan, active: Int?, part: @escaping (String) -> HazelStyle, sizeClass: TesseraTheme.SizeClass, scale: CGFloat
    ) -> some View {
        let width = plan.width * scale
        let months = part("months"), weekdays = part("weekdays")
        let empty = TesseraTheme.resolvedColor(TesseraTheme.Colors.secondary).color
        let ink = TesseraTheme.resolvedColor(TesseraTheme.Colors.chart_series_1).color
        let ring = TesseraTheme.resolvedColor(TesseraTheme.Colors.fg).color.opacity(0.7)
        let labelFont = months.font(sizeClass)
        let mutedFg = months.color?.color ?? .secondary
        return ZStack(alignment: .topLeading) {
            Canvas { context, _ in
                let side = HeatmapPlan.cell * scale
                for (index, cell) in plan.cells.enumerated() {
                    let rect = CGRect(x: plan.x(cell.week) * scale, y: HeatmapPlan.y(cell.weekday) * scale, width: side, height: side)
                    let path = Path(roundedRect: rect, cornerRadius: side * 0.2)
                    context.fill(path, with: .color(cell.level == 0 ? empty : ink.opacity(HeatmapPlan.alpha[cell.level])))
                    if index == active { context.stroke(path, with: .color(ring), lineWidth: 1) }
                }
                for month in plan.months {
                    let text = context.resolve(Text(month.label).font(labelFont).foregroundStyle(mutedFg))
                    context.draw(text, at: CGPoint(x: plan.x(month.week) * scale, y: 0), anchor: .topLeading)
                }
                for (weekday, name) in HeatmapPlan.weekdays {
                    let text = context.resolve(Text(name).font(weekdays.font(sizeClass)).foregroundStyle(mutedFg))
                    let y = (HeatmapPlan.y(weekday) + HeatmapPlan.cell / 2) * scale
                    context.draw(text, at: CGPoint(x: 0, y: y), anchor: .leading)
                }
            }
            // One anchor per week, for `scrollTo`.
            ForEach(0..<plan.weeks, id: \.self) { week in
                Color.clear.frame(width: HeatmapPlan.cell * scale, height: 1)
                    .offset(x: plan.x(week) * scale)
                    .id(HeatmapPlan.weekId(week))
            }
        }
        .frame(width: width, height: HeatmapPlan.height * scale, alignment: .topLeading)
        // An overlay, so the tooltip never moves the calendar however far it reaches.
        .overlay(alignment: .topLeading) {
            if let active, active < plan.cells.count {
                tooltip(plan, plan.cells[active], part: part, sizeClass: sizeClass, scale: scale, width: width)
            }
        }
        .contentShape(Rectangle())
        .gesture(SpatialTapGesture().onEnded { tap in
            if let index = plan.index(at: CGPoint(x: tap.location.x / scale, y: tap.location.y / scale)) { choose(plan, index) }
        })
    }

    /// The day's tooltip, kept inside the calendar: under the top rows, over the bottom ones, anchored
    /// by its near edge at the ends (`heatmap.ts` `drawActive`).
    private func tooltip(
        _ plan: HeatmapPlan, _ cell: HeatmapPlan.Cell, part: (String) -> HazelStyle,
        sizeClass: TesseraTheme.SizeClass, scale: CGFloat, width: CGFloat
    ) -> some View {
        let box = part("tooltip")
        let shape = RoundedRectangle(cornerRadius: box.radius ?? 8, style: .continuous)
        let x = (plan.x(cell.week) + HeatmapPlan.cell / 2) * scale
        let fraction = x / max(1, width)
        let below = cell.weekday < 3
        let top = below
            ? (HeatmapPlan.y(cell.weekday + 1)) * scale + 4
            : HeatmapPlan.y(cell.weekday) * scale - 6
        // Pinned at (x, top) by a zero-size anchor: the near edge (12pt in) at the ends, else the centre.
        let horizontal: HorizontalAlignment = fraction < 0.25 ? .leading : fraction > 0.75 ? .trailing : .center
        let nudge: CGFloat = fraction < 0.25 ? -12 : fraction > 0.75 ? 12 : 0
        var value = part("tooltipValue"), date = part("tooltipDate")
        value.text = box.text
        date.text = box.text
        let card = HStack(spacing: 0) {
            Text(cell.label).hzText(value, sizeClass)
            Text(" · \(HeatmapPlan.dayLong(cell.date))").hzText(date, sizeClass)
        }
        .lineLimit(1)
        .fixedSize()
        .padding(.horizontal, box.paddingX ?? 10)
        .padding(.vertical, box.paddingY ?? 6)
        .background(shape.fill(box.background?.color ?? .clear))
        .overlay(shape.strokeBorder(box.borderColor?.color ?? .clear, lineWidth: box.borderWidth ?? 1))
        .hzShadow(box)
        return Color.clear.frame(width: 0, height: 0)
            .overlay(alignment: Alignment(horizontal: horizontal, vertical: below ? .top : .bottom)) { card }
            .offset(x: x + nudge, y: top)
            .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func legend(_ part: (String) -> HazelStyle, _ sizeClass: TesseraTheme.SizeClass) -> some View {
        let style = part("legend"), swatch = part("swatch")
        let ink = TesseraTheme.resolvedColor(TesseraTheme.Colors.chart_series_1).color
        return HStack(spacing: style.gap ?? 4) {
            Text("Less").hzText(style, sizeClass).padding(.trailing, 6)
            ForEach(0..<5, id: \.self) { level in
                RoundedRectangle(cornerRadius: swatch.radius ?? 2)
                    .fill(level == 0 ? TesseraTheme.resolvedColor(TesseraTheme.Colors.secondary).color : ink.opacity(HeatmapPlan.alpha[level]))
                    .frame(width: swatch.size ?? 10, height: swatch.size ?? 10)
            }
            Text("More").hzText(style, sizeClass).padding(.leading, 6)
        }
        .accessibilityHidden(true)
    }

    private func choose(_ plan: HeatmapPlan, _ index: Int) {
        cursor = index
        UISelectionFeedbackGenerator().selectionChanged()
        tree.fire(node.id, "select", ["date": .string(plan.cells[index].date)])
    }
}

/// The calendar's layout (`heatmap/layout.ts`): a column per week, Monday on top, a month's name
/// over the first full week it starts in. Units are the web's viewBox: 10 cells, 3 gaps.
struct HeatmapPlan {
    struct Cell {
        let date: String
        let level: Int
        let label: String
        let week: Int
        /// 0 is Monday.
        let weekday: Int
    }

    static let cell: CGFloat = 10, gap: CGFloat = 3, left: CGFloat = 32, top: CGFloat = 20
    static var step: CGFloat { cell + gap }
    static var height: CGFloat { top + 7 * step - gap }
    /// A full year's width (53 weeks), the scale every calendar draws at.
    static var yearWidth: CGFloat { left + 53 * step - gap }
    static let weekdays: [(Int, String)] = [(0, "Mon"), (2, "Wed"), (4, "Fri")]
    /// Each level's share of the series colour (`heatmap.ts` `level`).
    static let alpha: [Double] = [0, 0.35, 0.6, 0.8, 1]

    let cells: [Cell]
    let weeks: Int
    let months: [(week: Int, label: String)]

    var width: CGFloat { Self.left + CGFloat(weeks) * Self.step - Self.gap }
    func x(_ week: Int) -> CGFloat { Self.left + CGFloat(week) * Self.step }
    static func y(_ weekday: Int) -> CGFloat { top + CGFloat(weekday) * step }
    static func weekId(_ week: Int) -> String { "ts-heatmap-week-\(week)" }

    private static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()

    private static func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = format
        return formatter
    }

    private static let parser = formatter("yyyy-MM-dd")
    private static let monthShort = formatter("MMM")
    private static let dayLongFormat = formatter("EEE, MMM d")

    /// `Fri, Nov 20`, the tooltip's day.
    static func dayLong(_ date: String) -> String {
        parser.date(from: date).map { dayLongFormat.string(from: $0) } ?? date
    }

    init(_ value: JSONValue?) {
        let raw: [(date: Date, day: String, level: Int, label: String)] = (value?.array ?? []).compactMap { item in
            guard let object = item.object, let day = object["date"]?.string, let date = Self.parser.date(from: day) else { return nil }
            let level = min(4, max(0, Int(object["level"]?.number ?? 0)))
            return (date, day, level, object["label"]?.string ?? "")
        }
        let sorted = raw.sorted { $0.date < $1.date }
        guard let first = sorted.first else {
            cells = []; weeks = 0; months = []
            return
        }
        // Monday 0 to Sunday 6.
        let offset = (Self.calendar.component(.weekday, from: first.date) + 5) % 7
        let cells = sorted.map { day -> Cell in
            let position = Int((day.date.timeIntervalSince(first.date) / 86_400).rounded()) + offset
            return Cell(date: day.day, level: day.level, label: day.label, week: position / 7, weekday: position % 7)
        }
        let lastWeek = cells.last?.week ?? 0
        var months: [(week: Int, label: String)] = []
        for (index, cell) in cells.enumerated() where cell.date.hasSuffix("-01") || index == 0 {
            let week = min(cell.weekday == 0 || index == 0 ? cell.week : cell.week + 1, lastWeek)
            if let previous = months.last, week - previous.week < 3 {
                // The first, partial month gives way to the first full one.
                if previous.week == 0 { months.removeLast() } else { continue }
            }
            let date = Self.parser.date(from: cell.date) ?? first.date
            months.append((week, Self.monthShort.string(from: date)))
        }
        self.cells = cells
        weeks = lastWeek + 1
        self.months = months
    }

    /// The day under a point in calendar units, if it is on a square's row and column.
    func index(at point: CGPoint) -> Int? {
        let week = Int(floor((point.x - Self.left) / Self.step))
        let weekday = Int(floor((point.y - Self.top) / Self.step))
        guard point.x >= Self.left, point.y >= Self.top, (0..<7).contains(weekday) else { return nil }
        return cells.firstIndex { $0.week == week && $0.weekday == weekday }
    }

    /// What VoiceOver reads for a day: its label and date.
    func spoken(_ index: Int) -> String {
        "\(cells[index].label), \(Self.dayLong(cells[index].date))"
    }
}

/// No days: the heatmap stays one element with its name for VoiceOver (the calendar, which carries
/// it otherwise, is not drawn), rather than an unnamed legend.
private struct EmptyHeatmapLabel: ViewModifier {
    let isEmpty: Bool
    let label: String

    func body(content: Content) -> some View {
        if isEmpty {
            content.accessibilityElement(children: .ignore).accessibilityLabel(label).accessibilityValue("No days")
        } else {
            content
        }
    }
}
