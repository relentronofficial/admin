import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/constants/routes.dart';
import '../../../shared/providers/site_config_provider.dart';
import '../../../shared/providers/socket_provider.dart';
import '../../../shared/socket/socket_events.dart';
import '../../../shared/theme/tbt_theme.dart';
import '../providers/mentorship_providers.dart';
import 'widgets/learning_sections.dart';
import 'widgets/overview_sections.dart';
import 'widgets/revenue_sections.dart';
import 'widgets/social_section.dart';
import 'widgets/weekly_graph_section.dart';

/// The Mentorship page: the same numbers and dashboards, in the same order, as
/// user-web's `/mentorship`. Each section loads by itself, so one that fails
/// doesn't take the others with it.
class MentorshipScreen extends ConsumerStatefulWidget {
  const MentorshipScreen({super.key});

  @override
  ConsumerState<MentorshipScreen> createState() => _MentorshipScreenState();
}

class _MentorshipScreenState extends ConsumerState<MentorshipScreen> {
  static const _graphEvents = [
    kSocketBatchGraphUpdated,
    kSocketBatchDayApproved,
    kSocketBatchDayRejected,
  ];
  late final SocketNotifier _socket =
      ref.read(socketNotifierProvider.notifier);

  @override
  void initState() {
    super.initState();
    for (final e in _graphEvents) {
      _socket.on(e, _onGraph);
    }
    _socket.on(kSocketSupportCallsChanged, _onCalls);
  }

  @override
  void dispose() {
    for (final e in _graphEvents) {
      _socket.off(e, _onGraph);
    }
    _socket.off(kSocketSupportCallsChanged, _onCalls);
    super.dispose();
  }

  void _onGraph(dynamic _) {
    if (!mounted) return;
    ref.invalidate(weeklyGraphProvider);
    ref.invalidate(mentorshipStatsProvider);
  }

  void _onCalls(dynamic _) {
    if (!mounted) return;
    ref.invalidate(callSummaryProvider);
    ref.invalidate(callQuotaProvider);
    ref.invalidate(callsProvider);
  }

  Future<void> _refresh() async {
    mentorshipDashboardProviders.forEach(ref.invalidate);
    // A failed section shows its own message.
    await ref
        .read(mentorshipStatsProvider.future)
        .then<void>((_) {}, onError: (_) {});
  }

  @override
  Widget build(BuildContext context) {
    final graphHidden = ref
            .watch(navConfigNotifierProvider)
            .valueOrNull
            ?.hiddenMenuKeys
            .contains('weekly_graph') ??
        false;
    const gap = SizedBox(height: 20);
    // The app shell around this page already has the top and bottom bars.
    return Scaffold(
      backgroundColor: Theme.of(context).scaffoldBackgroundColor,
      body: RefreshIndicator(
        color: context.tbt.accent,
        onRefresh: _refresh,
        child: SingleChildScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const RoadmapSection(),
              const MentorshipHeader(),
              const SizedBox(height: 14),
              const KpiSection(),
              gap,
              const SupportCallsSection(),
              gap,
              const CustomerJourneySection(),
              gap,
              if (!graphHidden) ...[const WeeklyGraphSection(), gap],
              const RevenueStatsSection(),
              gap,
              const RevenueChartSection(),
              gap,
              const SocialGrowthSection(),
              gap,
              const NowLearningSection(),
              gap,
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(48)),
                onPressed: () => context.push(AppRoutes.courses),
                icon: const Icon(Icons.school_outlined),
                label: const Text('View all courses'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
