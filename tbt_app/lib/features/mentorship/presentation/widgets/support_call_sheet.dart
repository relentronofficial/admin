import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../core/exceptions/app_exception.dart';
import '../../../../core/utils/server_time.dart';
import '../../../../shared/theme/tbt_theme.dart';
import '../../../../shared/theme/theme_tokens.dart';
import '../../data/formatting.dart';
import '../../data/mentorship_service.dart';
import '../../data/support_calls.dart';
import '../../providers/mentorship_providers.dart';
import '../support_audio_call_screen.dart';
import 'dashboard_ui.dart';

Future<void> showSupportCallSheet(BuildContext context, CallCategory c) =>
    showDashSheet(context,
        title: '${c.emoji} ${c.label}', child: SupportCallBooking(c));

/// Book, join or cancel one kind of support call: person → day → time.
class SupportCallBooking extends ConsumerStatefulWidget {
  const SupportCallBooking(this.category, {super.key});
  final CallCategory category;

  @override
  ConsumerState<SupportCallBooking> createState() => _SupportCallBookingState();
}

class _SupportCallBookingState extends ConsumerState<SupportCallBooking> {
  String? _host;
  String? _day;
  String? _slot;
  bool _busy = false;
  ({String text, bool ok})? _message;
  late final Timer _refresh;

  @override
  void initState() {
    super.initState();
    // Whether Join is open depends on the time, and seats go to others.
    _refresh = Timer.periodic(const Duration(seconds: 30), (_) {
      if (!_busy) ref.invalidate(callsProvider(widget.category));
    });
  }

  @override
  void dispose() {
    _refresh.cancel();
    super.dispose();
  }

  Future<void> _run(
      Future<String?> Function(MentorshipService api) action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    ({String text, bool ok})? result;
    try {
      final text = await action(ref.read(mentorshipServiceProvider));
      if (text != null) result = (text: text, ok: true);
    } on AppException catch (e) {
      result = (text: e.message, ok: false);
    }
    if (!mounted) return;
    ref.invalidate(callsProvider(widget.category));
    ref.invalidate(callSummaryProvider);
    ref.invalidate(callQuotaProvider);
    setState(() {
      _busy = false;
      _message = result;
    });
  }

