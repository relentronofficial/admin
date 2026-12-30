import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/mentorship_models.dart';
import '../data/mentorship_service.dart';
import '../data/revenue_periods.dart';
import '../data/support_calls.dart';
import '../data/weekly_graph.dart';

MentorshipService _api(Ref ref) => ref.watch(mentorshipServiceProvider);

final mentorshipStatsProvider = FutureProvider.autoDispose<MentorshipStats>(
    (ref) => _api(ref).stats());
final mentorshipFocusProvider = FutureProvider.autoDispose<MentorshipFocus>(
    (ref) => _api(ref).focus());
final mentorshipRevenueProvider =
    FutureProvider.autoDispose<MentorshipRevenue?>((ref) => _api(ref).revenue());
final revenueHistoryProvider = FutureProvider.autoDispose<RevenueHistory?>(
    (ref) => _api(ref).revenueHistory());
final mentorshipSocialProvider = FutureProvider.autoDispose<MentorshipSocial>(
    (ref) => _api(ref).social());
final instagramStatusProvider = FutureProvider.autoDispose<InstagramStatus>(
    (ref) => _api(ref).instagram());
final weeklyGraphProvider = FutureProvider.autoDispose<WeeklyGraph?>(
    (ref) => _api(ref).weeklyGraph());
final processCardsProvider = FutureProvider.autoDispose<List<ProcessCard>>(
    (ref) => _api(ref).processes());
final nowLearningProvider = FutureProvider.autoDispose<List<NowLearning>>(
    (ref) => _api(ref).continueLearning());
final activityHistoryProvider = FutureProvider.autoDispose<ActivityHistory>(
    (ref) => _api(ref).activityHistory());
final roadmapProvider = FutureProvider.autoDispose
    .family<List<RoadmapLevel>, String>((ref, id) => _api(ref).roadmap(id));
final courseLifelinesProvider = FutureProvider.autoDispose
    .family<CourseLifelines, String>((ref, id) => _api(ref).lifelines(id));

final callQuotaProvider =
    FutureProvider.autoDispose<Map<CallCategory, CallQuota>>(
        (ref) => _api(ref).quota());
final callSummaryProvider = FutureProvider.autoDispose<Map<String, CallCard>>(
    (ref) => _api(ref).callSummary());
final callsProvider = FutureProvider.autoDispose
    .family<CallsView, CallCategory>((ref, c) => _api(ref).calls(c));

/// Everything on the page except the popups, which load when opened.
final List<ProviderOrFamily> mentorshipDashboardProviders = [
  mentorshipStatsProvider,
  mentorshipFocusProvider,
  mentorshipRevenueProvider,
  revenueHistoryProvider,
  mentorshipSocialProvider,
  instagramStatusProvider,
  weeklyGraphProvider,
  processCardsProvider,
  nowLearningProvider,
  roadmapProvider,
  courseLifelinesProvider,
  callQuotaProvider,
  callSummaryProvider,
];
