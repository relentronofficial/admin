import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/core/exceptions/app_exception.dart';
import 'package:tbt_app/features/courses/data/course_reports_service.dart';
import 'package:tbt_app/features/courses/presentation/course_weekly_report_screen.dart';

import 'fake_api.dart';

const _form = {
  'week': 3,
  'totalWeeks': 18,
  'version': 2,
  'submitted': false,
  'answers': <String, Object>{},
  'questions': [
    {'id': 'a', 'question': 'What did you finish?', 'help': '', 'type': 'long_text', 'required': true, 'options': <String>[]},
    {'id': 'b', 'question': 'How was the week?', 'help': '1 is poor', 'type': 'rating', 'required': true, 'options': <String>[]},
    {'id': 'c', 'question': 'Channels used', 'help': '', 'type': 'multi_choice', 'required': false, 'options': ['Instagram', 'Facebook']},
  ],
};

FakeApi _api({Object? form, bool locked = false, Object? post = const {'feedbackId': 'f1'}}) => FakeApi({
      'GET /api/course-reports/weekly-form': form,
      'GET /api/course-reports/weekly-status': {
        'required': true, 'submittedThisWeek': false, 'showReminder': false, 'locked': locked, //
      },
      'GET /api/course-reports/mine': [
        {'weekNumber': 2, 'progressPercentage': 40, 'completedLessons': 4, 'totalLessons': 10, 'remarks': 'Keep going', 'status': 'sent'},
      ],
      'GET /api/course-reports/feedback/mine': [
        {'id': 'x', 'weekNumber': 2, 'feedback': 'Built my page', 'remarks': null, 'status': 'reviewed'},
      ],
      'POST /api/course-reports/feedback': post,
      'POST /api/course-reports/weekly-answers': post,
    });

Future<void> _open(WidgetTester tester, FakeApi api) async {
  tester.view.physicalSize = const Size(400, 1600);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(
    overrides: [
      courseReportsServiceProvider.overrideWithValue(CourseReportsService(api.dio)),
    ],
    child: MaterialApp(
      theme: ThemeData.dark(),
      home: const CourseWeeklyReportScreen(courseId: 'c1', courseTitle: 'Shopify Course'),
    ),
  ));
  await tester.pumpAndSettle();
}

FilledButton _submitButton(WidgetTester tester) =>
    tester.widget(find.widgetWithText(FilledButton, 'Submit Report'));

void main() {
  test('reads the server fields and asks for the right course', () async {
    final api = _api();
    final service = CourseReportsService(api.dio);
    final report = (await service.getLatestReport('c1'))!;
    expect((report.weekNumber, report.completionPercent, report.lessonsCompleted, report.totalLessons, report.adminRemarks),
        (2, 40.0, 4, 10, 'Keep going'));
    expect(api.queries['GET /api/course-reports/mine'], {'courseId': 'c1'});
    expect((await service.getSubmitted('c1')).single.reviewed, isTrue);
    expect(await service.getForm(), isNull);
  });

  testWidgets('free-text week: sends what the server accepts', (tester) async {
    final api = _api();
    await _open(tester, api);
    expect(find.text('4 of 10 lessons complete'), findsOneWidget);
    expect(_submitButton(tester).onPressed, isNull);

    await tester.enterText(find.byType(TextField).first, '  Got 3 orders ');
    await tester.pump();
    await tester.tap(find.text('Submit Report'));
    await tester.pumpAndSettle();
    expect(api.sent['POST /api/course-reports/feedback'],
        {'courseId': 'c1', 'feedback': 'Got 3 orders'});
    expect(find.text('Weekly report submitted!'), findsOneWidget);
  });

  testWidgets('question week: needs the required answers, then sends them', (tester) async {
    final api = _api(form: _form, locked: true);
    await _open(tester, api);
    expect(find.text('Week 3 of 18'), findsOneWidget);
    expect(find.textContaining('Course videos are locked'), findsOneWidget);

    await tester.enterText(find.byType(TextFormField).first, 'Product photos');
    await tester.pump();
    expect(_submitButton(tester).onPressed, isNull);
    await tester.tap(find.widgetWithText(ChoiceChip, '8'));
    await tester.tap(find.text('Facebook'));
    await tester.pump();
    await tester.tap(find.text('Submit Report'));
    await tester.pumpAndSettle();
    expect(api.sent['POST /api/course-reports/weekly-answers'], {
      'courseId': 'c1',
      'week': 3,
      'version': 2,
      'answers': {'a': 'Product photos', 'b': '8', 'c': ['Facebook']},
    });
  });

  testWidgets('a refusal shows the reason and keeps what was typed', (tester) async {
    await _open(tester, _api(post: (409, 'The questions were updated.')));
    await tester.enterText(find.byType(TextField).first, 'My week');
    await tester.pump();
    await tester.tap(find.text('Submit Report'));
    await tester.pumpAndSettle();
    expect(find.text('The questions were updated.'), findsOneWidget);
    expect(find.text('My week'), findsOneWidget);
  });

  test('a lost answer is an app error, not a silent empty report', () {
    final service = CourseReportsService(FakeApi({}).dio);
    expect(service.getLatestReport('c1'), throwsA(isA<AppException>()));
  });
}
