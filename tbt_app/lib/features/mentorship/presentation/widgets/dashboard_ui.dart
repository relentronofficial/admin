import 'package:flutter/material.dart';

import '../../../../shared/theme/tbt_theme.dart';
import '../../../../shared/theme/theme_tokens.dart';
import '../../data/formatting.dart';

/// Colours that carry a meaning on this page. The darker set keeps them
/// readable on the light theme's white cards.
class DashColors {
  DashColors._(bool dark)
      : blue = dark ? const Color(0xFF809ED5) : const Color(0xFF3F62A6),
        green = dark ? const Color(0xFF22C55E) : const Color(0xFF15803D),
        gold = dark ? const Color(0xFFEAB308) : const Color(0xFF946200),
        purple = dark ? const Color(0xFFBD82FF) : const Color(0xFF7C3AED),
        pink = dark ? const Color(0xFFDF72C9) : const Color(0xFFB0338F),
        indigo = dark ? const Color(0xFF818CF8) : const Color(0xFF4F46E5),
        orange = dark ? const Color(0xFFFB923C) : const Color(0xFFC2410C),
        red = dark ? const Color(0xFFFF5A62) : const Color(0xFFC81E1E);

  final Color blue, green, gold, purple, pink, indigo, orange, red;

  static DashColors of(BuildContext context) =>
      DashColors._(Theme.of(context).brightness == Brightness.dark);
}

/// A titled card holding one section.
class DashSection extends StatelessWidget {
  const DashSection({
    super.key,
    required this.title,
    required this.child,
    this.subtitle,
    this.trailing,
    this.boxed = true,
  });

  final String title;
  final String? subtitle;
  final Widget? trailing;
  final Widget child;

  /// False when the content is itself a set of cards.
  final bool boxed;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 12,
          runSpacing: 8,
          children: [
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Semantics(
                  header: true,
                  child: Text(title,
                      style: TextStyle(
                          color: t.textPrimary,
                          fontSize: 16,
                          fontWeight: FontWeight.w700)),
                ),
                if (subtitle != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(subtitle!,
                        style: TextStyle(color: t.textMuted, fontSize: 12)),
                  ),
              ],
            ),
            if (trailing != null) trailing!,
          ],
        ),
        const SizedBox(height: 12),
        child,
      ],
    );
    return boxed ? DashCard(padding: 16, child: body) : body;
  }
}

class DashCard extends StatelessWidget {
  const DashCard({
    super.key,
    required this.child,
    this.padding = 12,
    this.onTap,
    this.color,
  });
  final Widget child;
  final double padding;
  final VoidCallback? onTap;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(14),
      side: BorderSide(color: t.borderCard),
    );
    return Material(
      color: color ?? t.bgSurface,
      shape: shape,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(padding: EdgeInsets.all(padding), child: child),
      ),
    );
  }
}

