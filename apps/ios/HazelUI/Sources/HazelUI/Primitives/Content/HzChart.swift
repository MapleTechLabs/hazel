import Charts
import SwiftUI

// Owned by lane S1 (`docs/hazel-ui.md`, "Phase 2: lanes"). `hz:chart` in Swift Charts: the axis kinds
// (`line`, `area`, grouped `bar`, `stackedBar` with its net line) with the web's nice y ticks, x labels,
// legend and a tap-to-inspect tooltip (`hover`, `press`); and the small kinds without axes (`sparkline`,
// `barSparkline` with its highlighted tail and dashed baseline, the 100% `distribution` bar). Plot
// heights, tone colours and positions are the web renderer's (`web/primitives/content/chart/*`).
struct HzChart: View {
    let tree: Tree
    let node: Node
    @Environment(\.horizontalSizeClass) private var horizontal
    @Environment(\.hzInRow) private var inRow

    var body: some View {
        let sizeClass = HazelTheme.SizeClass(horizontal)
        let input = ChartInput(node)
        let recipe = HazelTheme.Recipes.chart
        let options = ["kind": input.kind, "size": input.size]
        let flags: Set<String> = node.flag("legend") ? ["legend"] : []
        let part = { (name: String) in recipe.style(part: name, options: options, flags: flags, sizeClass: sizeClass) }
        Group {
            if node.flag("loading") {
                ChartSkeleton(input: input, style: part("skeleton"))
            } else if ChartInput.smallKinds.contains(input.kind) {
                SmallChart(input: input)
            } else {
                AxisChart(
                    tree: tree, node: node, input: input, sizeClass: sizeClass, legend: node.flag("legend"),
                    axis: part("axis"), legendStyle: part("legend"), legendItem: part("legendItem"),
                    tooltip: ChartTooltipStyle(
                        box: part("tooltip"), heading: part("tooltipHeading"),
                        label: part("tooltipLabel"), value: part("tooltipValue")
                    )
                )
            }
        }
        .hzFillWidth(!inRow && input.kind != "sparkline")
        .accessibilityLabel(input.label)
    }
}

// MARK: data

/// The props a chart draws from, decoded once per body.
struct ChartInput {
    struct Series: Decodable {
        let key: String
        let label: String
        let tone: String
        let values: [Double?]
    }

    static let smallKinds: Set<String> = ["sparkline", "barSparkline", "distribution"]

    let kind: String
    let size: String
    let label: String
    let series: [Series]
    let labels: [String]
    let headings: [String]
    let format: String
    let currency: String
    let net: Bool
    let highlightFrom: Int?
    let baseline: Double?

    @MainActor init(_ node: Node) {
        kind = node.string("kind") ?? "line"
        size = node.string("size") ?? "regular"
        label = node.string("label") ?? ""
        series = (try? node[prop: "series"]?.decode([Series].self)) ?? []
        labels = node[prop: "labels"]?.array?.compactMap(\.string) ?? []
        headings = node[prop: "headings"]?.array?.compactMap(\.string) ?? []
        format = node.string("format") ?? "number"
        let code = node.string("currency") ?? ""
        currency = code.isEmpty ? "USD" : code
        net = node.flag("net")
        highlightFrom = node[prop: "highlightFrom"]?.number.map { Int($0) }
        baseline = node[prop: "baseline"]?.number
    }

    /// The plot's height (`styles.ts` `--hz-chart-height`): lines h-52, bars h-56, small h-32,
    /// medium h-44, large h-72; the small kinds their own boxes.
    var plotHeight: CGFloat {
        switch kind {
        case "sparkline": size == "large" ? 32 : 24
        case "barSparkline": size == "small" ? 32 : size == "large" ? 96 : 64
        case "distribution": size == "small" ? 6 : size == "large" ? 12 : 10
        default:
            switch size {
            case "small": 128
            case "medium": 176
            case "large": 288
            default: kind == "bar" || kind == "stackedBar" ? 224 : 208
            }
        }
    }
}

/// Each tone's colour token (`styles.ts` `tones`); the intents take the nearest hue.
enum ChartTone {
    static func color(_ tone: String) -> Color { token(tone).color }

    static func token(_ tone: String) -> HazelTheme.ThemedColor {
        let c = HazelTheme.Colors.self
        switch tone {
        case "series1", "accent": return c.chartSeries1
        case "series2": return c.chartSeries2
        case "series3": return c.chartSeries3
        case "new", "success": return c.chartNew
        case "expansion": return c.chartExpansion
        case "contraction", "warning": return c.chartContraction
        case "churn", "danger": return c.chartChurn
        case "net": return c.chartNet
        default: return c.chartNeutral
        }
    }
}

