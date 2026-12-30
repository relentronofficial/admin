import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api.dart';
import '../../../shared/api/dio_client.dart';
import '../../../shared/api/dio_provider.dart';

// ── Models ────────────────────────────────────────────────────────────────────

/// The progress report the team sends the member for one course and week.
class CourseWeeklyReport {
  const CourseWeeklyReport({
    required this.weekNumber,
    required this.completionPercent,
    required this.lessonsCompleted,
    required this.totalLessons,
    this.adminRemarks,
  });

  final int weekNumber;
  final double completionPercent;
  final int lessonsCompleted;
  final int totalLessons;
  final String? adminRemarks;

  factory CourseWeeklyReport.fromJson(Map<String, dynamic> j) =>
      CourseWeeklyReport(
        weekNumber: (j['weekNumber'] as num?)?.toInt() ?? 0,
        completionPercent: (j['progressPercentage'] as num?)?.toDouble() ?? 0,
        lessonsCompleted: (j['completedLessons'] as num?)?.toInt() ?? 0,
        totalLessons: (j['totalLessons'] as num?)?.toInt() ?? 0,
        adminRemarks: j['remarks'] as String?,
      );
}

/// A weekly report the member submitted earlier.
class SubmittedWeeklyReport {
  const SubmittedWeeklyReport({
    required this.weekNumber,
    required this.feedback,
    this.remarks,
    this.reviewed = false,
  });

  final int weekNumber;
  final String feedback;
  final String? remarks;
  final bool reviewed;

  factory SubmittedWeeklyReport.fromJson(Map<String, dynamic> j) =>
      SubmittedWeeklyReport(
        weekNumber: (j['weekNumber'] as num?)?.toInt() ?? 0,
        feedback: j['feedback'] as String? ?? '',
        remarks: j['remarks'] as String?,
        reviewed: j['status'] == 'reviewed',
      );
}

/// Whether this week's report is due, and whether videos are locked until it
/// is in. One report a week covers every course.
class WeeklyReportStatus {
  const WeeklyReportStatus({
    this.required = false,
    this.submittedThisWeek = false,
    this.showReminder = false,
    this.locked = false,
  });

  final bool required;
  final bool submittedThisWeek;
  final bool showReminder;
  final bool locked;

  factory WeeklyReportStatus.fromJson(Map<String, dynamic> j) =>
      WeeklyReportStatus(
        required: j['required'] == true,
        submittedThisWeek: j['submittedThisWeek'] == true,
        showReminder: j['showReminder'] == true,
        locked: j['locked'] == true,
      );
}

class WeeklyQuestion {
  const WeeklyQuestion({
    required this.id,
    required this.question,
    required this.type,
    this.help = '',
    this.required = false,
    this.options = const [],
  });

  final String id;
  final String question;
  final String help;

  /// short_text | long_text | number | rating | yes_no | single_choice |
  /// multi_choice | date
  final String type;
  final bool required;
  final List<String> options;

  factory WeeklyQuestion.fromJson(Map<String, dynamic> j) => WeeklyQuestion(
        id: j['id'] as String,
        question: j['question'] as String? ?? '',
        help: j['help'] as String? ?? '',
        type: j['type'] as String? ?? 'short_text',
        required: j['required'] == true,
        options: [
          for (final o in (j['options'] as List? ?? const [])) o.toString(),
        ],
      );
}

/// The questions an admin wrote for this week. No form means free text.
class WeeklyReportForm {
  const WeeklyReportForm({
    required this.week,
    required this.totalWeeks,
    required this.version,
    required this.questions,
    this.submitted = false,
    this.answers = const {},
  });

  final int week;
  final int totalWeeks;
  final int version;
  final List<WeeklyQuestion> questions;
  final bool submitted;

  /// Question id → String, num or List<String>.
  final Map<String, Object> answers;

