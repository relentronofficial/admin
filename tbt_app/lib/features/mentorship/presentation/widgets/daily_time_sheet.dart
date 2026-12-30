import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../shared/theme/tbt_theme.dart';
import '../../../../shared/theme/theme_tokens.dart';
import '../../data/formatting.dart';
import '../../data/mentorship_models.dart';
import '../../providers/mentorship_providers.dart';
import 'dashboard_ui.dart';

Future<void> showDailyTimeSheet(BuildContext context) => showDashSheet(context,
    title: 'Daily Time Spent', child: const DailyTimeHistory());

enum _Range {
  all('Since onboarding'),
  week('Last 7 days'),
  month30('Last 30 days'),
  thisMonth('This month'),
  custom('Custom range');

  const _Range(this.label);
  final String label;
}

/// Minutes used per day, with totals for the chosen dates.
class DailyTimeHistory extends ConsumerStatefulWidget {
  const DailyTimeHistory({super.key});

  @override
  ConsumerState<DailyTimeHistory> createState() => _DailyTimeHistoryState();
}

class _DailyTimeHistoryState extends ConsumerState<DailyTimeHistory> {
  static const _page = 30;
  _Range _range = _Range.all;
  DateTimeRange? _custom;
  int _shown = _page;

  String _back(String day, int days) =>
      ymdOf(dayOf(day).subtract(Duration(days: days)));

  Future<void> _choose(_Range r, ActivityHistory h) async {
    if (r == _Range.custom) {
      // The picker works in the phone's own calendar; only the dates are used.
      DateTime local(String ymd) => DateTime.parse(ymd);
      final picked = await showDateRangePicker(
        context: context,
        firstDate: local(h.trackedFrom!),
        lastDate: local(h.today),
        initialDateRange: _custom,
      );
      if (picked == null || !mounted) return;
      _custom = picked;
    }
    setState(() {
      _range = r;
      _shown = _page;
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final async = ref.watch(activityHistoryProvider);
    final h = async.valueOrNull;
    if (h == null) {
      return async.hasError
          ? DashError("Couldn't load your time history.",
              onRetry: () => ref.invalidate(activityHistoryProvider))
          : const DashLoading(height: 240);
    }
    final from = h.trackedFrom;
    if (from == null) {
      return Text('No time has been recorded yet.',
          style: TextStyle(color: t.textMuted, fontSize: 13));
    }

    final (String lo, String hi) = switch (_range) {
      _Range.all => ('', h.today),
      _Range.week => (_back(h.today, 6), h.today),
      _Range.month30 => (_back(h.today, 29), h.today),
      _Range.thisMonth => ('${h.today.substring(0, 8)}01', h.today),
      _Range.custom => (ymdOf(_custom!.start), ymdOf(_custom!.end)),
    };
    final days = h.days
        .where((d) => d.date.compareTo(lo) >= 0 && d.date.compareTo(hi) <= 0)
        .toList();
    final total = days.fold<num>(0, (a, d) => a + d.minutes);
    final rangeStart = h.rangeStart;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DashGrid(minWidth: 96, children: [
          MetricTile(
              label: 'Total time',
              value: minutesText(h.totalMinutes),
              fill: t.bgInput),
          MetricTile(
              label: 'Average per day',
              value: minutesText(h.averageDailyMinutes),
              fill: t.bgInput),
          MetricTile(
              label: 'Active days',
              value: '${h.activeDays}',
              suffix: ' of ${h.trackedDays}',
              fill: t.bgInput),
        ]),
        const SizedBox(height: 14),
        Wrap(spacing: 6, children: [
          for (final r in _Range.values)
            ChoiceChip(
              label: Text(r.label),
              selected: r == _range,
              showCheckmark: false,
              selectedColor: context.tbt.accent,
              backgroundColor: t.bgInput,
              side: BorderSide(color: t.borderCard),
              labelStyle: TextStyle(
                  fontSize: 12,
                  color: r == _range ? Colors.white : t.textSecondary),
              onSelected: (_) => _choose(r, h),
            ),
        ]),
        const SizedBox(height: 10),
        Text(
          days.isEmpty
              ? 'No days in this range.'
              : '${days.length} ${days.length == 1 ? 'day' : 'days'} · ${minutesText(total)} · avg ${minutesText(total / days.length)}/day',
          style: TextStyle(color: t.textSecondary, fontSize: 13),
        ),
        const SizedBox(height: 6),
        for (final d in days.take(_shown))
          Container(
            padding: const EdgeInsets.symmetric(vertical: 10),
            decoration: BoxDecoration(
                border: Border(bottom: BorderSide(color: t.borderCard))),
            child: Row(children: [
              Expanded(
                child: Text(d.date == h.today ? 'Today' : dayText(d.date),
                    style: TextStyle(color: t.textPrimary, fontSize: 14)),
              ),
              Text(minutesText(d.minutes),
                  style: TextStyle(
                      color: d.minutes > 0 ? t.textPrimary : t.textMuted,
                      fontSize: 14,
                      fontWeight: FontWeight.w600)),
            ]),
          ),
        if (days.length > _shown)
          TextButton(
            onPressed: () => setState(() => _shown += _page),
            child: Text('Load more (${days.length - _shown} more)'),
          ),
        const SizedBox(height: 10),
        if (rangeStart != null && rangeStart.compareTo(from) < 0)
          Text(
            "Time tracking started on ${dayText(from)}. Earlier days weren't recorded, so they aren't shown or counted.\n",
            style: TextStyle(color: t.textMuted, fontSize: 12),
          ),
        Text('Active time only, in India Standard Time.',
            style: TextStyle(color: t.textMuted, fontSize: 12)),
      ],
    );
  }
}