  Future<bool> _sure(String title, String text, String yes) async =>
      await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(title),
          content: Text(text),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Not now')),
            TextButton(
                onPressed: () => Navigator.pop(ctx, true), child: Text(yes)),
          ],
        ),
      ) ??
      false;

  Future<void> _book(CallSession s) => _run((api) async {
        await api.bookCall(s);
        _slot = null;
        return 'Call booked for ${istShortDate(s.startsAt)}, ${s.range}';
      });

  Future<void> _cancel(CallSession s) async {
    if (!await _sure('Cancel this call?',
        '${istShortDate(s.startsAt)}, ${s.range}', 'Yes, cancel')) {
      return;
    }
    await _run((api) async {
      final coins = await api.cancelCall(s.booking!.id);
      return coins > 0
          ? 'Booking cancelled. $coins TBT coins returned.'
          : 'Booking cancelled. The call is back in your quota.';
    });
  }

  Future<void> _join(CallSession s) => _run((api) async {
        // Asking for the token already starts the call on the host's side, so
        // the microphone is checked first.
        if (!s.booking!.isLink && !await SupportAudioCallScreen.askForMic()) {
          throw const ValidationException(
              'Allow the microphone for TBT in your phone settings to talk on the call.');
        }
        final join = await api.joinCall(s.booking!.id);
        final url = join.meetingUrl;
        if (url != null) {
          final uri = Uri.tryParse(url);
          if (uri == null ||
              !(uri.isScheme('https') || uri.isScheme('http')) ||
              !await launchUrl(uri, mode: LaunchMode.externalApplication)) {
            throw const ServerException('Could not open the meeting link.');
          }
          return null;
        }
        if (join.token == null || join.wsUrl == null) {
          throw const ServerException('The call could not be started.');
        }
        if (mounted) {
          await Navigator.of(context, rootNavigator: true).push<void>(
            MaterialPageRoute(
              fullscreenDialog: true,
              builder: (_) => SupportAudioCallScreen(
                  join: join, bookingId: s.booking!.id),
            ),
          );
        }
        return null;
      });

  Future<void> _unlock(int cost) async {
    if (!await _sure('Unlock one extra call?',
        'This spends $cost of your TBT coins.', 'Spend $cost coins')) {
      return;
    }
    await _run((api) async {
      await api.buyExtraCall(widget.category, cost);
      return 'Extra call unlocked. Pick a time below.';
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final c = DashColors.of(context);
    final async = ref.watch(callsProvider(widget.category));
    final v = async.valueOrNull;
    if (v == null) {
      return async.hasError
          ? DashError("Couldn't load the available calls.",
              onRetry: () => ref.invalidate(callsProvider(widget.category)))
          : const DashLoading(height: 260);
    }
    final now = getServerNow();
    final message = _message;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_busy) const LinearProgressIndicator(minHeight: 2),
        Wrap(spacing: 6, runSpacing: 6, children: [
          Pill('${v.quota.used}/${v.quota.allocated} used', color: c.blue),
          if (v.quota.reserved > 0)
            Pill('${v.quota.reserved} booked', color: c.gold),
          Pill('${v.quota.remaining} left', color: c.green),
          if (v.coinCost != null) Pill('${v.coinBalance} coins'),
        ]),
        if (message != null)
          Semantics(
            liveRegion: true,
            child: Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Text(message.text,
                  style: TextStyle(
                      color: message.ok ? c.green : c.red,
                      fontSize: 13.5,
                      fontWeight: FontWeight.w600)),
            ),
          ),
        for (final s in v.mine) _booking(s),
        const SizedBox(height: 16),
        if (v.notIncluded)
          _note('These calls are not included in your plan.')
        else ...[
          if (!v.canBook) _extraCall(v),
          ..._picker(v, now),
        ],
        if (v.history.isNotEmpty) ...[
          _heading('Call history'),
          for (final h in v.history)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 7),
              child: Row(children: [
                Expanded(
                  child: Text(
                      '${h.title}\n${istShortDate(h.startsAt)}, ${istTime(h.startsAt)}',
                      style: TextStyle(
                          color: t.textSecondary, fontSize: 13, height: 1.4)),
                ),
                Pill(h.statusLabel,
                    color: h.status == 'attended' ? c.green : null),
              ]),
            ),
        ],
      ],
    );
  }

  Widget _heading(String text) => Padding(
        padding: const EdgeInsets.only(top: 14, bottom: 8),
        child: Text(text,
            style: TextStyle(
                color: context.tokens.textPrimary,
                fontSize: 14,
                fontWeight: FontWeight.w700)),
      );

  Widget _note(String text) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Text(text,
            style: TextStyle(
                color: context.tokens.textMuted, fontSize: 13, height: 1.4)),
      );

  Widget _booking(CallSession s) {
    final b = s.booking!;
    final t = context.tokens;
    return Container(
      margin: const EdgeInsets.only(top: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: t.bgInput,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: DashColors.of(context).green),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(s.title,
              style: TextStyle(
                  color: t.textPrimary,
                  fontSize: 14.5,
                  fontWeight: FontWeight.w700)),
          Text(
              '${istShortDate(s.startsAt)} · ${s.range} IST\nwith ${s.hostName ?? 'TBT Team'}',
              style: TextStyle(
                  color: t.textSecondary, fontSize: 13, height: 1.5)),
          if (!b.canJoin && b.joinMessage != null)
            Text(b.joinMessage!,
                style: TextStyle(color: t.textMuted, fontSize: 12)),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(
              child: FilledButton.icon(
                onPressed: b.canJoin && !_busy ? () => _join(s) : null,
                icon: Icon(b.isLink ? Icons.open_in_new : Icons.call, size: 18),
                label: const Text('Join'),
              ),
            ),
            if (b.canCancel) ...[
              const SizedBox(width: 8),
              TextButton(
                onPressed: _busy ? null : () => _cancel(s),
                child: const Text('Cancel call'),
              ),
            ],
          ]),
        ],
      ),
    );
  }

  Widget _extraCall(CallsView v) {
    final cost = v.coinCost;
    if (cost == null) {
      return _note(
          'You have used or booked all your calls of this kind. Extra calls are not on offer right now.');
    }
    final enough = v.coinBalance >= cost;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _note('You have used or booked all your calls of this kind. '
            'One extra call costs $cost TBT coins; you have ${v.coinBalance}.'
            '${enough ? '' : ' You can buy coins on the TBT website.'}'),
        if (enough)
          OutlinedButton(
            onPressed: _busy ? null : () => _unlock(cost),
            child: Text('Unlock 1 extra call · $cost coins'),
          ),
      ],
    );
  }

  List<Widget> _picker(CallsView v, DateTime now) {
    final hosts = v.hosts(now);
    if (hosts.isEmpty) {
      return [
        _note('No call times have been published yet. Please check again later.')
      ];
    }
    // With one person there is nothing to choose.
    final host = hosts.where((h) => h.key == _host).firstOrNull ??
        (hosts.length == 1 ? hosts.first : null);
    final days = host == null ? const <String>[] : v.openDays(host.key, now);
    final day = days.contains(_day) ? _day : days.firstOrNull;
    final slots = day == null
        ? const <CallSession>[]
        : v.sessions
            .where((s) => s.hostKey == host!.key && s.day == day)
            .toList();
    final slot = slots.where((s) => s.id == _slot && s.isOpen(now)).firstOrNull;
    final t = context.tokens;

    return [
      _heading('1. Choose who to talk to'),
      Wrap(spacing: 8, runSpacing: 4, children: [
        for (final h in hosts)
          _chip(
            '${h.name}${h.role == null ? '' : ' · ${h.role}'}'
            '${h.openSlots == 0 ? ' · no free times' : ''}',
            selected: h.key == host?.key,
            onTap: h.openSlots == 0
                ? null
                : () => setState(() {
                      _host = h.key;
                      _day = null;
                      _slot = null;
                    }),
          ),
      ]),
      if (host != null && days.isEmpty)
        _note('${host.name} has no free times right now.'),
      if (days.isNotEmpty) ...[
        _heading('2. Choose a day'),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(children: [
            for (final d in days)
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: _chip(
                  '${weekdays[dayOf(d).weekday - 1]}, ${dayOf(d).day} ${months[dayOf(d).month - 1]}',
                  selected: d == day,
                  onTap: () => setState(() {
                    _day = d;
                    _slot = null;
                  }),
                ),
              ),
          ]),
        ),
        _heading('3. Choose a time (IST)'),
        for (final s in slots)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Material(
              color: s.id == slot?.id
                  ? context.tbt.accent.withValues(alpha: 0.14)
                  : t.bgInput,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: BorderSide(
                    color: s.id == slot?.id ? context.tbt.accent : t.borderCard),
              ),
              child: ListTile(
                selected: s.id == slot?.id,
                enabled: s.isOpen(now) && v.canBook && !_busy,
                onTap: () => setState(() => _slot = s.id),
                title: Text(s.range,
                    style: TextStyle(
                        color: s.isOpen(now) ? t.textPrimary : t.textMuted,
                        fontSize: 14.5,
                        fontWeight: FontWeight.w600)),
                subtitle: Text('${s.title}\n${s.stateLabel(now)}',
                    style: TextStyle(color: t.textMuted, fontSize: 12)),
                isThreeLine: true,
              ),
            ),
          ),
        if (v.canBook)
          FilledButton(
            style: FilledButton.styleFrom(
                backgroundColor: context.tbt.accent,
                foregroundColor: Colors.white,
                minimumSize: const Size.fromHeight(48)),
            onPressed: slot == null || _busy ? null : () => _book(slot),
            child: Text(slot == null
                ? 'Choose a time to book'
                : 'Book ${istShortDate(slot.startsAt)}, ${istTime(slot.startsAt)}'),
          ),
      ],
    ];
  }

  Widget _chip(String text, {required bool selected, VoidCallback? onTap}) {
    final t = context.tokens;
    return ChoiceChip(
      label: Text(text),
      selected: selected,
      showCheckmark: false,
      selectedColor: context.tbt.accent,
      backgroundColor: t.bgInput,
      side: BorderSide(color: t.borderCard),
      labelStyle: TextStyle(
          fontSize: 13, color: selected ? Colors.white : t.textSecondary),
      onSelected: onTap == null || _busy ? null : (_) => onTap(),
    );
  }
}