/// How a chart prints values (`chart/format.ts`): `value` for the tooltip, `axis` for compact ticks.
/// `currency` values are minor units, `percent` percent numbers, `duration` milliseconds.
struct ChartFormatter {
    let format: String
    let currency: String
    /// Gains carry `+` (a chart with losses below zero).
    let signed: Bool

    private static let minus = "\u{2212}"
    private static let locale = Locale(identifier: "en_US")
    private static let minute = 60_000.0, hour = 3_600_000.0

    func value(_ v: Double) -> String {
        switch format {
        case "currency": money(v, compact: false, signed: signed)
        case "percent": percent(v)
        case "duration": duration(v)
        default: sign(v, abs(v).formatted(.number.precision(.fractionLength(0...2)).locale(Self.locale)), signed)
        }
    }

    func axis(_ v: Double) -> String {
        switch format {
        case "currency": return money(v, compact: true, signed: false)
        case "percent": return percent(v)
        case "duration":
            if v == 0 { return "0" }
            if v < Self.hour { return "\(Int((v / Self.minute).rounded()))m" }
            return "\(Self.trim((v / Self.hour * 10).rounded() / 10))h"
        default:
            if abs(v) < 1 { return sign(v, abs(v).formatted(.number.precision(.fractionLength(0...2)).locale(Self.locale)), false) }
            return sign(v, abs(v).formatted(.number.notation(.compactName).precision(.fractionLength(0...1)).locale(Self.locale)), false)
        }
    }

    private func sign(_ v: Double, _ text: String, _ signed: Bool) -> String {
        v < 0 ? Self.minus + text : signed && v > 0 ? "+" + text : text
    }

    private func percent(_ v: Double) -> String { "\(Int(v.rounded()))%" }

    private func money(_ minor: Double, compact: Bool, signed: Bool) -> String {
        let digits = Self.fractionDigits(currency)
        let major = minor / pow(10, Double(digits))
        var style = FloatingPointFormatStyle<Double>.Currency(code: currency, locale: Self.locale)
        style = compact
            ? style.notation(.compactName).precision(.fractionLength(0...1))
            : style.precision(.fractionLength(0))
        let scale = compact ? 10.0 : 1.0
        return sign((major * scale).rounded() / scale, abs(major).formatted(style), signed)
    }

    private static func fractionDigits(_ code: String) -> Int {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.currencyCode = code
        return formatter.maximumFractionDigits
    }

    /// `45m`, `3h 20m`, `2d 4h` (`formatSlaDuration`).
    private func duration(_ ms: Double) -> String {
        let minutes = max(0, Int((ms / Self.minute).rounded()))
        if minutes < 60 { return "\(max(1, minutes))m" }
        let hours = minutes / 60
        if hours < 24 { return minutes % 60 == 0 ? "\(hours)h" : "\(hours)h \(minutes % 60)m" }
        let days = minutes / (24 * 60), rest = (minutes % (24 * 60)) / 60
        return rest == 0 ? "\(days)d" : "\(days)d \(rest)h"
    }

    /// `2` for 2.0, `2.5` as is (JavaScript's number printing).
    static func trim(_ v: Double) -> String {
        v == v.rounded() ? String(Int(v)) : String(v)
    }
}

/// The web's axis math (`chart/scale.ts`): nice ticks, which x labels show, stacking.
enum ChartScale {
    static func niceStep(_ span: Double, _ count: Int) -> Double {
        guard span > 0, count > 0 else { return 1 }
        let raw = span / Double(count)
        let magnitude = pow(10, floor(log10(raw)))
        let residual = raw / magnitude
        let nice: Double = residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 2.5 ? 2.5 : residual <= 5 ? 5 : 10
        return nice * magnitude
    }

    static func niceTicks(_ min: Double, _ max: Double, count: Int, integer: Bool) -> (min: Double, max: Double, ticks: [Double]) {
        let lo = Swift.min(min, 0), hi = Swift.max(max, 0)
        if lo == hi { return (0, 1, [0, 1]) }
        let nice = niceStep(hi - lo, count)
        let step = integer ? Swift.max(1, floor(nice)) : nice
        let niceMin = floor(lo / step) * step, niceMax = ceil(hi / step) * step
        let steps = Int(((niceMax - niceMin) / step).rounded())
        let decimals = Swift.max(0, -floor(log10(step)) + 2)
        let factor = pow(10, decimals)
        let ticks = (0...steps).map { ((niceMin + Double($0) * step) * factor).rounded() / factor }
        return (niceMin, niceMax, ticks)
    }

