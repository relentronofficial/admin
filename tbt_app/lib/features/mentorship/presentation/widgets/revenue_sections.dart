import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/utils/server_time.dart';
import '../../../../shared/theme/tbt_theme.dart';
import '../../../../shared/theme/theme_tokens.dart';
import '../../data/formatting.dart';
import '../../data/mentorship_models.dart';
import '../../data/revenue_periods.dart';
import '../../providers/mentorship_providers.dart';
import 'dashboard_ui.dart';

/// "Your Revenue Stats" — the numbers saved for this week.
class RevenueStatsSection extends ConsumerWidget {
  const RevenueStatsSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(mentorshipRevenueProvider);
    final r = async.valueOrNull;
    final c = DashColors.of(context);
    return DashSection(
      title: 'Your Revenue Stats',
      subtitle: 'This week',
      trailing: r?.platform == null ? null : Pill(r!.platform!, color: c.green),
      child: async.hasError && r == null
          ? DashError("Couldn't load your revenue stats.",
              onRetry: () => ref.invalidate(mentorshipRevenueProvider))
          : async.isLoading && r == null
              ? const DashLoading(height: 180)
              : r == null || !r.hasWeekNumbers
                  ? _empty(context, r)
                  : _cards(r, c),
    );
  }

  Widget _empty(BuildContext context, MentorshipRevenue? r) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 20),
        child: Text(
          'No revenue numbers saved for this week yet.'
          '${r?.totalAllTime != null ? '\nYour total so far is in the Revenue Generated card at the top.' : ''}',
          textAlign: TextAlign.center,
          style: TextStyle(
              color: context.tokens.textMuted, fontSize: 13, height: 1.5),
        ),
      );

  Widget _cards(MentorshipRevenue r, DashColors c) {
    // The bands below are the web page's.
    final roas = r.roas, cr = r.conversionRate;
    final adShare = r.adSpend != null && (r.revenue ?? 0) > 0
        ? r.adSpend! / r.revenue! * 100
        : null;
    final risk = adShare == null
        ? null
        : adShare < 15
            ? ('Low Risk', c.green)
            : adShare < 30
                ? ('Moderate', c.orange)
                : ('High Risk', c.red);
    final profit = roas == null
        ? null
        : roas >= 3
            ? ('Highly Profitable', c.green)
            : roas >= 1.5
                ? ('Moderate', c.orange)
                : ('Watch Out', c.red);
    final flow = cr == null
        ? null
        : cr >= 20
            ? ('High Converter', c.green)
            : cr >= 10
                ? ('Free Customer Flow', c.green)
                : ('Needs Nurturing', c.orange);
    return DashGrid(children: [
      _RevenueCard(
        label: 'Revenue Generated',
        value: r.revenue == null ? '—' : inr(r.revenue!),
        color: c.gold,
        lines: [
          r.effectiveAov == null
              ? 'No AOV data'
              : 'Avg Order Value: ${inr(r.effectiveAov!)}',
          if (r.revenuePrev != null) '${inr(r.revenuePrev!)} last week',
        ],
        growth: growthPct(r.revenue, r.revenuePrev),
      ),
      _RevenueCard(
        label: 'Number of Orders',
        value: r.orders == null ? '—' : '${grouped(r.orders!)} Orders',
        badge: risk,
        lines: [
          r.rto == null ? 'No RTO data' : 'RTO / Returns: ${trimmed(r.rto!)}%'
        ],
        growth: growthPct(r.orders, r.ordersPrev),
      ),
      _RevenueCard(
        label: 'Ad Budget Spent',
        value: r.adSpend == null ? '—' : inr(r.adSpend!),
        badge: profit,
        lines: [
          if (roas != null) 'ROAS ${trimmed(roas)}×',
          r.cac == null ? 'No CAC data' : 'Customer Acq Cost: ${inr(r.cac!)}',
        ],
      ),
      _RevenueCard(
        label: 'Organic Inbound Leads',
        value: r.leads == null ? '—' : '${grouped(r.leads!)} Leads',
        badge: flow,
        lines: [cr == null ? 'No CR data' : 'Conversion rate: ${trimmed(cr)}%'],
        growth: growthPct(r.leads, r.leadsPrev),
      ),
    ]);
  }
}

