import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../core/constants/routes.dart';
import '../../../../shared/theme/tbt_theme.dart';
import '../../../../shared/theme/theme_tokens.dart';
import '../../../../shared/widgets/app_network_image.dart';
import '../../data/mentorship_models.dart';
import '../../providers/mentorship_providers.dart';
import 'dashboard_ui.dart';

/// The chapters of the course being learned, as a path. Shows nothing when the
/// member hasn't started a course, or its chapters can't be loaded.
class RoadmapSection extends ConsumerWidget {
  const RoadmapSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final id =
        ref.watch(mentorshipFocusProvider).valueOrNull?.roadmapCourseId;
    if (id == null) return const SizedBox.shrink();
    final levels = ref.watch(roadmapProvider(id)).valueOrNull;
    if (levels == null || levels.isEmpty) return const SizedBox.shrink();
    final done = levels.where((l) => l.state == 'completed').length;
    return Padding(
      padding: const EdgeInsets.only(bottom: 20),
      child: DashSection(
        title: 'Learning Roadmap',
        subtitle: '$done of ${levels.length} levels completed',
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final l in levels)
                _Level(l,
                    onTap: l.lessonId == null
                        ? null
                        : () => context.push(
                            AppRoutes.lessonPlayerPath(id, l.lessonId!))),
            ],
          ),
        ),
      ),
    );
  }
}

class _Level extends StatelessWidget {
  const _Level(this.level, {this.onTap});
  final RoadmapLevel level;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final green = DashColors.of(context).green;
    final accent = context.tbt.accent;
    final (color, icon) = switch (level.state) {
      'completed' => (green, Icons.check),
      'current' => (accent, Icons.play_arrow),
      'available' => (t.textSecondary, Icons.lock_open),
      _ => (t.textSubtle, Icons.lock),
    };
    return Semantics(
      button: onTap != null,
      label:
          'Level ${level.number}, ${level.title}, ${level.completed} of ${level.total} lessons, ${level.state}',
      excludeSemantics: true,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: SizedBox(
          width: 104,
          child: Padding(
            padding: const EdgeInsets.all(6),
            child: Column(children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: color.withValues(
                      alpha: level.state == 'current' ? 1 : 0.14),
                  shape: BoxShape.circle,
                  border: Border.all(color: color, width: 2),
                ),
                child: Icon(icon,
                    size: 20,
                    color: level.state == 'current' ? Colors.white : color),
              ),
              const SizedBox(height: 6),
              Text(level.title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                      color: level.state == 'locked'
                          ? t.textMuted
                          : t.textPrimary,
                      fontSize: 12,
                      fontWeight: FontWeight.w600)),
              const SizedBox(height: 2),
              Text(
                  level.total == 0
                      ? 'Coming soon'
                      : '${level.completed}/${level.total} lessons',
                  style: TextStyle(color: t.textMuted, fontSize: 11)),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Batch process cards, then the lesson to continue with.
class NowLearningSection extends ConsumerWidget {
  const NowLearningSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final processes = ref.watch(processCardsProvider).valueOrNull ?? const [];
    final async = ref.watch(nowLearningProvider);
    final items = async.valueOrNull ?? const <NowLearning>[];
    final item = items.where((i) => !i.isCompleted).firstOrNull ??
        items.firstOrNull;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (processes.isNotEmpty) ...[
          DashGrid(children: [for (final p in processes) _process(context, p)]),
          const SizedBox(height: 20),
        ],
        if (item != null)
          _lesson(context, item)
        else if (async.hasError)
          DashError("Couldn't load what you're learning.",
              onRetry: () => ref.invalidate(nowLearningProvider)),
      ],
    );
  }

  Widget _process(BuildContext context, ProcessCard p) {
    final c = DashColors.of(context);
    final t = context.tokens;
    final (color, icon, label) = switch (p.state) {
      'completed' => (c.green, Icons.check_circle, 'Completed'),
      'active' => (c.red, Icons.error, 'Active'),
      _ => (t.textSubtle, Icons.lock, 'Locked'),
    };
    return DashCard(
      child: Row(children: [
        Icon(icon, color: color, size: 22),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(p.title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                      color: t.textPrimary,
                      fontSize: 13,
                      fontWeight: FontWeight.w600)),
              Text(label, style: TextStyle(color: color, fontSize: 11.5)),
            ],
          ),
        ),
      ]),
    );
  }

  Widget _lesson(BuildContext context, NowLearning i) {
    final t = context.tokens;
    final open = i.isCourse
        ? (i.lessonId == null
            ? AppRoutes.courseDetailPath(i.id)
            : AppRoutes.lessonPlayerPath(i.id, i.lessonId!))
        : AppRoutes.workshopDetailPath(i.id);
    final durations = [
      if (i.duration != null) 'Module Duration: ${i.duration}',
      if (i.taskDuration != null) 'Task Duration: ${i.taskDuration}',
    ].join('  ·  ');
    return DashSection(
      title: 'Now Learning',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AspectRatio(
            aspectRatio: 16 / 9,
            child: AppNetworkImage(
              url: i.thumbnailUrl,
              borderRadius: BorderRadius.circular(12),
              fallbackIcon: Icons.play_circle_outline,
            ),
          ),
          const SizedBox(height: 12),
          Text('${i.title} · Lesson ${i.lessonNumber} of ${i.lessonCount}',
              style: TextStyle(color: t.textMuted, fontSize: 12)),
          const SizedBox(height: 4),
          Text(i.lessonTitle ?? i.title,
              style: TextStyle(
                  color: t.textPrimary,
                  fontSize: 16,
                  fontWeight: FontWeight.w600)),
          if (durations.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(durations,
                  style: TextStyle(color: t.textSecondary, fontSize: 12)),
            ),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: LinearProgressIndicator(
                  value: i.progressPercent / 100,
                  minHeight: 10,
                  backgroundColor: t.bgInput,
                  color: context.tbt.accent,
                ),
              ),
            ),
            const SizedBox(width: 10),
            Text('${i.progressPercent}%',
                style: TextStyle(color: t.textSecondary, fontSize: 12)),
          ]),
          const SizedBox(height: 14),
          FilledButton.icon(
            style: FilledButton.styleFrom(
                backgroundColor: context.tbt.accent,
                foregroundColor: Colors.white,
                minimumSize: const Size.fromHeight(46)),
            onPressed: () => context.push(open),
            icon: const Icon(Icons.play_arrow),
            label: const Text('Continue Learning'),
          ),
          if (i.isCourse)
            TextButton(
              onPressed: () => context.push(AppRoutes.courseDetailPath(i.id)),
              child: const Text('View Full Module'),
            ),
        ],
      ),
    );
  }
}