    /// About `max` evenly spaced indexes of `count`, always the last.
    static func tickIndexes(_ count: Int, max: Int) -> [Int] {
        guard count > 0 else { return [] }
        if count <= max { return Array(0..<count) }
        let every = Swift.max(2, Int((Double(count - 1) / Double(Swift.max(max - 1, 1))).rounded()))
        return Array(stride(from: count - 1, through: 0, by: -every).reversed())
    }
}

// MARK: axis kinds

struct ChartTooltipStyle {
    let box: HazelTheme.Style
    let heading: HazelTheme.Style
    let label: HazelTheme.Style
    let value: HazelTheme.Style
}

/// `line`, `area`, `bar` and `stackedBar` (`chart/axes.ts`): what goes where, then Swift Charts draws it.
private struct AxisPlan {
    struct Segment: Identifiable {
        let id: String
        let index: Int
        let tone: String
        let from: Double, to: Double
        let cap: Edge?
        let seriesLabel: String
        let value: Double
    }

    struct LinePoint: Identifiable {
        var id: String { "\(series)-\(index)" }
        let series: String
        let run: String
        let index: Int
        let value: Double
        let tone: String
        let label: String
    }

    let input: ChartInput
    let count: Int
    let isBars: Bool
    let grouped: Bool
    let formatter: ChartFormatter
    let domain: ClosedRange<Double>
    let yTicks: [Double]
    let xTicks: [Int]
    let segments: [Segment]
    let points: [LinePoint]
    let nets: [Double]?
    let barRatio: CGFloat
    let groupRatio: CGFloat

    init(_ input: ChartInput) {
        self.input = input
        let count = input.labels.count
        self.count = count
        let isBars = input.kind == "bar" || input.kind == "stackedBar"
        self.isBars = isBars
        grouped = input.kind == "bar" && input.series.count > 1
        let value = { (series: ChartInput.Series, index: Int) -> Double? in
            index < series.values.count ? series.values[index] : nil
        }
        let present = input.series.flatMap { $0.values.prefix(count).compactMap { $0 } }
        formatter = ChartFormatter(format: input.format, currency: input.currency, signed: present.contains { $0 < 0 })
        let integer = input.format == "number" && present.allSatisfy { $0 == $0.rounded() }
        let perLabel = (0..<count).map { index in input.series.map { value($0, index) ?? 0 } }
        let nets = isBars && input.net ? perLabel.map { $0.reduce(0, +) } : nil
        self.nets = nets
        var lo = 0.0, hi = 0.0
        if input.kind == "stackedBar" {
            for values in perLabel {
                hi = max(hi, values.filter { $0 > 0 }.reduce(0, +))
                lo = min(lo, values.filter { $0 < 0 }.reduce(0, +))
            }
            for net in nets ?? [] { hi = max(hi, net); lo = min(lo, net) }
        } else {
            let all = present + (nets ?? [])
            lo = min(0, all.min() ?? 0)
            hi = max(0, all.max() ?? 0)
        }
        // Durations tick in whole hours or minutes.
        let unit = input.format == "duration" ? (max(-lo, hi) >= 3_600_000 ? 3_600_000.0 : 60_000.0) : 1
        let nice = ChartScale.niceTicks(lo / unit, hi / unit, count: isBars ? 5 : 4, integer: integer)
        domain = (nice.min * unit)...(nice.max * unit)
        yTicks = nice.ticks.map { $0 * unit }
        xTicks = ChartScale.tickIndexes(count, max: isBars ? (count > 13 ? 6 : 12) : 5)
        let band = count <= 0 ? 0 : 1 / CGFloat(count)
        // `min(band * 0.55, 8%)` of the plot, as a ratio of the band.
        barRatio = band == 0 ? 0.55 : min(0.55, 0.08 / band)
        groupRatio = min(0.8, barRatio * CGFloat(max(1, input.series.count)))

        var segments: [Segment] = []
        if isBars {
            for index in 0..<count {
                if grouped {
                    for series in input.series {
                        guard let v = value(series, index), v != 0 else { continue }
                        segments.append(Segment(
                            id: "\(series.key)-\(index)", index: index, tone: series.tone, from: 0, to: v,
                            cap: v > 0 ? .top : .bottom, seriesLabel: series.label, value: v
                        ))
                    }
                    continue
                }
                var up = 0.0, down = 0.0
                var stacked: [Segment] = []
                for series in input.series {
                    let v = value(series, index) ?? 0
                    if v > 0 {
                        stacked.append(Segment(id: "\(series.key)-\(index)", index: index, tone: series.tone, from: up, to: up + v, cap: nil, seriesLabel: series.label, value: v))
                        up += v
                    } else if v < 0 {
                        stacked.append(Segment(id: "\(series.key)-\(index)", index: index, tone: series.tone, from: down, to: down + v, cap: nil, seriesLabel: series.label, value: v))
                        down += v
                    }
                }
                let lastUp = stacked.lastIndex { $0.to > 0 }, lastDown = stacked.lastIndex { $0.to < 0 }
                for (position, s) in stacked.enumerated() {
                    let cap: Edge? = position == lastUp ? .top : position == lastDown ? .bottom : nil
                    segments.append(Segment(id: s.id, index: s.index, tone: s.tone, from: s.from, to: s.to, cap: cap, seriesLabel: s.seriesLabel, value: s.value))
                }
            }
        }
        self.segments = segments

        var points: [LinePoint] = []
        if !isBars {
            for series in input.series {
                var run = 0
                for index in 0..<count {
                    guard let v = value(series, index) else { run += 1; continue }
                    points.append(LinePoint(series: series.key, run: "\(series.key)-\(run)", index: index, value: v, tone: series.tone, label: series.label))
                }
            }
        }
        self.points = points
    }

