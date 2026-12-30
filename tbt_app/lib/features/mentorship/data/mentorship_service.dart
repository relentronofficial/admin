import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/exceptions/app_exception.dart';
import '../../../shared/api/dio_client.dart';
import '../../../shared/api/dio_provider.dart';
import 'mentorship_models.dart';
import 'revenue_periods.dart';
import 'support_calls.dart';
import 'weekly_graph.dart';

/// Everything the Mentorship dashboard reads and does. Same routes as user-web.
class MentorshipService {
  const MentorshipService(this._dio);
  final Dio _dio;

  Future<Object?> _data(
    String method,
    String path, {
    Object? body,
    Map<String, dynamic>? query,
  }) async {
    try {
      final res = await _dio.request<Map<String, dynamic>>(
        path,
        // The server refuses an empty body on requests that change something.
        data: body ?? (method == 'GET' ? null : const <String, dynamic>{}),
        queryParameters: query,
        options: Options(method: method),
      );
      return res.data?['data'];
    } on DioException catch (e) {
      throw mapDioError(e);
    }
  }

  Future<Object?> _get(String path, {Map<String, dynamic>? query}) =>
      _data('GET', path, query: query);

  static const _m = '/api/user/mentorship';
  static const _calls = '/api/user/support-calls';

  /// Password prompt in front of Mentorship (backend: lib/mentorshipLock.ts).
  Future<bool> hasMentorshipPassword() async =>
      asJson(await _get('$_m/lock'))['hasPassword'] == true;

  Future<void> unlockMentorship(String password) =>
      _data('POST', '$_m/unlock', body: {'password': password});

  Future<String> sendMentorshipPasswordCode() async =>
      '${asJson(await _data('POST', '$_m/password/code'))['sentTo'] ?? ''}';

  Future<void> setMentorshipPassword(String code, String password) =>
      _data('POST', '$_m/password',
          body: {'code': code, 'password': password});

  Future<MentorshipStats> stats() async =>
      MentorshipStats.fromJson(asJson(await _get('$_m/stats')));

  Future<MentorshipRevenue?> revenue() async {
    final d = await _get('$_m/revenue');
    return d is Json ? MentorshipRevenue.fromJson(d) : null;
  }

  Future<RevenueHistory?> revenueHistory() async {
    final d = await _get('$_m/revenue/history');
    return d is Json ? RevenueHistory.fromJson(d) : null;
  }

  Future<MentorshipSocial> social() async =>
      MentorshipSocial.fromJson(asJson(await _get('$_m/social')));

  Future<InstagramStatus> instagram() async =>
      InstagramStatus.fromJson(asJson(await _get('$_m/instagram/status')));

  Future<String?> instagramAuthUrl() async =>
      asText(asJson(await _get('$_m/instagram/auth-url'))['url']);

  Future<void> instagramSync() => _data('POST', '$_m/instagram/sync');

  Future<void> instagramDisconnect() =>
      _data('DELETE', '$_m/instagram/disconnect');

  Future<ActivityHistory> activityHistory() async =>
      ActivityHistory.fromJson(asJson(await _get('/api/user/activity/history')));

  /// Null when the member isn't in a batch.
  Future<WeeklyGraph?> weeklyGraph() async {
    final d = await _get('/api/user-batch/weekly-graph');
    return d is Json ? WeeklyGraph.fromJson(d) : null;
  }

  Future<List<ProcessCard>> processes() async =>
      ProcessCard.fromBatch(asJson(await _get('/api/user-batch')));

  Future<List<NowLearning>> continueLearning() async =>
      asList(await _get('/api/user/dashboard/continue-learning'))
          .map(NowLearning.fromJson)
          .toList();

  /// Which course the title, hearts and roadmap are about.
  Future<MentorshipFocus> focus() async {
    try {
      final (catalog, learning, enrollments) = await (
        _dio.get<Json>('/api/user/courses',
            queryParameters: {'limit': 100, 'courseType': 'mentorship'}),
        continueLearning(),
        _get('/api/user/enrollments'),
      ).wait;
      return MentorshipFocus.pick(
        courses: asList(catalog.data?['data']),
        meta: asJson(catalog.data?['meta']),
        learning: learning,
        enrollments: asList(enrollments),
      );
    } on ParallelWaitError catch (_) {
      throw const NetworkException();
    }
  }

  Future<List<RoadmapLevel>> roadmap(String courseId) async {
    final (course, progress) = await (
      _get('/api/user/courses/$courseId'),
      _get('/api/user/enrollments/$courseId/progress'),
    ).wait;
    final done = asList(progress)
        .where((p) => p['completed'] == true)
        .map((p) => p['lessonId'].toString())
        .toSet();
    return RoadmapLevel.build(asJson(course), done);
  }

  Future<CourseLifelines> lifelines(String courseId) async =>
      CourseLifelines.fromJson(
          asJson(await _get('/api/user/courses/$courseId/lifelines')));

  /// Used / allocated calls per category.
  Future<Map<CallCategory, CallQuota>> quota() async {
    final d = asJson(await _get('/api/user/support-quota'));
    return {
      for (final c in CallCategory.values)
        c: CallQuota.fromJson(asJson(d[c.quotaKey]))
    };
  }

  Future<Map<String, CallCard>> callSummary() async {
    final d = asJson(await _get('$_calls/summary'));
    return {
      for (final c in asList(d['categories']))
        c['category'].toString(): CallCard.fromJson(c)
    };
  }

  Future<CallsView> calls(CallCategory c) async => CallsView.fromJson(
      asJson(await _get(_calls, query: {'category': c.api})));

  Future<void> bookCall(CallSession s) => _data(
        'POST',
        '$_calls/sessions/${s.id}/book',
        body: {'expectedStartsAt': s.startsAtRaw},
      );

  /// Coins given back, if the call had been paid with coins.
  Future<int> cancelCall(String bookingId) async => asInt(asJson(await _data(
      'POST', '$_calls/bookings/$bookingId/cancel'))['coinsRefunded']);

  /// Spends TBT coins the member already has; the server refuses if the price
  /// is no longer [coinCost].
  Future<void> buyExtraCall(CallCategory c, int coinCost) => _data(
        'POST',
        '$_calls/buy',
        body: {
          'category': c.api,
          'quantity': 1,
          'expectedCoinCostEach': coinCost,
        },
      );

  Future<CallJoin> joinCall(String bookingId) async => CallJoin.fromJson(
      asJson(await _get('$_calls/bookings/$bookingId/join')));

  Future<void> endCallLeg(String legId, String reason) =>
      _data('POST', '$_calls/legs/$legId/end', body: {'reason': reason});

  /// True once the team has been told that nobody picked up.
  Future<bool> reportMissedCall(String bookingId) async =>
      asJson(await _data('POST', '$_calls/bookings/$bookingId/missed'))[
          'alerted'] ==
      true;
}

final mentorshipServiceProvider = Provider<MentorshipService>(
    (ref) => MentorshipService(ref.watch(dioProvider)));
