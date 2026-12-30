import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../shared/theme/tbt_theme.dart';
import '../../../../shared/theme/theme_tokens.dart';
import '../../data/formatting.dart';
import '../../data/weekly_graph.dart';
import '../../providers/mentorship_providers.dart';
import 'dashboard_ui.dart';

/// The member's growth line over the program's weeks and milestones. Shows
/// nothing for a member without a batch.
class WeeklyGraphSection extends ConsumerWidget {
  const WeeklyGraphSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(weeklyGraphProvider);
    final g = async.valueOrNull;
    if (g == null) {
      if (async.hasError) {
        return DashSection(
          title: 'Weekly Activity Graph',
          child: DashError('Could not load your weekly graph.',
              onRetry: () => ref.invalidate(weeklyGraphProvider)),
        );
      }
      return async.isLoading
          ? const DashLoading(height: 220)
          : const SizedBox.shrink();
    }
    return DashSection(
      title: 'Weekly Activity Graph',
      subtitle: '${g.completed} of ${g.total} tasks approved'
          '${g.revenueToDate == null ? '' : '\nReported revenue to date: ${inr(g.revenueToDate!)}'}',
      child: g.weeks.isEmpty
          ? Text('No weeks have been set up for your program yet.',
              style: TextStyle(color: context.tokens.textMuted, fontSize: 13))
          : WeeklyGraphChart(graph: g),
    );
  }
}

class WeeklyGraphChart extends StatefulWidget {
  const WeeklyGraphChart({super.key, required this.graph});
  final WeeklyGraph graph;

  @override
  State<WeeklyGraphChart> createState() => _WeeklyGraphChartState();
}

class _WeeklyGraphChartState extends State<WeeklyGraphChart> {
  static const _top = 14.0;
  static const _row = 40.0;
  static const _bottom = 26.0;
  static const _minColumn = 46.0;

  GraphMarker? _picked;

  @override
  void didUpdateWidget(WeeklyGraphChart old) {
    super.didUpdateWidget(old);
    if (old.graph != widget.graph) _picked = null;
  }

  @override
  Widget build(BuildContext context) {
    final g = widget.graph;
    final t = context.tokens;
    final accent = context.tbt.accent;
    final rows = math.max(g.milestones.length, 1);
    final height = _top + rows * _row + _bottom;
    double y(double level) =>
        _top + rows * _row - level.clamp(0, rows).toDouble() * _row;
    final markers = [...g.planned, ...g.line];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Milestone names stay put while the weeks scroll.
            SizedBox(
              width: 84,
              height: height,
              child: Stack(children: [
                for (var i = 0; i < g.milestones.length; i++)
                  Positioned(
                    left: 0,
                    right: 6,
                    top: y(i + 1.0) - 16,
                    height: 32,
                    child: Align(
                      alignment: Alignment.centerRight,
                      child: Text(
                        g.milestones[i].label,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        textAlign: TextAlign.right,
                        textScaler: MediaQuery.textScalerOf(context)
                            .clamp(maxScaleFactor: 1.2),
                        style: TextStyle(
                          fontSize: 11.5,
                          height: 1.2,
                          color: g.milestones[i].reached
                              ? t.textPrimary
                              : t.textMuted,
                          fontWeight: g.milestones[i].reached
                              ? FontWeight.w700
                              : FontWeight.w400,
                        ),
                      ),
                    ),
                  ),
              ]),
            ),
            Expanded(
              child: LayoutBuilder(builder: (_, box) {
                final col =
                    math.max(_minColumn, box.maxWidth / g.weeks.length);
                double x(int i) => i * col + col / 2;
                return SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: SizedBox(
                    width: col * g.weeks.length,
                    height: height,
                    child: Stack(children: [
                      Positioned.fill(
                        child: CustomPaint(
                          painter: _GraphPainter(
                            graph: g,
                            x: x,
                            y: y,
                            accent: accent,
                            tokens: t,
                          ),
                        ),
                      ),
                      for (var i = 0; i < g.weeks.length; i++)
                        Positioned(
                          left: x(i) - col / 2,
                          width: col,
                          top: y(0) + 7,
                          child: Text(g.weeks[i].label,
                              textAlign: TextAlign.center,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              textScaler: MediaQuery.textScalerOf(context)
                                  .clamp(maxScaleFactor: 1.2),
                              style:
                                  TextStyle(color: t.textMuted, fontSize: 11)),
                        ),
                      for (final m in markers)
                        Positioned(
                          left: x(m.weekIndex) - 20,
                          top: y(m.level) - 20,
                          width: 40,
                          height: 40,
                          child: Semantics(
                            button: true,
                            label:
                                '${g.weeks[m.weekIndex].label}, ${_milestone(m)}, ${g.statusOf(m)}',
                            child: GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onTap: () => setState(() =>
                                  _picked = identical(_picked, m) ? null : m),
                              child: Center(
                                child: _Dot(m.kind,
                                    selected: identical(_picked, m)),
                              ),
                            ),
                          ),
                        ),
                    ]),
                  ),
                );
              }),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Wrap(spacing: 14, runSpacing: 6, children: [
          for (final (kind, text) in const [
            (MarkerKind.achieved, 'Milestone achieved'),
            (MarkerKind.approved, 'Approved'),
            (MarkerKind.awaiting, 'Awaiting approval'),
            (MarkerKind.planned, 'Planned'),
          ])
            Row(mainAxisSize: MainAxisSize.min, children: [
              _Dot(kind),
              const SizedBox(width: 6),
              Flexible(
                child: Text(text,
                    style: TextStyle(color: t.textMuted, fontSize: 11.5)),
              ),
            ]),
        ]),
        if (g.line.isEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(
                'Your line starts once your first milestone is approved.',
                style: TextStyle(color: t.textMuted, fontSize: 12)),
          ),
        if (_picked != null) _details(context, _picked!),
      ],
    );
  }

  String _milestone(GraphMarker m) =>
      widget.graph.milestoneAt(m.level)?.label ?? 'No milestone';

  Widget _details(BuildContext context, GraphMarker m) {
    final w = widget.graph.weeks[m.weekIndex];
    final t = context.tokens;
    return Container(
      margin: const EdgeInsets.only(top: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
          color: t.bgInput, borderRadius: BorderRadius.circular(12)),
      child: Column(
        children: [
          for (final (label, value) in [
            ('Week', w.label),
            ('Milestone', _milestone(m)),
            ('Status', widget.graph.statusOf(m)),
            if (m.activities.isNotEmpty)
              (
                'Activity',
                m.activities
                    .map((a) => '${a.title} · ${a.statusLabel}')
                    .join('\n')
              ),
            ('Week progress', '${w.completed} of ${w.total} tasks approved'),
            if (w.revenue != null) ('Revenue this week', inr(w.revenue!)),
            if (w.cumulativeRevenue != null)
              ('Revenue by then', '${inr(w.cumulativeRevenue!)} (self-reported)'),
          ])
            DetailRow(label, value),
        ],
      ),
    );
  }
}