class _RevenueCard extends StatelessWidget {
  const _RevenueCard({
    required this.label,
    required this.value,
    required this.lines,
    this.color,
    this.badge,
    this.growth,
  });
  final String label;
  final String value;
  final List<String> lines;
  final Color? color;
  final (String, Color)? badge;
  final double? growth;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return DashCard(
      color: t.bgInput,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label,
              style: TextStyle(
                  color: t.textSecondary,
                  fontSize: 12,
                  fontWeight: FontWeight.w600)),
          const SizedBox(height: 6),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(value,
                style: TextStyle(
                    color: color ?? t.textPrimary,
                    fontSize: 22,
                    fontWeight: FontWeight.w800)),
          ),
          if (growth != null || badge != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Wrap(spacing: 6, runSpacing: 6, children: [
                if (growth != null) GrowthPill(growth),
                if (badge != null) Pill(badge!.$1, color: badge!.$2),
              ]),
            ),
          const SizedBox(height: 6),
          for (final l in lines)
            Text(l, style: TextStyle(color: t.textMuted, fontSize: 11.5)),
        ],
      ),
    );
  }
}

/// "Weekly Revenue & Order Trajectory" — revenue and orders over time.
class RevenueChartSection extends ConsumerStatefulWidget {
  const RevenueChartSection({super.key});

  @override
  ConsumerState<RevenueChartSection> createState() =>
      _RevenueChartSectionState();
}

class _RevenueChartSectionState extends ConsumerState<RevenueChartSection> {
  ChartPeriod _period = ChartPeriod.overall;

  @override
  Widget build(BuildContext context) {
    final daily = _period == ChartPeriod.daily;
    final revenue = ref.watch(mentorshipRevenueProvider);
    final history = ref.watch(revenueHistoryProvider);
    final source = daily ? revenue : history;
    final points = daily
        ? dailyPoints(revenue.valueOrNull, getServerNow())
        : history.valueOrNull == null
            ? const <PeriodPoint>[]
            : periodPoints(_period, history.value!);
    final hasData = points.any((p) => p.revenue != null || p.orders != null);
    final t = context.tokens;
    final accent = context.tbt.accent;
    final gold = DashColors.of(context).gold;

    return DashSection(
      title: 'Weekly Revenue & Order Trajectory',
      subtitle: points.isEmpty
          ? null
          : '${_range(points.first)} – ${_range(points.last)}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              for (final p in ChartPeriod.values)
                Padding(
                  padding: const EdgeInsets.only(right: 6),
                  child: ChoiceChip(
                    label: Text(p.label),
                    selected: p == _period,
                    showCheckmark: false,
                    selectedColor: accent,
                    backgroundColor: t.bgInput,
                    side: BorderSide(color: t.borderCard),
                    labelStyle: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: p == _period ? Colors.white : t.textSecondary),
                    onSelected: (_) => setState(() => _period = p),
                  ),
                ),
            ]),
          ),
          const SizedBox(height: 10),
          if (hasData)
            RevenueChart(key: ValueKey(_period), points: points, period: _period)
          else if (source.hasError)
            DashError("Couldn't load your revenue history.",
                onRetry: () => ref.invalidate(
                    daily ? mentorshipRevenueProvider : revenueHistoryProvider))
          else if (source.isLoading)
            const DashLoading(height: 200)
          else
            SizedBox(
              height: 120,
              child: Center(
                child: Text(
                  daily
                      ? 'No daily revenue saved for this week yet'
                      : 'No revenue saved for this period yet',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: t.textMuted, fontSize: 13),
                ),
              ),
            ),
          const SizedBox(height: 8),
          Wrap(spacing: 16, runSpacing: 4, children: [
            _legend('${_period.label} Revenue (₹)', accent, false),
            _legend('Orders', gold, true),
          ]),
        ],
      ),
    );
  }

  // "W42 (12 Oct – 18 Oct)" is too long for a range: use the short label.
  String _range(PeriodPoint p) =>
      _period == ChartPeriod.weekly || _period == ChartPeriod.overall
          ? p.label
          : p.tip;

  Widget _legend(String text, Color color, bool dashed) => Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 0; i < (dashed ? 3 : 1); i++)
            Container(
              width: dashed ? 5 : 18,
              height: 2.5,
              margin: const EdgeInsets.only(right: 2),
              color: color,
            ),
          const SizedBox(width: 4),
          Flexible(
            child: Text(text,
                style: TextStyle(
                    color: context.tokens.textMuted, fontSize: 11.5)),
          ),
        ],
      );
}

