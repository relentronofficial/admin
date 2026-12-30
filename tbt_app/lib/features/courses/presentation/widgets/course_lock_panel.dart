import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/constants/routes.dart';
import '../../../../shared/theme/theme_tokens.dart';
import '../../data/courses_service.dart';
import '../shopify_setup_form_screen.dart';

/// Why a course's videos won't play yet, with the form that unlocks them.
/// Shows one form at a time: the weekly report first, then the setup form.
class CourseLockPanel extends StatelessWidget {
  const CourseLockPanel({
    super.key,
    required this.locks,
    required this.courseId,
    this.courseTitle = '',
    required this.onReturn,
  });

  final CourseLocks locks;
  final String courseId;
  final String courseTitle;

  /// Called when the member comes back from the form, submitted or not.
  final VoidCallback onReturn;

  Future<void> _open(BuildContext context) async {
    if (locks.weeklyReport) {
      await context.push<Object?>(
        AppRoutes.courseWeeklyReportPath(courseId, title: courseTitle),
      );
    } else {
      await Navigator.of(context).push<bool>(
        MaterialPageRoute(builder: (_) => const ShopifySetupFormScreen()),
      );
    }
    if (context.mounted) onReturn();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.all(16),
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: t.bgSurface,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: t.borderCard),
      ),
      child: Column(
        children: [
          Icon(Icons.lock_outline,
              size: 32, color: Theme.of(context).colorScheme.primary),
          const SizedBox(height: 10),
          Text(
            locks.weeklyReport
                ? 'Submit your weekly report'
                : 'One quick form before you start',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 17,
              fontWeight: FontWeight.w700,
              color: t.textPrimary,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            locks.weeklyReport
                ? 'Course videos are locked until this week\'s report is in.'
                : 'Fill in the Shopify Tech Setup Form to unlock your e-commerce videos.',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 14, height: 1.4, color: t.textSecondary),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: () => _open(context),
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
            child: Text(
                locks.weeklyReport ? 'Open Weekly Report' : 'Open the form'),
          ),
        ],
      ),
    );
  }
}
