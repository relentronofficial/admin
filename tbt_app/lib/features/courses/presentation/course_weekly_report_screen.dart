import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/exceptions/app_exception.dart';
import '../../../shared/theme/theme_tokens.dart';
import '../data/course_reports_service.dart';
import '../providers/courses_provider.dart';
import 'widgets/weekly_question_field.dart';

/// The member's weekly report: this week's form (admin questions, or free
/// text), the latest progress report from the team, and earlier submissions.
///
/// Pops with `true` after a report is submitted from a locked video.
class CourseWeeklyReportScreen extends ConsumerWidget {
  const CourseWeeklyReportScreen({
    super.key,
    required this.courseId,
    required this.courseTitle,
  });

  final String courseId;
  final String courseTitle;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.tokens;
    final report = ref.watch(courseWeeklyReportProvider(courseId)).valueOrNull;
    final status = ref.watch(weeklyReportStatusProvider).valueOrNull;

    return Scaffold(
      backgroundColor: t.bgPage,
      appBar: AppBar(
        backgroundColor: t.bgSurface,
        elevation: 0,
        scrolledUnderElevation: 0,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Weekly Report',
              style: TextStyle(
                fontFamily: 'Rajdhani',
                fontSize: 17,
                fontWeight: FontWeight.w700,
                letterSpacing: 1,
                color: t.textPrimary,
              ),
            ),
            if (courseTitle.isNotEmpty)
              Text(
                courseTitle,
                style: TextStyle(fontSize: 11, color: t.textSecondary),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
          ],
        ),
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (status != null && (status.locked || status.showReminder)) ...[
                WeeklyReportNotice(locked: status.locked),
                const SizedBox(height: 16),
              ],
              _Card(child: _ReportForm(courseId: courseId, wasLocked: status?.locked ?? false)),
              const SizedBox(height: 16),
              if (report != null) ...[
                _ProgressCard(report: report),
                const SizedBox(height: 16),
              ],
              _History(courseId: courseId),
              const SizedBox(height: 24),
            ],
          ),
        ),
      ),
    );
  }
}

/// "Due by Saturday" or "videos are locked", in the web app's words.
class WeeklyReportNotice extends StatelessWidget {
  const WeeklyReportNotice({super.key, required this.locked, this.onTap});

  final bool locked;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final color = locked
        ? Theme.of(context).colorScheme.error
        : Theme.of(context).colorScheme.primary;
    return Material(
      color: color.withValues(alpha: 0.12),
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(
            children: [
              Icon(locked ? Icons.lock_outline : Icons.schedule, color: color, size: 20),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  locked
                      ? 'Course videos are locked until you submit your weekly report. Submit it now to keep learning.'
                      : 'Your weekly report is due by Saturday 6:00 PM. Course videos lock after that until it is in.',
                  style: TextStyle(
                    color: context.tokens.textPrimary,
                    fontSize: 13,
                    height: 1.4,
                  ),
                ),
              ),
              if (onTap != null)
                Icon(Icons.chevron_right, color: context.tokens.textMuted, size: 20),
            ],
          ),
        ),
      ),
    );
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: context.tokens.bgSurface,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: context.tokens.borderCard),
        ),
        child: child,
      );
}

class _Heading extends StatelessWidget {
  const _Heading(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Text(
        text,
        style: TextStyle(
          fontFamily: 'Rajdhani',
          fontSize: 15,
          fontWeight: FontWeight.w700,
          letterSpacing: 0.5,
          color: context.tokens.textPrimary,
        ),
      );
}

// ── This week's report ────────────────────────────────────────────────────────

class _ReportForm extends ConsumerStatefulWidget {
  const _ReportForm({required this.courseId, required this.wasLocked});

  final String courseId;
  final bool wasLocked;

  @override
  ConsumerState<_ReportForm> createState() => _ReportFormState();
}

class _ReportFormState extends ConsumerState<_ReportForm> {
  final _feedback = TextEditingController();
  final _remarks = TextEditingController();