    /// The legend (`frame.ts`): squares for bars (a bar series with nothing in range left out), lines
    /// for lines, then "Net".
    var legend: [(label: String, tone: String, mark: String)] {
        let entries = input.series
            .filter { !isBars || $0.values.contains { $0 != nil && $0 != 0 } }
            .map { (label: $0.label, tone: $0.tone, mark: isBars ? "square" : "line") }
        return entries + (nets == nil ? [] : [(label: "Net", tone: "net", mark: "line")])
    }

    func value(_ series: ChartInput.Series, _ index: Int) -> Double? {
        index < series.values.count ? series.values[index] : nil
    }

    func heading(_ index: Int) -> String {
        index < input.headings.count ? input.headings[index] : (index < input.labels.count ? input.labels[index] : "")
    }

    func label(_ index: Int) -> String { index < input.labels.count ? input.labels[index] : "" }

    /// The index under `fraction` (0 to 1) of the plot's width: the band, or the nearest point.
    func index(at fraction: CGFloat) -> Int? {
        guard count > 0 else { return nil }
        let f = min(1, max(0, fraction))
        if isBars { return min(count - 1, Int(f * CGFloat(count))) }
        return count <= 1 ? 0 : Int((f * CGFloat(count - 1)).rounded())
    }
}

private struct AxisChart: View {
    let tree: Tree
    let node: Node
    let input: ChartInput
    let sizeClass: HazelTheme.SizeClass
    let legend: Bool
    let axis: HazelTheme.Style
    let legendStyle: HazelTheme.Style
    let legendItem: HazelTheme.Style
    let tooltip: ChartTooltipStyle
    /// The inspected index: a tap shows its tooltip (the web's hover), a second tap hides it.
    @State private var selected: Int?

    var body: some View {
        let plan = AxisPlan(input)
        let active = selected.flatMap { $0 < plan.count ? $0 : nil }
        VStack(alignment: .leading, spacing: legendStyle.marginBottom ?? 0) {
            if legend { legendView(plan) }
            chart(plan, active)
                .frame(height: input.plotHeight + 24)
                // Room for the top tick's label, which centres on the plot's top edge.
                .padding(.top, 8)
        }
    }

