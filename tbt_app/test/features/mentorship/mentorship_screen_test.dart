import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/config/nav_config.dart';
import 'package:tbt_app/features/mentorship/data/support_calls.dart';
import 'package:tbt_app/features/mentorship/presentation/mentorship_screen.dart';
import 'package:tbt_app/features/mentorship/presentation/widgets/daily_time_sheet.dart';
import 'package:tbt_app/features/mentorship/presentation/widgets/support_call_sheet.dart';
import 'package:tbt_app/shared/api/dio_provider.dart';
import 'package:tbt_app/shared/providers/site_config_provider.dart';
import 'package:tbt_app/shared/providers/socket_provider.dart';
import 'package:tbt_app/shared/theme/app_theme.dart';
import 'package:tbt_app/shared/theme/tbt_theme.dart';

import '../courses/fake_api.dart';

class _Nav extends NavConfigNotifier {
  @override
  Future<NavConfig> build() async => const NavConfig();
}

class _Socket extends SocketNotifier {
  @override
  bool build() => false;
}

const _calls = 'GET /api/user/support-calls';

Map<String, Object?> _answers() {
  Map<String, Object?> q(int a, int u) =>
      {'allocated': a, 'used': u, 'remaining': a - u};
  return {
    'GET /api/user/mentorship/stats': {
      'dailyTimeSpentHrs': 1.5,
      'dailyTimeGoalHrs': 1,
      'weeklyReportSubmitted': true,
      'totalEpisodes': 30,
      'completedEpisodes': 12,
      'tasksCompleted': 4,
      'tasksTotal': 4,
      'leaderboardRank': 2,
      'daysElapsed': 49,
      'activeDays': 18,
      'totalDays': 90,
      'programName': 'Growth Program',
    },
    'GET /api/user/mentorship/revenue': {
      'weekNumber': 52,
      'year': 2026,
      'totalAllTime': 5,
      'revenueGenerated': 125000,
      'revenuePrev': 100000,
      'numberOfOrders': 50,
      'adBudgetSpent': 10000,
      'roas': 3.5,
      'organicLeads': 90,
      'leadsPrev': 60,
      'conversionRate': 12,
      'dailyRevenue': [1000, null, 3000, null, null, null, null],
    },
    'GET /api/user/mentorship/revenue/history': {
      'currentWeek': {'weekNumber': 52, 'year': 2026},
      'weeks': [
        {'weekNumber': 50, 'year': 2026, 'revenueGenerated': 75000},
        {
          'weekNumber': 52,
          'year': 2026,
          'revenueGenerated': 125000,
          'numberOfOrders': 50
        },
      ],
    },
    'GET /api/user/mentorship/social': {
      'totalFollowers': 12500,
      'followersPrev': 10000,
      'contentUploads': 4,
      'contentUploadTarget': 7,
    },
    'GET /api/user/mentorship/instagram/status': {
      'connected': false,
      'enabled': true
    },
    'GET /api/user/support-quota': {
      'salesSupport': q(4, 1),
      'techSupport': q(4, 2),
      'contentSupport': q(0, 0),
      'adSupport': q(2, 2),
      'callCredits': q(3, 0),
      'groupCall': q(5, 1),
    },
    'GET /api/user/support-calls/summary': {
      'categories': [
        {'category': 'sales_support', 'quota': q(4, 1), 'action': 'book'},
        {
          'category': 'content_support',
          'quota': q(0, 0),
          'action': 'locked',
          'lockedReason': 'not_included'
        },
      ],
    },
    'GET /api/user-batch/weekly-graph': {
      'config': {
        'milestones': [
          {'label': 'Website', 'reached': true},
          {'label': 'First sale', 'reached': false},
        ]
      },
      'summary': {'total': 3, 'completed': 1},
      'revenue': {'totalToDate': 200000},
      'weeks': [
        for (var i = 1; i <= 12; i++)
          {
            'weekNumber': i,
            'label': 'W$i',
            'progressLevel': i == 1 ? 1 : null,
            'total': 1,
            'completed': i == 1 ? 1 : 0,
            'activities': [
              {
                'title': 'Task $i',
                'status': i == 1 ? 'completed' : 'not_started',
                'level': i == 1 ? 1 : 2
              }
            ],
          }
      ],
    },
    'GET /api/user-batch': {
      'processes': [
        {'id': 'p', 'title': 'Launch store'}
      ],
      'programTasks': [
        {'id': 't', 'processId': 'p', 'stagePosition': 1}
      ],
      'mySubmissions': <Object>[],
    },
    'GET /api/user/dashboard/continue-learning': [
      {
        'type': 'course',
        'id': 'c1',
        'lessonId': 'l2',
        'title': 'Shopify Basics',
        'lastLessonTitle': 'Add products',
        'episodeOrder': 2,
        'episodeCount': 3,
        'progressPercent': 33,
        'durationDisplay': '45m',
      }
    ],
    'GET /api/user/courses': [
      {'id': 'c1', 'title': 'Shopify Basics', 'hasAccess': true}
    ],
    'GET /api/user/enrollments': <Object>[],
    'GET /api/user/courses/c1': {
      'sections': [
        {'id': 's1', 'title': 'Setup', 'sortOrder': 0}
      ],
      'lessons': [
        {'id': 'l1', 'sectionId': 's1'},
        {'id': 'l2', 'sectionId': 's1'},
      ],
    },
    'GET /api/user/enrollments/c1/progress': [
      {'lessonId': 'l1', 'completed': true}
    ],
    'GET /api/user/courses/c1/lifelines': {'remaining': 3},
    'GET /api/user/activity/history': {
      'today': '2026-12-30',
      'trackedFrom': '2026-12-20',
      'rangeStart': '2026-12-01',
      'totalMinutes': 95,
      'averageDailyMinutes': 9,
      'activeDays': 2,
      'trackedDays': 11,
      'days': [
        {'date': '2026-12-30', 'activeMinutes': 35},
        {'date': '2026-12-21', 'activeMinutes': 60},
      ],
    },
  };
}

