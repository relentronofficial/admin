import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/features/mentorship/data/formatting.dart';
import 'package:tbt_app/features/mentorship/data/mentorship_models.dart';
import 'package:tbt_app/features/mentorship/data/revenue_periods.dart';
import 'package:tbt_app/features/mentorship/data/support_calls.dart';
import 'package:tbt_app/features/mentorship/data/weekly_graph.dart';

Json week(int w, int y, {num? rev, num? orders, List<Object?>? daily}) => {
      'weekNumber': w,
      'year': y,
      'revenueGenerated': rev,
      'numberOfOrders': orders,
      'dailyRevenue': daily,
      'dailyOrders': null,
    };

RevenueHistory history(List<Json> weeks, {int week = 53, int year = 2026}) =>
    RevenueHistory.fromJson({
      'currentWeek': {'weekNumber': week, 'year': year},
      'weeks': weeks,
    });

void main() {
  group('wording', () {
    test('Indian grouping, growth and minutes', () {
      expect(inr(1234567.5), '₹12,34,567.5');
      expect(inr(999), '₹999');
      expect(inr(100000), '₹1,00,000');
      expect(grouped(-1500), '-1,500');
      expect(growthPct(150, 100), 50);
      expect(growthPct(150, 0), isNull);
      expect(growthPct(null, 100), isNull);
      expect(signedPct(-12.5), '-12.5%');
      expect([1, 2, 3, 11, 12, 21, 112].map(ordinal),
          ['1st', '2nd', '3rd', '11th', '12th', '21st', '112th']);
      expect([0, 60, 85, 125].map(minutesText),
          ['0 min', '1 hr', '1 hr 25 min', '2 hrs 5 min']);
    });

    test('call times read in India time whatever the phone uses', () {
      final t = DateTime.parse('2026-12-30T19:30:00.000Z');
      expect(istDay(t), '2026-12-31');
      expect(istTime(t), '1:00 am');
      expect(istShortDate(t), 'Thu, 31 Dec');
    });
  });

  group('revenue periods', () {
    test('ISO weeks around the new year', () {
      expect(isoWeekOf(DateTime.utc(2027, 1, 1)), (week: 53, year: 2026));
      expect(isoWeekOf(DateTime.utc(2024, 12, 30)), (week: 1, year: 2025));
      expect(isoWeekMonday(2026, 53), DateTime.utc(2026, 12, 28));
    });

    test('a week split over two months puts each day in its own month', () {
      // Week 49 of 2026: Mon 30 Nov – Sun 6 Dec.
      final h = history([
        week(49, 2026, rev: 999, daily: ['100', 200, null, null, null, null, 50])
      ]);
      final m = {
        for (final p in periodPoints(ChartPeriod.monthly, h)) p.tip: p.revenue
      };
      expect(m['Nov 2026'], 100);
      expect(m['Dec 2026'], 250);
      expect(h.total, 350, reason: 'days win over the week total');
    });

    test('a week without daily values counts on its Thursday', () {
      final h = history([week(49, 2026, rev: 700)]);
      final m = periodPoints(ChartPeriod.monthly, h)
          .firstWhere((p) => p.tip == 'Dec 2026');
      expect(m.revenue, 700);
    });

    test('empty weeks stay blank instead of zero', () {
      final p = periodPoints(ChartPeriod.overall,
          history([week(50, 2026, rev: 10), week(52, 2026, rev: 30)]));
      expect(p.map((e) => e.label), ['W50', 'W51', 'W52', 'W53']);
      expect(p.map((e) => e.revenue), [10, null, 30, null]);
      expect(periodPoints(ChartPeriod.weekly, history([])).length, 12);
      expect(periodPoints(ChartPeriod.overall, history([])), isEmpty);
      expect(history([]).total, isNull);
    });
  });

  group('weekly graph', () {
    final g = WeeklyGraph.fromJson({
      'config': {
        'milestones': [
          {'label': 'Website', 'reached': true},
          {
            'label': '₹1 lakh',
            'reached': true,
            'reachedBy': 'revenue',
            'reachedWeek': 3
          },
          {'label': '₹5 lakh', 'reached': false},
        ]
      },
      'weeks': [
        {
          'weekNumber': 1,
          'label': 'W1',
          'progressLevel': 1,
          'activities': [
            {'title': 'Build site', 'status': 'completed', 'level': 1},
            {'title': 'Ads', 'status': 'submitted', 'level': 2},
          ]
        },
        {'weekNumber': 2, 'label': 'W2', 'progressLevel': 0.5},
        {'weekNumber': 3, 'label': 'W3', 'progressLevel': 2.4},
        {
          'weekNumber': 4,
          'label': 'W4',
          'progressLevel': null,
          'activities': [
            {'title': 'Scale', 'status': 'not_started', 'level': 3}
          ]
        },
      ],
    });

    test('the line only rises, and only on confirmed progress', () {
      expect(g.line.map((p) => (p.weekIndex, p.level)), [(0, 1.0), (2, 2.4)]);
    });

    test('unapproved activities are marked but never counted', () {
      expect(g.planned.map((p) => (p.weekIndex, p.level, p.kind)), [
        (0, 2.0, MarkerKind.awaiting),
        (3, 3.0, MarkerKind.planned),
      ]);
      expect(g.statusOf(g.planned.first), contains('not counted yet'));
      expect(g.statusOf(g.line.last), 'From your reported revenue');
      expect(g.milestoneAt(2.4)!.label, '₹1 lakh');
      expect(g.milestoneAt(0), isNull);
    });
  });

  group('support calls', () {
    final now = DateTime.parse('2026-12-30T06:00:00Z');
    Json slot(String id, String at,
            {String? host, int seats = 1, Json? booking}) =>
        {
          'id': id,
          'title': 'Call',
          'startsAt': at,
          'durationMinutes': 30,
          'capacity': 1,
          'seatsLeft': seats,
          'hostName': host,
          'myBooking': booking,
        };
    CallsView view(List<Json> s, {Json? quota}) => CallsView.fromJson({
          'quota': quota ?? {'allocated': 3, 'used': 1, 'remaining': 2},
          'sessions': s,
        });

    test('only free future slots can be picked', () {
      final v = view([
        slot('full', '2026-12-31T05:00:00Z', host: 'Asha', seats: 0),
        slot('past', '2026-12-30T05:00:00Z', host: 'Asha'),
        slot('mine', '2026-12-31T06:00:00Z',
            host: 'Bala', booking: {'id': 'b1', 'status': 'booked'}),
        // 19:00 UTC is already the next day in India.
        slot('free', '2026-12-31T19:00:00Z', host: 'Bala'),
      ]);
      expect(v.hosts(now).map((h) => (h.name, h.openSlots)),
          [('Bala', 1), ('Asha', 0)]);
      expect(v.openDays('bala', now), ['2027-01-01']);
      expect(v.mine.single.id, 'mine');
      expect(v.canBook, isTrue);
    });

    test('a call unlocked with coins does not make the plan include it', () {
      expect(
          view([], quota: {'allocated': 1, 'remaining': 1, 'included': 0})
              .canBook,
          isFalse);
    });

    test('card hints follow the server', () {
      CallCard card(String action, {String? why, int? cost}) =>
          CallCard.fromJson({
            'quota': {'remaining': 2},
            'action': action,
            'lockedReason': why,
            'coinCost': cost,
          });
      expect(card('book').hint, '2 free · Book Call');
      expect(card('locked', why: 'not_included').notIncluded, isTrue);
      expect(card('unlock_with_coins', cost: 50).hint, '50 coins · Extra Call');
      expect(card('locked', why: 'quota_exhausted').hint,
          contains('Limit reached'));
    });
  });

  group('course choice', () {
    NowLearning watching(String id, {bool done = false}) =>
        NowLearning.fromJson({'type': 'course', 'id': id, 'isCompleted': done});
    const program = {
      'personalizationState': 'program',
      'allowedModules': ['Product'],
    };
    final courses = [
      {'id': 'x', 'title': 'Other', 'module': 'Service', 'hasAccess': true},
      {'id': 'a', 'title': 'A', 'module': 'Product', 'hasAccess': false},
      {'id': 'b', 'title': 'B', 'module': 'Product', 'hasAccess': true},
    ];

    test('title is the first open course of the program', () {
      final f = MentorshipFocus.pick(
          courses: courses,
          meta: program,
          learning: [watching('x'), watching('b', done: true), watching('a')],
          enrollments: []);
      expect((f.title, f.roadmapCourseId, f.courseId), ('B', 'a', 'a'));
    });

    test('nothing started: no roadmap, hearts follow the program course', () {
      final f = MentorshipFocus.pick(
          courses: courses, meta: program, learning: [], enrollments: []);
      expect((f.roadmapCourseId, f.courseId), (null, 'b'));
    });
  });

  test('roadmap levels open one after another', () {
    final levels = RoadmapLevel.build({
      'sections': [
        {'id': 's2', 'title': 'Two', 'sortOrder': 2},
        {'id': 's1', 'title': 'One', 'sortOrder': 1},
        {'id': 's3', 'title': 'Empty', 'sortOrder': 3},
      ],
      'lessons': [
        {'id': 'l1', 'sectionId': 's1'},
        {'id': 'l2', 'sectionId': 's2'},
        {'id': 'l3', 'sectionId': 's2'},
        {'id': 'l4', 'sectionId': null},
      ],
    }, {'l1', 'l2'});
    expect(levels.map((l) => (l.title, l.state, l.lessonId)), [
      ('One', 'completed', 'l1'),
      ('Two', 'current', 'l3'),
      ('Empty', 'locked', null),
      ('General', 'locked', null),
    ]);
  });

  test('process cards: locked, active and completed', () {
    final cards = ProcessCard.fromBatch({
      'processes': [
        {'id': 'p1', 'title': 'Done'},
        {'id': 'p2', 'title': 'Doing'},
        {'id': 'p3', 'title': 'Later'},
      ],
      'programTasks': [
        {'id': 't1', 'processId': 'p1', 'stagePosition': 1},
        {'id': 't2', 'processId': 'p2', 'stagePosition': 1},
        {'id': 't3', 'processId': 'p3', 'stagePosition': 1, 'stageLocked': true},
      ],
      'mySubmissions': [
        {'taskId': 't1', 'status': 'approved'},
        {'taskId': 't2', 'status': 'pending'},
      ],
    });
    expect(cards.map((c) => c.state), ['completed', 'active', 'locked']);
  });
}