    // The legend: a wrapping row, centred, a swatch and a label per entry.
    private func legendView(_ plan: AxisPlan) -> some View {
        ChartFlow(spacing: legendStyle.gap ?? 16, rowSpacing: legendStyle.rowGap ?? 4) {
            ForEach(Array(plan.legend.enumerated()), id: \.offset) { _, entry in
                HStack(spacing: legendItem.gap ?? 6) {
                    ChartSwatch(tone: entry.tone, mark: entry.mark)
                    Text(entry.label).hzText(legendStyle, sizeClass)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity)
    }

    /// Bars sit in bands (a category per index); lines run edge to edge (a number per index).
    @ViewBuilder private func chart(_ plan: AxisPlan, _ active: Int?) -> some View {
        let shown = Self.shownTicks(plan.xTicks, active: active, thin: sizeClass == .compact)
        if plan.isBars {
            frame(plan, Chart {
                if let active {
                    RectangleMark(x: .value("Index", String(active)))
                        .foregroundStyle(HazelTheme.Colors.fg.color.opacity(0.05))
                        .accessibilityHidden(true)
                }
                bars(plan)
                if let nets = plan.nets { netLine(nets) }
                if let active { barHover(plan, active) }
            })
            .chartXScale(domain: (0..<plan.count).map(String.init), range: .plotDimension(padding: 0))
            .chartXAxis {
                AxisMarks(values: shown.map(String.init)) { value in
                    let index = Int(value.as(String.self) ?? "") ?? 0
                    // A label near the plot's edge aligns inward (`frame.ts` `data-edge`).
                    let at = (Double(index) + 0.5) / Double(max(1, plan.count)) * 100
                    AxisValueLabel(
                        anchor: at <= 4 ? .topLeading : at >= 96 ? .topTrailing : .top,
                        collisionResolution: .disabled
                    ) {
                        tickLabel(plan, index)
                    }
                }
            }
        } else {
            let last = plan.count - 1
            frame(plan, Chart {
                lines(plan)
                if let active { lineHover(plan, active) }
            })
            .chartXScale(domain: 0...max(1, last), range: .plotDimension(padding: 0))
            .chartXAxis {
                AxisMarks(values: shown) { value in
                    let index = value.as(Int.self) ?? 0
                    // The ends align inward, so their labels stay under the plot.
                    AxisValueLabel(
                        anchor: index == 0 ? .topLeading : index == last ? .topTrailing : .top,
                        collisionResolution: .disabled
                    ) {
                        tickLabel(plan, index)
                    }
                }
            }
        }
    }

    private func tickLabel(_ plan: AxisPlan, _ index: Int) -> some View {
        Text(plan.label(index))
            .hzText(axis, sizeClass)
            .foregroundStyle(index == selected ? HazelTheme.Colors.fg.color : (axis.color?.color ?? .secondary))
            .fontWeight(index == selected ? .medium : nil)
    }

    /// What both forms share: the y scale, ticks and gridlines, the tap that inspects an index.
    private func frame<Content: ChartContent>(_ plan: AxisPlan, _ chart: Chart<Content>) -> some View {
        chart
        .chartYScale(domain: plan.domain)
        .chartYAxis {
            AxisMarks(position: .leading, values: plan.yTicks) { value in
                let v = value.as(Double.self) ?? 0
                AxisGridLine(stroke: StrokeStyle(lineWidth: 1))
                    .foregroundStyle(v == 0 ? HazelTheme.Colors.fg2.color.opacity(0.5) : HazelTheme.Colors.chartGrid.color)
                AxisValueLabel(horizontalSpacing: 8) {
                    Text(plan.formatter.axis(v)).hzText(axis, sizeClass)
                }
            }
        }
        .chartLegend(.hidden)
        .chartOverlay { proxy in
            GeometryReader { geometry in
                Rectangle().fill(.clear).contentShape(Rectangle())
                    .gesture(SpatialTapGesture().onEnded { tap in
                        guard let frame = proxy.plotFrame.map({ geometry[$0] }), frame.width > 0 else { return }
                        press(plan, plan.index(at: (tap.location.x - frame.minX) / frame.width))
                    })
            }
        }
        .accessibilityElement(children: .contain)
    }

    /// A phone keeps the first, middle and last labels, and the inspected one (`frame.ts` `data-thin`).
    private static func shownTicks(_ ticks: [Int], active: Int?, thin: Bool) -> [Int] {
        guard thin, ticks.count > 3 else { return ticks }
        let middle = (ticks.count - 1) / 2
        return ticks.enumerated()
            .filter { $0.offset == 0 || $0.offset == middle || $0.offset == ticks.count - 1 || $0.element == active }
            .map(\.element)
    }

    @ChartContentBuilder private func bars(_ plan: AxisPlan) -> some ChartContent {
        let radius = HazelTheme.radius["sm"] ?? 4
        ForEach(plan.segments) { segment in
            let mark = BarMark(
                x: .value("Index", String(segment.index)),
                yStart: .value("From", segment.from),
                yEnd: .value("To", segment.to),
                width: plan.grouped ? .automatic : .ratio(plan.barRatio)
            )
            .foregroundStyle(ChartTone.color(segment.tone))
            .clipShape(UnevenRoundedRectangle(
                topLeadingRadius: segment.cap == .top ? radius : 0,
                bottomLeadingRadius: segment.cap == .bottom ? radius : 0,
                bottomTrailingRadius: segment.cap == .bottom ? radius : 0,
                topTrailingRadius: segment.cap == .top ? radius : 0
            ))
            .accessibilityLabel(plan.label(segment.index))
            .accessibilityValue("\(segment.seriesLabel): \(plan.formatter.value(segment.value))")
            if plan.grouped {
                mark.position(by: .value("Series", segment.id.components(separatedBy: "-").first ?? ""), axis: .horizontal, span: .ratio(plan.groupRatio))
            } else {
                mark
            }
        }
    }

    @ChartContentBuilder private func lines(_ plan: AxisPlan) -> some ChartContent {
        ForEach(plan.points) { point in
            if plan.input.kind == "area" {
                AreaMark(
                    x: .value("Index", point.index),
                    yStart: .value("Zero", 0),
                    yEnd: .value("Value", point.value),
                    series: .value("Run", point.run)
                )
                .foregroundStyle(ChartTone.color(point.tone).opacity(0.12))
                .accessibilityHidden(true)
            }
            LineMark(
                x: .value("Index", point.index),
                y: .value("Value", point.value),
                series: .value("Run", point.run)
            )
            .foregroundStyle(ChartTone.color(point.tone))
            .lineStyle(StrokeStyle(lineWidth: 1.75, lineCap: .round, lineJoin: .round))
            .accessibilityLabel(plan.label(point.index))
            .accessibilityValue("\(point.label): \(plan.formatter.value(point.value))")
        }
    }

    @ChartContentBuilder private func netLine(_ nets: [Double]) -> some ChartContent {
        let net = HazelTheme.Colors.chartNet.color
        ForEach(Array(nets.enumerated()), id: \.offset) { index, value in
            LineMark(x: .value("Index", String(index)), y: .value("Net", value), series: .value("Run", "net"))
                .foregroundStyle(net)
                .lineStyle(StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
                .accessibilityHidden(true)
            PointMark(x: .value("Index", String(index)), y: .value("Net", value))
                .symbol { Circle().fill(net).frame(width: 8, height: 8) }
                .accessibilityHidden(true)
        }
    }

    /// The inspected bar: the band behind it (drawn first) and the tooltip beside it.
    @ChartContentBuilder private func barHover(_ plan: AxisPlan, _ index: Int) -> some ChartContent {
        RuleMark(x: .value("Index", String(index)))
            .foregroundStyle(.clear)
            .accessibilityHidden(true)
            .annotation(position: .trailing, alignment: .top, spacing: 16, overflowResolution: Self.fit) {
                tooltipView(plan, index)
            }
    }

    /// The inspected point: a crosshair, a dot per series, and the tooltip.
    @ChartContentBuilder private func lineHover(_ plan: AxisPlan, _ index: Int) -> some ChartContent {
        RuleMark(x: .value("Index", index))
            .foregroundStyle(HazelTheme.Colors.fg2.color.opacity(0.6))
            .lineStyle(StrokeStyle(lineWidth: 1))
            .accessibilityHidden(true)
            .annotation(position: .trailing, alignment: .top, spacing: 8, overflowResolution: Self.fit) {
                tooltipView(plan, index)
            }
        ForEach(plan.points.filter { $0.index == index }) { point in
            PointMark(x: .value("Index", index), y: .value("Value", point.value))
                .symbol {
                    Circle().fill(ChartTone.color(point.tone))
                        .frame(width: 10, height: 10)
                        .background(Circle().fill(HazelTheme.Colors.bg.color).padding(-2))
                }
                .accessibilityHidden(true)
        }
    }

    private static let fit = AnnotationOverflowResolution(x: .fit(to: .chart), y: .fit(to: .chart))

    private func tooltipView(_ plan: AxisPlan, _ index: Int) -> some View {
        let rows = plan.input.series.compactMap { series -> (String, String, String)? in
            guard let v = plan.value(series, index), !(plan.isBars && v == 0) else { return nil }
            return (series.label, plan.formatter.value(v), series.tone)
        }
        let box = tooltip.box
        let shape = RoundedRectangle(cornerRadius: box.radius ?? 8, style: .continuous)
        return VStack(alignment: .leading, spacing: 0) {
            Text(plan.heading(index)).hzText(tooltip.heading, sizeClass)
                .padding(.bottom, tooltip.heading.marginBottom ?? 0)
            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 6) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    GridRow {
                        ChartSwatch(tone: row.2, mark: plan.isBars ? "square" : "dot")
                        Text(row.0).hzText(tooltip.label, sizeClass).lineLimit(1)
                        Text(row.1).hzText(tooltip.value, sizeClass).gridColumnAlignment(.trailing)
                    }
                }
                if let net = plan.nets?[index] {
                    Divider().overlay(HazelTheme.Colors.border.color).gridCellColumns(3)
                    GridRow {
                        ChartSwatch(tone: "net", mark: "line")
                        Text("Net").hzText(tooltip.value, sizeClass)
                        Text(plan.formatter.value(net)).hzText(tooltip.value, sizeClass)
                    }
                }
            }
        }
        .padding(.horizontal, box.paddingX ?? 12)
        .padding(.vertical, box.paddingY ?? 10)
        .frame(minWidth: 160, alignment: .leading)
        .background(shape.fill(box.background?.color ?? .clear))
        .overlay(shape.strokeBorder(box.borderColor?.color ?? .clear, lineWidth: box.borderWidth ?? 1))
        .hzShadow(box)
        .fixedSize()
        .accessibilityElement(children: .combine)
    }