  /// The member's changes over the answers already on the server.
  final Map<String, Object> _edits = {};
  bool _submitting = false;

  @override
  void dispose() {
    _feedback.dispose();
    _remarks.dispose();
    super.dispose();
  }

  Future<void> _submit(WeeklyReportForm? form) async {
    setState(() => _submitting = true);
    final messenger = ScaffoldMessenger.of(context);
    final service = ref.read(courseReportsServiceProvider);
    try {
      if (form == null) {
        await service.submitText(
          courseId: widget.courseId,
          feedback: _feedback.text,
          remarks: _remarks.text,
        );
      } else {
        await service.submitAnswers(
          courseId: widget.courseId,
          form: form,
          answers: {...form.answers, ..._edits},
        );
      }
      if (!mounted) return;
      messenger.showSnackBar(
        const SnackBar(content: Text('Weekly report submitted!')),
      );
      _feedback.clear();
      _remarks.clear();
      _edits.clear();
      ref.invalidate(weeklyReportStatusProvider);
      ref.invalidate(weeklyReportFormProvider);
      ref.invalidate(courseFeedbackHistoryProvider(widget.courseId));
      ref.invalidate(courseDetailProvider(widget.courseId));
      // Videos were locked: go straight back to them.
      if (widget.wasLocked) Navigator.of(context).maybePop(true);
    } catch (e) {
      if (!mounted) return;
      // The week may have moved on, or an admin changed the questions.
      ref.invalidate(weeklyReportFormProvider);
      messenger.showSnackBar(SnackBar(
        content: Text(e is AppException
            ? e.message
            : 'Failed to submit report. Please try again.'),
      ));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return ref.watch(weeklyReportFormProvider).when(
          // Keep the fields (and what was typed) on screen while refreshing.
          skipLoadingOnRefresh: true,
          loading: () => const Padding(
            padding: EdgeInsets.all(24),
            child: Center(child: CircularProgressIndicator(strokeWidth: 2)),
          ),
          error: (_, __) => Column(
            children: [
              Text(
                "Couldn't load this week's report form.",
                style: TextStyle(color: context.tokens.textSecondary),
              ),
              TextButton(
                onPressed: () => ref.invalidate(weeklyReportFormProvider),
                child: const Text('Try again'),
              ),
            ],
          ),
          data: (form) => Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _Heading(form == null
                  ? 'This week\'s report'
                  : 'Week ${form.week} of ${form.totalWeeks}'),
              const SizedBox(height: 12),
              ...form == null ? _freeText() : _questions(form),
              const SizedBox(height: 4),
              FilledButton(
                onPressed: _submitting || !_canSubmit(form)
                    ? null
                    : () => _submit(form),
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(48),
                ),
                child: Text(_submitting ? 'Submitting…' : 'Submit Report'),
              ),
            ],
          ),
        );
  }

  bool _canSubmit(WeeklyReportForm? form) => form == null
      ? _feedback.text.trim().isNotEmpty
      : canSubmitAnswers(form, {...form.answers, ..._edits});

  List<Widget> _freeText() => [
        const FormFieldLabel('Report', required: true),
        TextField(
          controller: _feedback,
          enabled: !_submitting,
          minLines: 5,
          maxLines: 10,
          maxLength: 4000,
          onChanged: (_) => setState(() {}),
          style: TextStyle(color: context.tokens.textPrimary, fontSize: 14),
          decoration: formFieldDecoration(
            context,
            hint: 'Share your weekly progress, challenges, and achievements…',
          ),
        ),
        const SizedBox(height: 16),
        const FormFieldLabel('Additional notes', required: false),
        TextField(
          controller: _remarks,
          enabled: !_submitting,
          minLines: 2,
          maxLines: 5,
          maxLength: 2000,
          style: TextStyle(color: context.tokens.textPrimary, fontSize: 14),
          decoration: formFieldDecoration(
            context,
            hint: 'Any questions or specific help you need…',
          ),
        ),
        const SizedBox(height: 12),
      ];

  List<Widget> _questions(WeeklyReportForm form) => [
        if (form.submitted)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Text(
              'You already submitted this week. You can change your answers.',
              style: TextStyle(color: context.tokens.textSecondary, fontSize: 12),
            ),
          ),
        for (final q in form.questions)
          Padding(
            padding: const EdgeInsets.only(bottom: 18),
            child: WeeklyQuestionField(
              key: ValueKey('${form.version}:${q.id}:${q.type}'),
              question: q,
              value: _edits[q.id] ?? form.answers[q.id],
              enabled: !_submitting,
              onChanged: (v) => setState(() => _edits[q.id] = v),
            ),
          ),
      ];
}