Future<FakeApi> _open(WidgetTester tester, Widget page,
    {Map<String, Object?> change = const {},
    Brightness brightness = Brightness.dark,
    double width = 360,
    double textScale = 1}) async {
  tester.view.physicalSize = Size(width, 5200);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final api = FakeApi({..._answers(), ...change});
  await tester.pumpWidget(ProviderScope(
    overrides: [
      dioProvider.overrideWithValue(api.dio),
      navConfigNotifierProvider.overrideWith(_Nav.new),
      socketNotifierProvider.overrideWith(_Socket.new),
    ],
    child: MaterialApp(
      theme: brightness == Brightness.dark
          ? buildDarkTheme(TbtTheme.defaults)
          : buildLightTheme(TbtTheme.defaults),
      builder: (c, child) => MediaQuery(
          data: MediaQuery.of(c)
              .copyWith(textScaler: TextScaler.linear(textScale)),
          child: child!),
      home: page,
    ),
  ));
  await _settle(tester);
  return api;
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 8; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

Widget _sheet(Widget child) =>
    Scaffold(body: SingleChildScrollView(child: child));

void main() {
  testWidgets('shows every dashboard of the web page', (tester) async {
    await _open(tester, const MentorshipScreen());
    for (final text in [
      'Learning Roadmap',
      'Growth Program',
      'Weekly Report Submitted',
      'Daily Time Spent',
      '1.5 hrs',
      '+50% vs goal',
      'Support Delivered',
      '6 Calls',
      '₹2,00,000',
      'Organic Growth',
      '+50%',
      'Expert Support Calls',
      '6/18 Completed',
      '12 Quota Remaining',
      '3 free · Book Call',
      'Not in your plan',
      'Customer Journey',
      '18 Left',
      'All Done',
      'Day 49',
      '#2nd 🏆',
      'Weekly Activity Graph',
      'Your Revenue Stats',
      'Highly Profitable',
      'Weekly Revenue & Order Trajectory',
      'Social Media Organic Growth',
      'Target Pace: 57%',
      '4/7',
      'Launch store',
      'Now Learning',
      'Add products',
      'View all courses',
    ]) {
      expect(find.textContaining(text), findsWidgets, reason: text);
    }
    expect(find.byIcon(Icons.favorite), findsNWidgets(3));
    expect(tester.takeException(), isNull);
  });

  for (final (name, b, width, scale) in [
    ('small phone, large text', Brightness.dark, 320.0, 1.4),
    ('light theme', Brightness.light, 411.0, 1.0),
    ('tablet', Brightness.light, 820.0, 1.0),
  ]) {
    testWidgets('fits: $name', (tester) async {
      await _open(tester, const MentorshipScreen(),
          brightness: b, width: width, textScale: scale);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('one failing section leaves the others and can be retried',
      (tester) async {
    final api = await _open(tester, const MentorshipScreen(), change: {
      'GET /api/user/mentorship/social': (500, 'boom'),
      'GET /api/user-batch/weekly-graph': null,
    });
    expect(find.text("Couldn't load your social media numbers."), findsOneWidget);
    expect(find.text('Weekly Activity Graph'), findsNothing,
        reason: 'not in a batch');
    expect(find.text('1.5 hrs'), findsOneWidget);
    api.answers['GET /api/user/mentorship/social'] = {'totalFollowers': 7};
    await tester.tap(find.text('Retry'));
    await _settle(tester);
    expect(find.text('7'), findsOneWidget);
  });

  testWidgets('a new member sees blanks, not made-up numbers', (tester) async {
    await _open(tester, const MentorshipScreen(), change: {
      'GET /api/user/mentorship/revenue': null,
      'GET /api/user/mentorship/revenue/history': {
        'currentWeek': {'weekNumber': 52, 'year': 2026},
        'weeks': <Object>[],
      },
      'GET /api/user/mentorship/social': null,
      'GET /api/user/dashboard/continue-learning': <Object>[],
      'GET /api/user/courses': <Object>[],
    });
    expect(find.textContaining('No revenue numbers saved'), findsOneWidget);
    expect(find.text('No revenue saved for this period yet'), findsOneWidget);
    expect(find.text('Learning Roadmap'), findsNothing);
    expect(find.text('Now Learning'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('graph marker opens its details; chart changes period',
      (tester) async {
    await _open(tester, const MentorshipScreen());
    await tester.tap(find.bySemanticsLabel(RegExp('^W1, Website')));
    await tester.pump();
    expect(find.textContaining('Task 1 · Completed'), findsOneWidget);
    expect(find.textContaining('PEAK WEEK'), findsOneWidget);
    await tester.tap(find.text('Daily'));
    await _settle(tester);
    expect(find.textContaining('PEAK DAY · Wed 23 Dec'), findsOneWidget);
  });

  testWidgets('daily time history filters by dates', (tester) async {
    await _open(tester, _sheet(const DailyTimeHistory()));
    expect(find.text('1 hr 35 min'), findsOneWidget);
    expect(find.textContaining('2 days'), findsOneWidget);
    expect(find.textContaining('tracking started on 20 Dec 2026'), findsOneWidget);
    await tester.tap(find.text('Last 7 days'));
    await tester.pump();
    expect(find.textContaining('1 day ·'), findsOneWidget);
    expect(find.text('21 Dec 2026'), findsNothing);
  });

  group('support call booking', () {
    final start = DateTime.now().toUtc().add(const Duration(days: 2));
    Map<String, Object?> view(
            {int remaining = 2, Object? booking, int? cost, int balance = 0}) =>
        {
          'quota': {
            'allocated': 3,
            'used': 1,
            'remaining': remaining,
            'included': 3
          },
          'coin': {'cost': cost, 'balance': balance},
          'sessions': [
            {
              'id': 's1',
              'title': 'Sales review',
              'startsAt': start.toIso8601String(),
              'durationMinutes': 30,
              'capacity': 1,
              'seatsLeft': booking == null ? 1 : 0,
              'hostName': 'Asha',
              'myBooking': booking,
            }
          ],
          'history': <Object>[],
        };
    const page = SupportCallBooking(CallCategory.sales);

    testWidgets('books the chosen time as it was shown', (tester) async {
      final api = await _open(tester, _sheet(page), change: {
        _calls: view(),
        'POST /api/user/support-calls/sessions/s1/book': {'id': 'b1'},
      });
      expect(find.text('Choose a time to book'), findsOneWidget);
      await tester.tap(find.textContaining('Sales review'));
      await tester.pump();
      await tester.tap(find.textContaining(RegExp('^Book ')));
      await _settle(tester);
      expect(api.sent['POST /api/user/support-calls/sessions/s1/book'],
          {'expectedStartsAt': start.toIso8601String()});
      expect(find.textContaining('Call booked for'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets("shows the server's reason when a slot is gone", (tester) async {
      await _open(tester, _sheet(page), change: {
        _calls: view(),
        'POST /api/user/support-calls/sessions/s1/book': (
          400,
          'This time was just taken'
        ),
      });
      await tester.tap(find.textContaining('Sales review'));
      await tester.pump();
      await tester.tap(find.textContaining(RegExp('^Book ')));
      await _settle(tester);
      expect(find.text('This time was just taken'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('coins are spent only after a yes', (tester) async {
      const buy = 'POST /api/user/support-calls/buy';
      final api = await _open(tester, _sheet(page), change: {
        _calls: view(remaining: 0, cost: 50, balance: 80),
        buy: {'purchased': 1},
      });
      await tester.tap(find.textContaining('Unlock 1 extra call'));
      await _settle(tester);
      expect(api.sent.containsKey(buy), isFalse);
      await tester.tap(find.text('Spend 50 coins'));
      await _settle(tester);
      expect(api.sent[buy], {
        'category': 'sales_support',
        'quantity': 1,
        'expectedCoinCostEach': 50
      });
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('a booking can be cancelled, and joined only when open',
        (tester) async {
      const cancel = 'POST /api/user/support-calls/bookings/b1/cancel';
      final api = await _open(tester, _sheet(page), change: {
        _calls: view(remaining: 1, booking: {
          'id': 'b1',
          'status': 'booked',
          'canCancel': true,
          'canJoin': false,
          'joinMessage': 'Opens 10 minutes before',
        }),
        cancel: {'coinsRefunded': 0},
      });
      expect(find.text('Opens 10 minutes before'), findsOneWidget);
      final join = tester.widget<FilledButton>(find.ancestor(
          of: find.text('Join'),
          matching: find.bySubtype<FilledButton>()));
      expect(join.onPressed, isNull);
      await tester.tap(find.text('Cancel call'));
      await _settle(tester);
      await tester.tap(find.text('Yes, cancel'));
      await _settle(tester);
      expect(api.sent.containsKey(cancel), isTrue);
      expect(find.textContaining('back in your quota'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });
  });
}
