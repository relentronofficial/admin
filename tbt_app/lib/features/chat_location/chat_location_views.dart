// WhatsApp-style location sharing: the sheet that finds and sends this phone's
// position, and the map card shown on a location message.

import 'dart:async';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/exceptions/app_exception.dart';
import '../../shared/theme/design_constants.dart';
import '../../shared/theme/theme_tokens.dart';
import 'chat_location.dart';
import 'chat_location_service.dart';
import 'live_location_sharer.dart';

const _kWidth = 240.0;
const _kHeight = 150.0;
const _kLive = Color(0xFF22C55E);
const _kWarn = Color(0xFFD97706);

/// Map centred on a position, with a circle as wide as its accuracy.
class _MapPreview extends StatelessWidget {
  const _MapPreview(this.point);
  final GeoFix point;

  @override
  Widget build(BuildContext context) {
    final view = mapView(point, _kWidth, _kHeight);
    return Semantics(
      image: true,
      label: 'Map, accurate to ${accuracyText(point.accuracy)}',
      child: ClipRRect(
        borderRadius: BorderRadius.circular(8),
        child: Container(
          width: _kWidth,
          height: _kHeight,
          color: const Color(0xFFDFE5E8),
          child: Stack(
            clipBehavior: Clip.hardEdge,
            children: [
              for (final t in view.tiles)
                Positioned(
                  left: t.left,
                  top: t.top,
                  width: 256,
                  height: 256,
                  child: CachedNetworkImage(
                    imageUrl: t.url,
                    // OpenStreetMap asks apps to identify themselves.
                    httpHeaders: const {'User-Agent': 'TBT-mobile-app/1.0'},
                    errorWidget: (_, __, ___) => const SizedBox.shrink(),
                  ),
                ),
              Positioned(
                left: _kWidth / 2 - view.radius,
                top: _kHeight / 2 - view.radius,
                width: view.radius * 2,
                height: view.radius * 2,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: const Color(0x2E2563EB),
                    border: Border.all(color: const Color(0x8C2563EB)),
                  ),
                ),
              ),
              const Positioned(
                left: _kWidth / 2 - 15,
                top: _kHeight / 2 - 28,
                child: Icon(Icons.location_on,
                    size: 30, color: Color(0xFFDC2626)),
              ),
              Positioned(
                right: 0,
                bottom: 0,
                child: Container(
                  color: const Color(0xCCFFFFFF),
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: const Text('© OpenStreetMap',
                      style: TextStyle(fontSize: 9, color: Color(0xFF333333))),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The card on a location message. The sender of a live one can stop it.
class ChatLocationCard extends ConsumerStatefulWidget {
  const ChatLocationCard({
    super.key,
    required this.location,
    required this.messageId,
    required this.path,
    required this.mine,
    required this.onChange,
    this.onAccent = false,
    this.enabled = true,
  });

  final ChatLocation location;
  final String messageId;

  /// The message's endpoint.
  final String path;
  final bool mine;
  final void Function(ChatLocation location) onChange;

  /// On a solid accent bubble, where text is white.
  final bool onAccent;

  /// False in selection mode, so a tap selects the message.
  final bool enabled;

  @override
  ConsumerState<ChatLocationCard> createState() => _ChatLocationCardState();
}

class _ChatLocationCardState extends ConsumerState<ChatLocationCard> {
  Timer? _tick;
  bool _stopping = false;

  @override
  void initState() {
    super.initState();
    _follow();
  }

  @override
  void didUpdateWidget(ChatLocationCard old) {
    super.didUpdateWidget(old);
    _follow();
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  /// End on time even when no update arrives; keep the sender's phone in step.
  void _follow() {
    if (!widget.location.isLiveKind) return;
    final live = widget.location.isLiveAt(DateTime.now());
    if (live) {
      _tick ??= Timer.periodic(const Duration(seconds: 10), (_) {
        if (!mounted) return;
        setState(() {});
        _follow();
      });
    } else {
      _tick?.cancel();
      _tick = null;
    }
    if (!widget.mine) return;
    final sharer = ref.read(liveLocationSharerProvider);
    unawaited(live
        ? sharer.resume(widget.messageId)
        : sharer.stop(widget.messageId));
  }

  Future<void> _stop() async {
    final service = ref.read(chatLocationServiceProvider);
    final sharer = ref.read(liveLocationSharerProvider);
    setState(() => _stopping = true);
    try {
      await sharer.stop(widget.messageId);
      final ended = await service.stop(widget.path);
      if (mounted && ended != null) widget.onChange(ended);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not stop sharing. Try again.')),
        );
      }
    } finally {
      if (mounted) setState(() => _stopping = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final text = widget.onAccent ? Colors.white : tokens.textPrimary;
    final muted = widget.onAccent ? Colors.white70 : tokens.textMuted;
    final now = DateTime.now();
    final loc = widget.location;
    final live = loc.isLiveAt(now);
    final point = loc.pointAt(now);

    if (point == null) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.location_off_outlined, size: 16, color: muted),
            const SizedBox(width: 6),
            Flexible(
              child: Text('Live location ended',
                  style: TextStyle(color: muted, fontSize: 13)),
            ),
          ],
        ),
      );
    }

    final clock = DateFormat.jm();
    final small = TextStyle(color: muted, fontSize: 11);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: SizedBox(
        width: _kWidth,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Semantics(
              button: true,
              label: 'Open in Google Maps',
              child: GestureDetector(
                onTap: widget.enabled
                    ? () => launchUrl(mapsUri(point),
                        mode: LaunchMode.externalApplication)
                    : null,
                child: _MapPreview(point),
              ),
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                Icon(
                  live ? Icons.sensors_rounded : Icons.location_on_rounded,
                  size: 15,
                  color: widget.onAccent
                      ? Colors.white
                      : live
                          ? _kLive
                          : kColorAccent,
                ),
                const SizedBox(width: 4),
                Text(
                  live ? 'Live location' : 'Location',
                  style: TextStyle(
                      color: text, fontSize: 13, fontWeight: FontWeight.w700),
                ),
              ],
            ),
            Row(
              children: [
                if (!point.isPrecise) ...[
                  Icon(Icons.warning_amber_rounded,
                      size: 13,
                      color: widget.onAccent ? Colors.white : _kWarn),
                  const SizedBox(width: 3),
                ],
                Text('Accurate to ${accuracyText(point.accuracy)}',
                    style: small),
              ],
            ),
            if (live) ...[
              Text(
                'Live until ${clock.format(loc.expiresAt!.toLocal())} · updated ${clock.format(point.at.toLocal())}',
                style: small,
              ),
              if (widget.mine)
                SizedBox(
                  width: double.infinity,
                  child: TextButton(
                    onPressed: widget.enabled && !_stopping ? _stop : null,
                    child: Text(
                      _stopping ? 'Stopping…' : 'Stop sharing',
                      style: TextStyle(
                          color: widget.onAccent ? Colors.white : kColorAccent,
                          fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Finds this phone's position, then sends it once or shares it live.
/// [basePath] is the chat's messages endpoint. [onSent] gets the new message's
/// id and what was sent.
Future<void> showShareLocationSheet(
  BuildContext context, {
  required String basePath,
  String? replyToId,
  required void Function(String messageId, ChatLocation location) onSent,
}) =>
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: context.tokens.bgSurface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (_) => ShareLocationSheet(
          basePath: basePath, replyToId: replyToId, onSent: onSent),
    );

class ShareLocationSheet extends ConsumerStatefulWidget {
  const ShareLocationSheet({
    super.key,
    required this.basePath,
    required this.onSent,
    this.replyToId,
  });
  final String basePath;
  final String? replyToId;
  final void Function(String messageId, ChatLocation location) onSent;

  @override
  ConsumerState<ShareLocationSheet> createState() => _ShareLocationSheetState();
}

class _ShareLocationSheetState extends ConsumerState<ShareLocationSheet> {
  GeoFix? _fix;
  String? _blocked;
  String? _error;
  bool _sending = false;
  Duration _elapsed = Duration.zero;
  Timer? _tick;
  StreamSubscription<GeoFix>? _sub;

  @override
  void initState() {
    super.initState();
    unawaited(_search());
  }

  @override
  void dispose() {
    unawaited(_endSearch());
    super.dispose();
  }

  Future<void> _endSearch() async {
    _tick?.cancel();
    final sub = _sub;
    _sub = null;
    await sub?.cancel();
  }

  Future<void> _search() async {
    await _endSearch();
    if (!mounted) return;
    setState(() {
      _fix = null;
      _blocked = null;
      _elapsed = Duration.zero;
    });
    final source = ref.read(geoSourceProvider);
    String? problem;
    try {
      problem = await source.prepare();
    } catch (_) {
      problem = 'Your location is not available right now. Try again.';
    }
    if (!mounted) return;
    if (problem != null) {
      setState(() => _blocked = problem);
      return;
    }
    const step = Duration(milliseconds: 500);
    _tick = Timer.periodic(step, (_) => setState(() => _elapsed += step));
    _sub = source.positions().listen(
          (f) => setState(() => _fix = pickFix(_fix, f)),
          onError: (Object _) => setState(() => _blocked =
              'Your location is not available right now. Check that location is on, then try again.'),
        );
  }

  Future<void> _send([int? liveSeconds]) async {
    final fix = _fix;
    if (fix == null || _sending) return;
    // Read now: the sheet can be swiped away while sending.
    final service = ref.read(chatLocationServiceProvider);
    final sharer = ref.read(liveLocationSharerProvider);
    final ShareLocationSheet(:basePath, :replyToId, :onSent) = widget;
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final id = await service.send(basePath, fix,
          liveSeconds: liveSeconds, replyToId: replyToId);
      final now = DateTime.now();
      final expiresAt =
          liveSeconds == null ? null : now.add(Duration(seconds: liveSeconds));
      if (expiresAt != null) {
        // The phone has one position stream: end this one so that sharing
        // opens it again with background updates on.
        await _endSearch();
        await sharer.start(id, '$basePath/$id', expiresAt);
      }
      onSent(
        id,
        ChatLocation(
          isLiveKind: liveSeconds != null,
          live: liveSeconds != null,
          latitude: fix.latitude,
          longitude: fix.longitude,
          accuracy: fix.accuracy,
          updatedAt: now,
          expiresAt: expiresAt,
        ),
      );
      if (mounted) Navigator.of(context).pop();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _sending = false;
        _error =
            e is AppException ? e.message : 'Could not send your location.';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final fix = _fix;
    final phase = fixPhase(fix, _elapsed);
    final vague = phase == FixPhase.vague;
    final canSend = !_sending && (phase == FixPhase.ready || vague);
    final blocked = fix == null ? _blocked : null;
    final status = switch (phase) {
      FixPhase.ready => 'Accurate to ${accuracyText(fix!.accuracy)}',
      FixPhase.vague =>
        'This phone could only place you within ${accuracyText(fix!.accuracy)}, not 5 m. Others will see this accuracy. You can share it anyway, or go outdoors with precise location on and try again.',
      FixPhase.refining =>
        'Improving accuracy… now within ${accuracyText(fix!.accuracy)}',
      FixPhase.searching => _elapsed >= kLocationSearch
          ? 'Still looking. Check that location is on.'
          : 'Finding your location…',
    };

    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              'Share location',
              style: TextStyle(
                  color: tokens.textPrimary,
                  fontSize: 17,
                  fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 12),
            if (blocked != null)
              Text(blocked, style: const TextStyle(color: _kWarn, fontSize: 14))
            else ...[
              Center(
                child: fix == null
                    ? const SizedBox(
                        width: _kWidth,
                        height: _kHeight,
                        child: Center(
                            child: CircularProgressIndicator(strokeWidth: 2)),
                      )
                    : _MapPreview(fix),
              ),
              const SizedBox(height: 10),
              Semantics(
                liveRegion: true,
                child: Text(
                  status,
                  style: TextStyle(
                    fontSize: 13,
                    color: phase == FixPhase.ready
                        ? _kLive
                        : vague
                            ? _kWarn
                            : tokens.textMuted,
                  ),
                ),
              ),
            ],
            if (vague || blocked != null)
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: _sending ? null : _search,
                  icon: const Icon(Icons.refresh_rounded, size: 16),
                  label: const Text('Try again'),
                ),
              ),
            const SizedBox(height: 10),
            FilledButton.icon(
              style: FilledButton.styleFrom(backgroundColor: kColorAccent),
              onPressed: canSend ? () => _send() : null,
              icon: const Icon(Icons.location_on_rounded, size: 18),
              label: Text(vague
                  ? 'Share current location anyway'
                  : 'Send current location'),
            ),
            const SizedBox(height: 10),
            Text(
              vague
                  ? 'Or share live location anyway for'
                  : 'Or share live location for',
              style: TextStyle(color: tokens.textMuted, fontSize: 12),
            ),
            const SizedBox(height: 6),
            Row(
              children: [
                for (final (i, d) in kLiveDurations.indexed) ...[
                  if (i > 0) const SizedBox(width: 8),
                  Expanded(
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(
                          padding: const EdgeInsets.symmetric(horizontal: 4)),
                      onPressed: canSend ? () => _send(d.seconds) : null,
                      child:
                          Text(d.label, style: const TextStyle(fontSize: 12)),
                    ),
                  ),
                ],
              ],
            ),
            const SizedBox(height: 8),
            Text(
              'Everyone in this chat can see it. Live location keeps updating while the app is in the background or the phone is locked, until you stop it.',
              style: TextStyle(color: tokens.textMuted, fontSize: 11),
            ),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(_error!,
                  style: const TextStyle(color: _kWarn, fontSize: 13)),
            ],
          ],
        ),
      ),
    );
  }
}
