import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/constants/routes.dart';
import '../../../../shared/theme/theme_tokens.dart';
import '../../data/formatting.dart';
import '../../data/mentorship_models.dart';
import '../../data/support_calls.dart';
import '../../providers/mentorship_providers.dart';
import 'daily_time_sheet.dart';
import 'dashboard_ui.dart';
import 'support_call_sheet.dart';

/// Program name, this week's report and the lifelines left.
class MentorshipHeader extends ConsumerWidget {
  const MentorshipHeader({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.tokens;
    final stats = ref.watch(mentorshipStatsProvider).valueOrNull;
    final focus = ref.watch(mentorshipFocusProvider).valueOrNull;
    final courseId = focus?.courseId;
    final lives = courseId == null
        ? null
        : ref.watch(courseLifelinesProvider(courseId)).valueOrNull;
    return Wrap(
      alignment: WrapAlignment.spaceBetween,
      crossAxisAlignment: WrapCrossAlignment.center,
      spacing: 12,
      runSpacing: 10,
      children: [
        Text(
          focus?.title ?? stats?.programName ?? 'Your Mentorship',
          style: TextStyle(
              color: t.textPrimary, fontSize: 22, fontWeight: FontWeight.w800),
        ),
        if (stats?.weeklyReportSubmitted ?? false)
          Pill('Weekly Report Submitted',
              icon: Icons.check_circle, color: DashColors.of(context).green),
        if (lives != null)
          Semantics(
            label: '${lives.held} of ${CourseLifelines.maxHeld} lifelines left',
            child: ExcludeSemantics(
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                for (var i = 0; i < CourseLifelines.maxHeld; i++)
                  Icon(
                    i < lives.held ? Icons.favorite : Icons.favorite_border,
                    size: 20,
                    color: i < lives.held
                        ? DashColors.of(context).red
                        : t.textSubtle,
                  ),
              ]),
            ),
          ),
      ],
    );
  }
}

/// The four headline numbers.
class KpiSection extends ConsumerWidget {
  const KpiSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = DashColors.of(context);
    final stats = ref.watch(mentorshipStatsProvider);
    final quotas = ref.watch(callQuotaProvider);
    final revenueState = ref.watch(mentorshipRevenueProvider);
    final history = ref.watch(revenueHistoryProvider);
    final s = stats.valueOrNull;
    final q = quotas.valueOrNull;
    final r = revenueState.valueOrNull;

    // "…" while loading, "—" when there is nothing to show.
    String blank(AsyncValue<Object?> v) => v.isLoading ? '…' : '—';

    final goal = s?.dailyGoalHours;
    final vsGoal = s != null && goal != null && goal > 0
        ? growthPct(s.dailyHours, goal) ?? -100
        : null;
    final used = q?.values.fold<int>(0, (a, b) => a + b.used);
    final allocated = q?.values.fold<int>(0, (a, b) => a + b.allocated) ?? 0;
    // Added up the way the chart adds it, so the two never disagree.
    final total = history.valueOrNull?.total ?? r?.totalAllTime;
    final growth = growthPct(r?.leads, r?.leadsPrev);

    return DashGrid(children: [
      MetricTile(
        label: 'Daily Time Spent',
        value: s == null ? blank(stats) : '${trimmed(s.dailyHours)} hrs',
        note: vsGoal == null ? 'Tap for history' : '${signedPct(vsGoal)} vs goal',
        corner: Icon(Icons.chevron_right,
            size: 18, color: context.tokens.textMuted),
        onTap: () => showDailyTimeSheet(context),
      ),
      MetricTile(
        label: 'Support Delivered',
        value: used == null ? blank(quotas) : '$used Calls',
        color: c.purple,
        note: allocated > 0 ? '$used/$allocated Total' : null,
      ),
      MetricTile(
        label: 'Revenue Generated',
        value: total == null
            ? (history.isLoading ? '…' : '—')
            : inr(total),
        color: c.gold,
        note: [
          if (r?.revenue != null) 'This week: ${inr(r!.revenue!)}',
          if ((r?.orders ?? 0) > 0) '${grouped(r!.orders!)}+ orders',
        ].join(' · ').nullIfEmpty,
      ),
      MetricTile(
        label: 'Organic Growth',
        value: growth == null ? blank(revenueState) : signedPct(growth),
        color: (growth ?? 0) >= 0 ? c.pink : c.red,
        note: r?.leadsPrev == null ? null : 'prev: ${grouped(r!.leadsPrev!)} leads',
      ),
    ]);
  }
}