/// "Label    value" line used in the popups.
class DetailRow extends StatelessWidget {
  const DetailRow(this.label, this.value, {super.key});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 110,
              child: Text(label,
                  style: TextStyle(
                      color: context.tokens.textMuted, fontSize: 12.5)),
            ),
            Expanded(
              child: Text(value,
                  style: TextStyle(
                      color: context.tokens.textPrimary,
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600)),
            ),
          ],
        ),
      );
}

class _Dot extends StatelessWidget {
  const _Dot(this.kind, {this.selected = false});
  final MarkerKind kind;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final accent = context.tbt.accent;
    final (fill, border) = switch (kind) {
      MarkerKind.achieved => (accent, accent),
      MarkerKind.approved => (accent.withValues(alpha: 0.45), accent),
      MarkerKind.awaiting => (t.bgSurface, accent),
      MarkerKind.planned => (t.bgSurface, t.textSubtle),
    };
    return Container(
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        border: Border.all(
            color: selected ? t.textPrimary : Colors.transparent, width: 2),
      ),
      child: Container(
        width: 12,
        height: 12,
        decoration: BoxDecoration(
          color: fill,
          shape: BoxShape.circle,
          border: Border.all(color: border, width: 2),
        ),
      ),
    );
  }
}

class _GraphPainter extends CustomPainter {
  _GraphPainter({
    required this.graph,
    required this.x,
    required this.y,
    required this.accent,
    required this.tokens,
  });
  final WeeklyGraph graph;
  final double Function(int) x;
  final double Function(double) y;
  final Color accent;
  final ThemeTokens tokens;

  @override
  void paint(Canvas canvas, Size size) {
    final guide = Paint()..color = tokens.borderCard;
    for (var i = 1; i <= graph.milestones.length; i++) {
      canvas.drawLine(
          Offset(0, y(i.toDouble())), Offset(size.width, y(i.toDouble())), guide);
    }
    final axis = Paint()
      ..color = tokens.textMuted
      ..strokeWidth = 1.5;
    canvas.drawLine(Offset(0, y(0)), Offset(size.width, y(0)), axis);
    canvas.drawLine(const Offset(0.75, 0), Offset(0.75, y(0)), axis);

    if (graph.line.isEmpty) return;
    final path = Path()..moveTo(0, y(0));
    for (final p in graph.line) {
      path.lineTo(x(p.weekIndex), y(p.level));
    }
    canvas.drawPath(
      path,
      Paint()
        ..color = accent
        ..style = PaintingStyle.stroke
        ..strokeWidth = 3
        ..strokeJoin = StrokeJoin.round
        ..strokeCap = StrokeCap.round,
    );
  }

  @override
  bool shouldRepaint(_GraphPainter old) => true;
}