// ── Progress report from the team ─────────────────────────────────────────────

class _ProgressCard extends StatelessWidget {
  const _ProgressCard({required this.report});

  final CourseWeeklyReport report;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return _Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _Heading('Your progress · Week ${report.weekNumber}'),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(
              child: Text(
                '${report.lessonsCompleted} of ${report.totalLessons} lessons complete',
                style: TextStyle(fontSize: 14, color: t.textPrimary),
              ),
            ),
            Text(
              '${report.completionPercent.toStringAsFixed(0)}%',
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: t.textPrimary,
              ),
            ),
          ]),
          const SizedBox(height: 8),
          ClipRRect(
            borderRadius: BorderRadius.circular(3),
            child: LinearProgressIndicator(
              value: (report.completionPercent / 100).clamp(0.0, 1.0),
              minHeight: 6,
              backgroundColor: t.borderCard,
            ),
          ),
          if (report.adminRemarks?.trim().isNotEmpty ?? false) ...[
            const SizedBox(height: 14),
            Text(
              'Note from the team',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: t.textSecondary,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              report.adminRemarks!,
              style: TextStyle(fontSize: 13, height: 1.5, color: t.textPrimary),
            ),
          ],
        ],
      ),
    );
  }
}

// ── Earlier submissions ───────────────────────────────────────────────────────

class _History extends ConsumerWidget {
  const _History({required this.courseId});

  final String courseId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.tokens;
    return _Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const _Heading('Reports you submitted'),
          const SizedBox(height: 8),
          ...ref.watch(courseFeedbackHistoryProvider(courseId)).when(
                loading: () => [const LinearProgressIndicator(minHeight: 2)],
                error: (_, __) => [
                  TextButton(
                    onPressed: () =>
                        ref.invalidate(courseFeedbackHistoryProvider(courseId)),
                    child: const Text("Couldn't load. Try again"),
                  ),
                ],
                data: (items) => items.isEmpty
                    ? [
                        Text(
                          'None yet for this course.',
                          style: TextStyle(fontSize: 13, color: t.textSecondary),
                        ),
                      ]
                    : [
                        for (final r in items)
                          Theme(
                            data: Theme.of(context)
                                .copyWith(dividerColor: Colors.transparent),
                            child: ExpansionTile(
                              tilePadding: EdgeInsets.zero,
                              childrenPadding: const EdgeInsets.only(bottom: 12),
                              expandedCrossAxisAlignment:
                                  CrossAxisAlignment.stretch,
                              title: Text(
                                'Week ${r.weekNumber}',
                                style: TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                  color: t.textPrimary,
                                ),
                              ),
                              subtitle: Text(
                                r.reviewed ? 'Reviewed' : 'Submitted',
                                style: TextStyle(
                                    fontSize: 12, color: t.textSecondary),
                              ),
                              children: [
                                Text(
                                  r.feedback,
                                  style: TextStyle(
                                    fontSize: 13,
                                    height: 1.5,
                                    color: t.textPrimary,
                                  ),
                                ),
                                if (r.remarks?.trim().isNotEmpty ?? false)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 8),
                                    child: Text(
                                      'Notes: ${r.remarks}',
                                      style: TextStyle(
                                          fontSize: 12, color: t.textSecondary),
                                    ),
                                  ),
                              ],
                            ),
                          ),
                      ],
              ),
        ],
      ),
    );
  }
}