/// Equal-width columns whose rows are as tall as their tallest card, so larger
/// text never gets cut off.
class DashGrid extends StatelessWidget {
  const DashGrid({super.key, required this.children, this.minWidth = 150});
  final List<Widget> children;
  final double minWidth;

  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (_, box) {
        const gap = 10.0;
        final fit = ((box.maxWidth + gap) / (minWidth + gap)).floor();
        final columns = fit.clamp(1, children.length);
        return Column(
          children: [
            for (var i = 0; i < children.length; i += columns) ...[
              if (i > 0) const SizedBox(height: gap),
              IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (var c = 0; c < columns; c++) ...[
                      if (c > 0) const SizedBox(width: gap),
                      Expanded(
                        child: i + c < children.length
                            ? children[i + c]
                            : const SizedBox.shrink(),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ],
        );
      });
}

/// One number: label, value, and a line that explains it.
class MetricTile extends StatelessWidget {
  const MetricTile({
    super.key,
    required this.label,
    required this.value,
    this.suffix,
    this.color,
    this.note,
    this.noteColor,
    this.corner,
    this.onTap,
    this.disabled = false,
    this.fill,
  });

  final String label;
  final String value;

  /// Smaller grey text after the value, e.g. "/30".
  final String? suffix;
  final Color? color;
  final String? note;
  final Color? noteColor;
  final Widget? corner;
  final VoidCallback? onTap;
  final bool disabled;
  final Color? fill;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Opacity(
      opacity: disabled ? 0.55 : 1,
      child: MergeSemantics(
        child: DashCard(
          color: fill,
          onTap: disabled ? null : onTap,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(label,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            color: t.textSecondary,
                            fontSize: 12,
                            fontWeight: FontWeight.w500)),
                  ),
                  if (corner != null) corner!,
                ],
              ),
              const SizedBox(height: 4),
              FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: Text.rich(
                  TextSpan(
                    text: value,
                    style: TextStyle(
                        color: color ?? t.textPrimary,
                        fontSize: 22,
                        height: 1.25,
                        fontWeight: FontWeight.w700),
                    children: [
                      if (suffix != null)
                        TextSpan(
                          text: suffix,
                          style: TextStyle(
                              color: t.textMuted, fontWeight: FontWeight.w400),
                        ),
                    ],
                  ),
                  maxLines: 1,
                ),
              ),
              if (note != null)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(note!,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          color: noteColor ?? t.textSecondary,
                          fontSize: 11,
                          fontWeight: FontWeight.w500)),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class Pill extends StatelessWidget {
  const Pill(this.text, {super.key, this.color, this.icon});
  final String text;
  final Color? color;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final c = color ?? context.tokens.textSecondary;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: c.withValues(alpha: 0.13),
        borderRadius: BorderRadius.circular(99),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 13, color: c),
            const SizedBox(width: 4),
          ],
          Flexible(
            child: Text(text,
                style: TextStyle(
                    color: c, fontSize: 11, fontWeight: FontWeight.w600)),
          ),
        ],
      ),
    );
  }
}

/// "+12.5%" against last week; nothing when it can't be worked out.
class GrowthPill extends StatelessWidget {
  const GrowthPill(this.value, {super.key});
  final double? value;

  @override
  Widget build(BuildContext context) {
    final v = value;
    if (v == null) return const SizedBox.shrink();
    final c = DashColors.of(context);
    return Pill(
      signedPct(v),
      color: v >= 0 ? c.green : c.red,
      icon: v >= 0 ? Icons.trending_up : Icons.trending_down,
    );
  }
}

/// A grey box the size of the section it stands in for.
class DashLoading extends StatelessWidget {
  const DashLoading({super.key, this.height = 120});
  final double height;

  @override
  Widget build(BuildContext context) => Semantics(
        label: 'Loading',
        child: Container(
          height: height,
          decoration: BoxDecoration(
            color: context.tokens.bgInput,
            borderRadius: BorderRadius.circular(14),
          ),
        ),
      );
}

/// A section that failed says so and can be retried on its own.
class DashError extends StatelessWidget {
  const DashError(this.message, {super.key, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Column(
          children: [
            Text(message,
                textAlign: TextAlign.center,
                style: TextStyle(
                    color: context.tokens.textSecondary, fontSize: 13)),
            TextButton(
              onPressed: onRetry,
              child: Text('Retry', style: TextStyle(color: context.tbt.accent)),
            ),
          ],
        ),
      );
}

/// A bottom sheet with a title, a close button and scrolling content.
Future<void> showDashSheet(
  BuildContext context, {
  required String title,
  required Widget child,
}) =>
    showModalBottomSheet<void>(
      context: context,
      useRootNavigator: true,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: context.tokens.bgModal,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
      builder: (ctx) => ConstrainedBox(
        constraints:
            BoxConstraints(maxHeight: MediaQuery.sizeOf(ctx).height * 0.9),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 14, 8, 4),
              child: Row(
                children: [
                  Expanded(
                    child: Text(title,
                        style: TextStyle(
                            color: ctx.tokens.textPrimary,
                            fontSize: 18,
                            fontWeight: FontWeight.w700)),
                  ),
                  IconButton(
                    tooltip: 'Close',
                    onPressed: () => Navigator.of(ctx).pop(),
                    icon: Icon(Icons.close, color: ctx.tokens.textSecondary),
                  ),
                ],
              ),
            ),
            Flexible(
              child: SingleChildScrollView(
                padding: EdgeInsets.fromLTRB(
                    20, 8, 20, 24 + MediaQuery.paddingOf(ctx).bottom),
                child: child,
              ),
            ),
          ],
        ),
      ),
    );