extension on String {
  String? get nullIfEmpty => isEmpty ? null : this;
}

/// The six kinds of expert call; tap one to book it.
class SupportCallsSection extends ConsumerWidget {
  const SupportCallsSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = DashColors.of(context);
    final quotas = ref.watch(callQuotaProvider);
    final summary = ref.watch(callSummaryProvider).valueOrNull;
    final q = quotas.valueOrNull;
    if (q == null) {
      return DashSection(
        title: 'Expert Support Calls',
        boxed: false,
        child: quotas.hasError
            ? DashError("Couldn't load your support calls.",
                onRetry: () => ref.invalidate(callQuotaProvider))
            : const DashLoading(height: 220),
      );
    }
    final used = q.values.fold<int>(0, (a, b) => a + b.used);
    final allocated = q.values.fold<int>(0, (a, b) => a + b.allocated);
    final left = (allocated - used).clamp(0, allocated);
    return DashSection(
      title: 'Expert Support Calls',
      boxed: false,
      trailing: Wrap(spacing: 6, runSpacing: 6, children: [
        Pill('$used/$allocated Completed', color: c.blue),
        Pill('$left Quota Remaining', color: c.purple),
      ]),
      child: DashGrid(children: [
        for (final cat in CallCategory.values)
          _tile(context, c, cat, q[cat]!, summary?[cat.api]),
      ]),
    );
  }

  Widget _tile(BuildContext context, DashColors c, CallCategory cat,
      CallQuota quota, CallCard? card) {
    final q = card?.quota ?? quota;
    return MetricTile(
      label: '${cat.emoji} ${cat.label}',
      value: '${q.used}',
      suffix: '/${q.allocated}',
      color: c.blue,
      note: card?.hint,
      noteColor: card == null || card.notIncluded
          ? null
          : card.action == 'book'
              ? c.green
              : c.gold,
      disabled: card?.notIncluded ?? false,
      onTap: () => showSupportCallSheet(context, cat),
    );
  }
}

class CustomerJourneySection extends ConsumerWidget {
  const CustomerJourneySection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = DashColors.of(context);
    final async = ref.watch(mentorshipStatsProvider);
    final s = async.valueOrNull;
    String? left(int done, int total) => total <= 0
        ? null
        : done >= total
            ? 'All Done'
            : '${total - done} Left';
    return DashSection(
      title: 'Customer Journey',
      boxed: false,
      trailing: Pill('Live Update', color: c.green, icon: Icons.circle),
      child: s == null
          ? async.hasError
              ? DashError("Couldn't load your mentorship stats.",
                  onRetry: () => ref.invalidate(mentorshipStatsProvider))
              : const DashLoading(height: 220)
          : DashGrid(children: [
              MetricTile(
                label: 'Daily Usage',
                value: trimmed(s.dailyHours),
                suffix: 'h',
                color: c.blue,
                note: s.dailyGoalHours == null
                    ? null
                    : 'Goal: ${trimmed(s.dailyGoalHours!)}h/day',
              ),
              MetricTile(
                label: 'Modules',
                value: '${s.completedEpisodes}',
                suffix: '/${s.totalEpisodes}',
                color: c.green,
                note: left(s.completedEpisodes, s.totalEpisodes),
              ),
              MetricTile(
                label: 'Tasks',
                value: '${s.tasksCompleted}',
                suffix: '/${s.tasksTotal}',
                color: c.blue,
                note: left(s.tasksCompleted, s.tasksTotal),
              ),
              MetricTile(
                label: 'Support Days',
                value: '${s.daysLeft}',
                suffix: 'd left',
                color: c.green,
                note: s.daysElapsed > 0 ? 'Day ${s.daysElapsed}' : null,
              ),
              MetricTile(
                label: 'Tier Access',
                value: '${s.activeDays}',
                suffix: s.totalDays > 0 ? '/${s.totalDays}d' : 'd',
                color: c.blue,
                note: s.totalDays >= 300 ? 'Annual · active days' : 'Active days',
              ),
              MetricTile(
                label: 'Leaderboard',
                value: s.leaderboardRank == null
                    ? 'Unranked'
                    : '#${ordinal(s.leaderboardRank!)} 🏆',
                color: c.green,
                note: 'View leaderboard',
                onTap: () => context.push(AppRoutes.wins),
              ),
            ]),
    );
  }
}