  factory WeeklyReportForm.fromJson(Map<String, dynamic> j) => WeeklyReportForm(
        week: (j['week'] as num).toInt(),
        totalWeeks: (j['totalWeeks'] as num?)?.toInt() ?? 18,
        version: (j['version'] as num).toInt(),
        questions: [
          for (final q in (j['questions'] as List? ?? const []))
            WeeklyQuestion.fromJson((q as Map).cast<String, dynamic>()),
        ],
        submitted: j['submitted'] == true,
        answers: {
          for (final e in (j['answers'] as Map? ?? const {}).entries)
            if (e.value is List)
              e.key as String: [for (final v in e.value as List) v.toString()]
            else if (e.value != null)
              e.key as String: e.value as Object,
        },
      );
}

bool isBlankAnswer(Object? v) =>
    v == null ||
    (v is String && v.trim().isEmpty) ||
    (v is List && v.isEmpty);

/// Every required question answered, and at least one answer in all.
bool canSubmitAnswers(WeeklyReportForm form, Map<String, Object> answers) =>
    form.questions.every((q) => !q.required || !isBlankAnswer(answers[q.id])) &&
    form.questions.any((q) => !isBlankAnswer(answers[q.id]));

// ── Service ───────────────────────────────────────────────────────────────────

class CourseReportsService {
  const CourseReportsService(this._dio);

  final Dio _dio;

  /// The newest report sent to the member for this course, or null.
  Future<CourseWeeklyReport?> getLatestReport(String courseId) async {
    final rows = await _list(kCourseReports, courseId);
    return rows.isEmpty ? null : CourseWeeklyReport.fromJson(rows.first);
  }

  /// Reports the member submitted for this course, newest first.
  Future<List<SubmittedWeeklyReport>> getSubmitted(String courseId) async => [
        for (final r in await _list(kCourseFeedbackHistory, courseId))
          SubmittedWeeklyReport.fromJson(r),
      ];

  Future<WeeklyReportStatus> getStatus() async {
    final data = await _data(() => _dio.get<dynamic>(kWeeklyReportStatus));
    return data is Map
        ? WeeklyReportStatus.fromJson(data.cast<String, dynamic>())
        : const WeeklyReportStatus();
  }

  /// This week's questions, or null when the member writes a free-text report.
  Future<WeeklyReportForm?> getForm() async {
    final data = await _data(() => _dio.get<dynamic>(kWeeklyReportForm));
    return data is Map
        ? WeeklyReportForm.fromJson(data.cast<String, dynamic>())
        : null;
  }

  Future<void> submitText({
    required String courseId,
    required String feedback,
    String? remarks,
  }) =>
      _data(() => _dio.post<dynamic>(kCourseSubmitFeedback, data: {
            'courseId': courseId,
            'feedback': feedback.trim(),
            if (remarks != null && remarks.trim().isNotEmpty)
              'remarks': remarks.trim(),
          }));

  Future<void> submitAnswers({
    required String courseId,
    required WeeklyReportForm form,
    required Map<String, Object> answers,
  }) =>
      _data(() => _dio.post<dynamic>(kWeeklyReportAnswers, data: {
            'courseId': courseId,
            'week': form.week,
            'version': form.version,
            'answers': {
              for (final q in form.questions)
                if (!isBlankAnswer(answers[q.id])) q.id: answers[q.id],
            },
          }));

  Future<List<Map<String, dynamic>>> _list(String path, String courseId) async {
    final data = await _data(() =>
        _dio.get<dynamic>(path, queryParameters: {'courseId': courseId}));
    return [
      for (final r in (data is List ? data : const []))
        (r as Map).cast<String, dynamic>(),
    ];
  }

  Future<dynamic> _data(Future<Response<dynamic>> Function() call) async {
    try {
      final body = (await call()).data;
      return body is Map ? body['data'] : null;
    } on DioException catch (e) {
      throw mapDioError(e);
    }
  }
}

// ── Provider ──────────────────────────────────────────────────────────────────

final courseReportsServiceProvider = Provider<CourseReportsService>(
  (ref) => CourseReportsService(ref.watch(dioProvider)),
);