    /// A tap inspects that index (the web's hover) and presses it; tapping it again puts the tooltip away.
    private func press(_ plan: AxisPlan, _ index: Int?) {
        guard let index else { return }
        let next: Int? = selected == index ? nil : index
        selected = next
        UISelectionFeedbackGenerator().selectionChanged()
        tree.fire(node.id, "hover", ["index": next.map { .number(Double($0)) } ?? .null])
        tree.fire(node.id, "press", ["index": .number(Double(index))])
    }
}

/// A legend or tooltip mark in a tone: a 10pt square, an 8pt dot, or a 12x2 line.
private struct ChartSwatch: View {
    let tone: String
    let mark: String

    var body: some View {
        let color = ChartTone.color(tone)
        Group {
            switch mark {
            case "square": RoundedRectangle(cornerRadius: HazelTheme.radius["xs"] ?? 2).fill(color).frame(width: 10, height: 10)
            case "dot": Circle().fill(color).frame(width: 8, height: 8)
            default: Capsule().fill(color).frame(width: 12, height: 2)
            }
        }
        .accessibilityHidden(true)
    }
}

/// Lays children in rows that wrap, each row centred (the legend's `flex-wrap justify-center`).
private struct ChartFlow: Layout {
    let spacing: CGFloat
    let rowSpacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = rows(proposal.width ?? .infinity, subviews)
        let width = rows.map(\.width).max() ?? 0
        let height = rows.map(\.height).reduce(0, +) + rowSpacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(bounds.width, subviews) {
            var x = bounds.minX + (bounds.width - row.width) / 2
            for index in row.items {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: .unspecified)
                x += size.width + spacing
            }
            y += row.height + rowSpacing
        }
    }

    private func rows(_ width: CGFloat, _ subviews: Subviews) -> [(items: [Int], width: CGFloat, height: CGFloat)] {
        var rows: [(items: [Int], width: CGFloat, height: CGFloat)] = []
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            if var last = rows.last, last.width + spacing + size.width <= width {
                last.items.append(index)
                last.width += spacing + size.width
                last.height = max(last.height, size.height)
                rows[rows.count - 1] = last
            } else {
                rows.append(([index], size.width, size.height))
            }
        }
        return rows
    }
}

