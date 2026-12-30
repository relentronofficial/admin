import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../core/exceptions/app_exception.dart';
import '../../../../shared/theme/theme_tokens.dart';
import '../../data/formatting.dart';
import '../../data/mentorship_models.dart';
import '../../data/mentorship_service.dart';
import '../../providers/mentorship_providers.dart';
import 'dashboard_ui.dart';

class SocialGrowthSection extends ConsumerWidget {
  const SocialGrowthSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = DashColors.of(context);
    final t = context.tokens;
    final async = ref.watch(mentorshipSocialProvider);
    final ig = ref.watch(instagramStatusProvider).valueOrNull;
    final s = async.valueOrNull;
    final pace = s?.targetPace ?? 0;

    String count(num? v) => v == null ? '—' : compact(v);
    Widget tile(String label, String value, {double? growth, String? note}) =>
        MetricTile(
          label: label,
          value: value,
          note: note ?? (growth == null ? null : '${signedPct(growth)} vs last week'),
          noteColor: growth == null ? null : (growth >= 0 ? c.green : c.red),
          fill: t.bgInput,
        );

    return DashSection(
      title: 'Social Media Organic Growth',
      trailing: s == null
          ? null
          : Pill('Target Pace: $pace%',
              color: pace >= 100
                  ? c.green
                  : pace >= 50
                      ? c.indigo
                      : null),
      child: s == null
          ? async.hasError
              ? DashError("Couldn't load your social media numbers.",
                  onRetry: () => ref.invalidate(mentorshipSocialProvider))
              : const DashLoading(height: 220)
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (ig != null && (ig.connected || ig.enabled)) ...[
                  _InstagramRow(ig),
                  const SizedBox(height: 12),
                ],
                DashGrid(minWidth: 130, children: [
                  tile('Total Followers', count(s.followers),
                      growth: growthPct(s.followers, s.followersPrev)),
                  tile('Video Views', count(s.videoViews),
                      growth: growthPct(s.videoViews, s.videoViewsPrev)),
                  tile(
                      'Content Uploads',
                      s.uploads == null
                          ? '—'
                          : '${grouped(s.uploads!)}/${s.uploadTarget}',
                      note: 'Weekly Quota'),
                  tile('Interactions', count(s.interactions),
                      growth: growthPct(s.interactions, s.interactionsPrev)),
                  tile('Inbound DM Leads',
                      s.dmLeads == null ? '—' : grouped(s.dmLeads!),
                      note: 'Organic'),
                  tile('Bio Link Clicks',
                      s.bioClicks == null ? '—' : grouped(s.bioClicks!),
                      growth: growthPct(s.bioClicks, s.bioClicksPrev)),
                ]),
              ],
            ),
    );
  }
}

class _InstagramRow extends ConsumerStatefulWidget {
  const _InstagramRow(this.status);
  final InstagramStatus status;

  @override
  ConsumerState<_InstagramRow> createState() => _InstagramRowState();
}

class _InstagramRowState extends ConsumerState<_InstagramRow>
    with WidgetsBindingObserver {
  bool _busy = false;

  /// The member is signing in at Instagram in the browser.
  bool _away = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _away) {
      _away = false;
      _refresh();
    }
  }

  void _refresh() {
    ref.invalidate(instagramStatusProvider);
    ref.invalidate(mentorshipSocialProvider);
  }

  Future<void> _run(Future<void> Function(MentorshipService) action,
      {String? done}) async {
    if (_busy) return;
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await action(ref.read(mentorshipServiceProvider));
      if (done != null) {
        messenger.showSnackBar(SnackBar(content: Text(done)));
      }
      if (mounted) _refresh();
    } on AppException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _connect(MentorshipService api) async {
    final uri = Uri.tryParse(await api.instagramAuthUrl() ?? '');
    if (uri == null ||
        !uri.isScheme('https') ||
        !await launchUrl(uri, mode: LaunchMode.externalApplication)) {
      throw const ServerException('Could not open Instagram.');
    }
    _away = true;
  }

  Future<void> _disconnect() async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Disconnect Instagram?'),
        content: const Text('Your numbers will no longer update by themselves.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Keep')),
          TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Disconnect')),
        ],
      ),
    );
    if (sure ?? false) {
      await _run((api) => api.instagramDisconnect(),
          done: 'Instagram disconnected');
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final s = widget.status;
    final c = DashColors.of(context).indigo;
    final synced = s.syncedAt;
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 6, 6, 6),
      decoration: BoxDecoration(
        color: s.connected ? c.withValues(alpha: 0.1) : t.bgInput,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(children: [
        Icon(Icons.camera_alt_outlined,
            size: 18, color: s.connected ? c : t.textMuted),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            s.connected
                ? '@${s.username ?? 'Instagram'}'
                    '${synced == null ? '' : ' · synced ${istShortDate(synced)}'}'
                : 'Connect Instagram to update these numbers every week',
            style: TextStyle(
                color: s.connected ? c : t.textSecondary, fontSize: 12.5),
          ),
        ),
        if (s.connected) ...[
          IconButton(
            tooltip: 'Sync now',
            onPressed: _busy
                ? null
                : () => _run((api) => api.instagramSync(),
                    done: 'Instagram numbers updated'),
            icon: Icon(Icons.sync, color: c),
          ),
          IconButton(
            tooltip: 'Disconnect Instagram',
            onPressed: _busy ? null : _disconnect,
            icon: Icon(Icons.link_off, color: t.textMuted),
          ),
        ] else
          TextButton(
            onPressed: _busy ? null : () => _run(_connect),
            child: Text(_busy ? 'Opening…' : 'Connect'),
          ),
      ]),
    );
  }
}