class RevenueChart extends StatefulWidget {
  const RevenueChart({super.key, required this.points, required this.period});
  final List<PeriodPoint> points;
  final ChartPeriod period;

  @override
  State<RevenueChart> createState() => _RevenueChartState();
}

class _RevenueChartState extends State<RevenueChart> {
  static const _left = 48.0;
  static const _right = 14.0;

  /// Null shows the best period.
  int? _picked;

  int get _best {
    var best = -1;
    for (var i = 0; i < widget.points.length; i++) {
      final v = widget.points[i].revenue;
      if (v != null && (best < 0 || v > widget.points[best].revenue!)) best = i;
    }
    return best;
  }

  void _pick(double x, double width) {
    final n = widget.points.length;
    final at = n > 1
        ? ((x - _left) / (width - _left - _right) * (n - 1)).round()
        : 0;
    setState(() => _picked = at.clamp(0, n - 1));
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final accent = context.tbt.accent;
    final gold = DashColors.of(context).gold;
    final picked = _picked != null && _picked! < widget.points.length
        ? _picked
        : null;
    final shown = picked ?? _best;
    final p = shown >= 0 ? widget.points[shown] : null;
    final revenueText =
        p?.revenue == null ? 'No revenue saved' : inr(p!.revenue!);
    final ordersText =
        p?.orders == null ? 'No orders saved' : '${grouped(p!.orders!)} orders';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (p != null)
          Semantics(
            liveRegion: true,
            child: Text.rich(
              TextSpan(
                text: picked == null
                    ? 'PEAK ${widget.period.peakKind} · ${p.tip}\n'
                    : '${p.tip}\n',
                style: TextStyle(color: t.textMuted, fontSize: 12, height: 1.5),
                children: [
                  TextSpan(
                      text: revenueText,
                      style: TextStyle(
                          color: t.textPrimary,
                          fontSize: 16,
                          fontWeight: FontWeight.w800)),
                  TextSpan(
                      text: '   $ordersText',
                      style: TextStyle(
                          color: gold,
                          fontSize: 13,
                          fontWeight: FontWeight.w600)),
                ],
              ),
            ),
          ),
        const SizedBox(height: 8),
        LayoutBuilder(
          builder: (_, box) => GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTapDown: (d) => _pick(d.localPosition.dx, box.maxWidth),
            onHorizontalDragUpdate: (d) =>
                _pick(d.localPosition.dx, box.maxWidth),
            child: Semantics(
              label: 'Revenue and orders chart. Tap a point to read its values.',
              child: CustomPaint(
                size: Size(box.maxWidth, 190),
                painter: _ChartPainter(
                  points: widget.points,
                  marked: shown,
                  accent: accent,
                  gold: gold,
                  tokens: t,
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _ChartPainter extends CustomPainter {
  _ChartPainter({
    required this.points,
    required this.marked,
    required this.accent,
    required this.gold,
    required this.tokens,
  });
  final List<PeriodPoint> points;
  final int marked;
  final Color accent;
  final Color gold;
  final ThemeTokens tokens;

  static String _axis(num v) => v >= 10000000
      ? '₹${trimmed((v / 1000000).round() / 10)}Cr'
      : v >= 100000
          ? '₹${trimmed((v / 10000).round() / 10)}L'
          : v >= 1000
              ? '₹${trimmed((v / 100).round() / 10)}K'
              : '₹${v.round()}';

  @override
  void paint(Canvas canvas, Size size) {
    const left = _RevenueChartState._left, right = _RevenueChartState._right;
    const top = 8.0, bottom = 24.0;
    final w = size.width - left - right, h = size.height - top - bottom;
    final n = points.length;
    double x(int i) => left + (n > 1 ? i / (n - 1) : 0.5) * w;
    // Revenue and orders each fill the height: only revenue has a scale.
    double y(num v, double max) => top + (1 - v / max) * h;
    double maxOf(Iterable<num> v) =>
        v.fold<num>(0, math.max).toDouble().clamp(1, double.infinity);
    final maxRev = maxOf(points.map((p) => p.revenue).nonNulls);
    final maxOrd = maxOf(points.map((p) => p.orders).nonNulls);

    void text(String s, Offset at, {bool end = false, bool center = false}) {
      final tp = TextPainter(
        text: TextSpan(
            text: s, style: TextStyle(color: tokens.textMuted, fontSize: 10)),
        textDirection: TextDirection.ltr,
      )..layout();
      var dx = at.dx;
      if (end) dx -= tp.width;
      if (center) {
        dx = (dx - tp.width / 2).clamp(0, size.width - tp.width).toDouble();
      }
      tp.paint(canvas, Offset(dx, at.dy));
      tp.dispose();
    }

    final grid = Paint()..color = tokens.borderCard;
    for (final f in const [0.0, 1 / 3, 2 / 3, 1.0]) {
      final gy = top + (1 - f) * h;
      canvas.drawLine(Offset(left, gy), Offset(size.width - right, gy), grid);
      text(_axis(maxRev * f), Offset(left - 6, gy - 6), end: true);
    }

    if (marked >= 0) {
      canvas.drawLine(Offset(x(marked), top), Offset(x(marked), top + h),
          Paint()..color = tokens.textMuted.withValues(alpha: 0.5));
    }

    void dashed(Offset a, Offset b, Paint p) {
      final d = (b - a).distance;
      for (var s = 0.0; s < d; s += 8) {
        canvas.drawLine(Offset.lerp(a, b, s / d)!,
            Offset.lerp(a, b, math.min(1, (s + 5) / d))!, p);
      }
    }

    final revLine = Paint()
      ..color = accent
      ..strokeWidth = 2.2
      ..strokeCap = StrokeCap.round;
    // Between two saved points with nothing saved in between.
    final gapLine = Paint()
      ..color = accent.withValues(alpha: 0.4)
      ..strokeWidth = 1.5;
    final ordLine = Paint()
      ..color = gold
      ..strokeWidth = 1.5;
    int? lastRev;
    for (var i = 0; i < n; i++) {
      if (i > 0 && points[i].orders != null && points[i - 1].orders != null) {
        dashed(Offset(x(i - 1), y(points[i - 1].orders!, maxOrd)),
            Offset(x(i), y(points[i].orders!, maxOrd)), ordLine);
      }
      final r = points[i].revenue;
      if (r == null) continue;
      if (lastRev != null) {
        final a = Offset(x(lastRev), y(points[lastRev].revenue!, maxRev));
        final b = Offset(x(i), y(r, maxRev));
        if (lastRev == i - 1) {
          canvas.drawPath(
            Path()
              ..moveTo(a.dx, top + h)
              ..lineTo(a.dx, a.dy)
              ..lineTo(b.dx, b.dy)
              ..lineTo(b.dx, top + h)
              ..close(),
            Paint()..color = accent.withValues(alpha: 0.12),
          );
          canvas.drawLine(a, b, revLine);
        } else {
          dashed(a, b, gapLine);
        }
      }
      lastRev = i;
    }
    for (var i = 0; i < n; i++) {
      final o = points[i].orders, r = points[i].revenue;
      if (o != null) {
        canvas.drawCircle(
            Offset(x(i), y(o, maxOrd)), 2.2, Paint()..color = gold);
      }
      if (r != null) {
        canvas.drawCircle(Offset(x(i), y(r, maxRev)), i == marked ? 5 : 3,
            Paint()..color = accent);
      }
    }

    // As many labels as fit, counted back from the latest one.
    final step = math.max(1, (n * 40 / math.max(w, 1)).ceil());
    for (var i = 0; i < n; i++) {
      if ((n - 1 - i) % step == 0) {
        text(points[i].label, Offset(x(i), size.height - 14), center: true);
      }
    }
  }

  @override
  bool shouldRepaint(_ChartPainter old) =>
      old.points != points ||
      old.marked != marked ||
      old.accent != accent ||
      old.tokens != tokens;
}