// MARK: small kinds

/// The axis-free kinds (`chart/small.ts`).
private struct SmallChart: View {
    let input: ChartInput

    var body: some View {
        switch input.kind {
        case "barSparkline": barSparkline
        case "distribution": distribution
        default: sparkline
        }
    }

    /// The line (and with `large` its fill; with `regular` its end dot), inset by the dot's radius.
    private var sparkline: some View {
        let series = input.series.first
        let values = series?.values.compactMap { $0 } ?? []
        let tone = ChartTone.color(series?.tone ?? "neutral")
        let lo = values.min() ?? 0, hi = values.max() ?? 0
        // A flat series sits at the bottom, as a zero-width domain maps to the range's start.
        let domain = lo...(hi > lo ? hi : lo + 1)
        let large = input.size == "large"
        let points = Array(values.enumerated())
        return Chart {
            ForEach(points, id: \.offset) { index, value in
                if large {
                    AreaMark(x: .value("Index", index), yStart: .value("Floor", domain.lowerBound), yEnd: .value("Value", value))
                        .foregroundStyle(tone.opacity(0.12))
                }
                LineMark(x: .value("Index", index), y: .value("Value", value))
                    .foregroundStyle(tone)
                    .lineStyle(StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
            }
            if input.size == "regular", let last = points.last {
                PointMark(x: .value("Index", last.offset), y: .value("Value", last.element))
                    .symbol { Circle().fill(tone).frame(width: 5, height: 5) }
            }
        }
        .chartXScale(domain: 0...max(1, points.count - 1), range: .plotDimension(padding: 2.5))
        .chartYScale(domain: domain, range: .plotDimension(padding: 2.5))
        .chartXAxis(.hidden)
        .chartYAxis(.hidden)
        .chartLegend(.hidden)
        .frame(minWidth: 0, idealWidth: large ? 120 : 80, maxWidth: large ? 120 : 80)
        .frame(height: input.plotHeight)
        .accessibilityElement(children: .ignore)
    }

    /// The evidence bars: the tail from `highlightFrom` in the tone, the rest muted, and the dashed
    /// baseline at `baseline` (else, with `net`, the mean before the tail).
    private var barSparkline: some View {
        let series = input.series.first
        let values = series?.values.map { $0 ?? 0 } ?? []
        let tone = series?.tone ?? "neutral"
        let before = input.highlightFrom.map { Array(values.prefix(max(0, $0))) } ?? values
        let baseline = input.baseline ?? (input.net && !before.isEmpty ? before.reduce(0, +) / Double(before.count) : nil)
        let hi = max(values.max() ?? 0, baseline ?? 0, 0)
        let top = hi == 0 ? 1 : hi
        let height = input.plotHeight
        let radius = HazelTheme.radius["xs"] ?? 2
        let rest = ChartTone.color("neutral").opacity(0.6)
        // Plain bars a point apart (`gap-px`), as dense as the web's: Swift Charts' bands pad wider.
        return HStack(alignment: .bottom, spacing: 1) {
            ForEach(Array(values.enumerated()), id: \.offset) { index, value in
                let recent = input.highlightFrom.map { index >= $0 } ?? true
                UnevenRoundedRectangle(topLeadingRadius: radius, topTrailingRadius: radius)
                    .fill(recent ? ChartTone.color(tone) : rest)
                    // `min-height: 1px`.
                    .frame(maxWidth: .infinity)
                    .frame(height: max(1, height * max(0, value) / top))
            }
        }
        .frame(height: height, alignment: .bottom)
        .overlay(alignment: .bottom) {
            if let baseline {
                Line()
                    .stroke(HazelTheme.Colors.fg2.color, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                    .frame(height: 1)
                    .offset(y: -height * baseline / top)
            }
        }
        .accessibilityElement(children: .ignore)
    }

    /// A horizontal rule across its box (the dashed baseline).
    private struct Line: Shape {
        func path(in rect: CGRect) -> Path {
            Path { $0.move(to: CGPoint(x: rect.minX, y: rect.midY)); $0.addLine(to: CGPoint(x: rect.maxX, y: rect.midY)) }
        }
    }

    /// The 100% bar: each series' share of the total, zero shares left out, on the secondary track.
    private var distribution: some View {
        let totals = input.series.map { ($0.tone, $0.values.compactMap { $0 }.reduce(0) { $0 + max(0, $1) }) }
            .filter { $0.1 > 0 }
        let total = totals.reduce(0) { $0 + $1.1 }
        let gap: CGFloat = 2
        return GeometryReader { geometry in
            let room = geometry.size.width - gap * CGFloat(max(0, totals.count - 1))
            HStack(spacing: gap) {
                ForEach(Array(totals.enumerated()), id: \.offset) { _, share in
                    Rectangle().fill(ChartTone.color(share.0))
                        .frame(width: max(0, room * share.1 / total))
                }
            }
        }
        .frame(height: input.plotHeight)
        .background(HazelTheme.Colors.secondary.color)
        .clipShape(Capsule())
        .accessibilityElement(children: .ignore)
        .accessibilityValue(input.series.map { series in
            "\(series.label) \(ChartFormatter.trim(series.values.compactMap { $0 }.reduce(0, +)))"
        }.joined(separator: ", "))
    }
}

/// Loading: the plot's skeleton alone, pulsing (`skeletonPulse`).
private struct ChartSkeleton: View {
    let input: ChartInput
    let style: HazelTheme.Style

    var body: some View {
        RoundedRectangle(cornerRadius: style.radius ?? 8, style: .continuous)
            .fill(style.background?.color ?? .clear)
            .frame(width: input.kind == "sparkline" ? (input.size == "large" ? 120 : 80) : nil, height: input.plotHeight)
            .hzLoop("chart", part: "skeleton")
            .accessibilityElement(children: .ignore)
            .accessibilityValue("Loading")
    }
}
