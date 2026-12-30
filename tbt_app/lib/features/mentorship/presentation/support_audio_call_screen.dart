import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:livekit_client/livekit_client.dart' hide ConnectionState;
import 'package:permission_handler/permission_handler.dart';

import '../../../core/utils/server_time.dart';
import '../../../shared/media/media_interruption_coordinator.dart';
import '../data/mentorship_service.dart';
import '../data/support_calls.dart';

/// Voice call for a booked support call. Rings until the host joins; ends by
/// itself when the booked time is over.
class SupportAudioCallScreen extends ConsumerStatefulWidget {
  const SupportAudioCallScreen(
      {super.key, required this.join, required this.bookingId});
  final CallJoin join;
  final String bookingId;

  static Future<bool> askForMic() async =>
      (await Permission.microphone.request()).isGranted;

  @override
  ConsumerState<SupportAudioCallScreen> createState() =>
      _SupportAudioCallScreenState();
}

class _SupportAudioCallScreenState
    extends ConsumerState<SupportAudioCallScreen> {
  /// How long nobody picks up before the team is told.
  static const _missedAfter = Duration(seconds: 60);

  final Room _room = Room();
  late final EventsListener<RoomEvent> _events = _room.createListener();
  late final MentorshipService _api = ref.read(mentorshipServiceProvider);
  late final Timer _tick;
  VoidCallback _resumeMedia = () {};

  bool _connected = false;
  bool _reconnecting = false;
  bool _micOn = false;
  bool _teamTold = false;
  bool _telling = false;
  bool _ended = false;
  String? _peer;
  DateTime? _ringingSince;
  DateTime? _answeredAt;
  DateTime? _tellAgainAt;

  @override
  void initState() {
    super.initState();
    _resumeMedia = MediaInterruptionCoordinator.instance.pausePlaying();
    _events
      ..on<ParticipantConnectedEvent>((_) => _peersChanged())
      ..on<ParticipantDisconnectedEvent>((_) => _peersChanged())
      ..on<RoomReconnectingEvent>((_) => _set(() => _reconnecting = true))
      ..on<RoomReconnectedEvent>((_) => _set(() => _reconnecting = false))
      ..on<RoomDisconnectedEvent>((_) => _end('disconnected'));
    _tick = Timer.periodic(const Duration(seconds: 1), (_) => _onTick());
    unawaited(_connect());
  }

  @override
  void dispose() {
    _tick.cancel();
    _closeLeg('closed');
    unawaited(_events.dispose());
    unawaited(_room.disconnect().whenComplete(_room.dispose));
    _resumeMedia();
    super.dispose();
  }

  void _set(VoidCallback change) {
    if (mounted) setState(change);
  }

  Future<void> _connect() async {
    try {
      await _room.connect(widget.join.wsUrl!, widget.join.token!);
      await _room.localParticipant?.setMicrophoneEnabled(true);
      _set(() {
        _connected = true;
        _micOn = true;
      });
      _peersChanged();
    } catch (_) {
      _end('failed', message: 'The call could not connect. Please try again.');
    }
  }

  void _peersChanged() => _set(() {
        final others = _room.remoteParticipants.values.toList();
        if (others.isEmpty) {
          _peer = null;
          _answeredAt = null;
        } else {
          final name = others.first.name;
          _peer = (name.isEmpty ? widget.join.hostName ?? 'TBT Team' : name) +
              (others.length > 1 ? ' +${others.length - 1}' : '');
          _answeredAt ??= DateTime.now();
          _ringingSince = null;
        }
      });

  void _onTick() {
    final endsAt = widget.join.endsAt;
    if (endsAt != null && !getServerNow().isBefore(endsAt)) {
      _end('time_over', message: 'The call time is over.');
      return;
    }
    if (_connected && _peer == null) {
      final now = DateTime.now();
      _ringingSince ??= now;
      if (!_teamTold &&
          !_telling &&
          now.difference(_ringingSince!) >= _missedAfter &&
          (_tellAgainAt == null || now.isAfter(_tellAgainAt!))) {
        unawaited(_tellTeam());
      }
    }
    _set(() {});
  }

  Future<void> _tellTeam() async {
    _telling = true;
    try {
      _teamTold = await _api.reportMissedCall(widget.bookingId);
    } catch (_) {
      // Tried again below.
    }
    _telling = false;
    _tellAgainAt = DateTime.now().add(const Duration(seconds: 15));
  }

  void _closeLeg(String reason) {
    if (_ended) return;
    _ended = true;
    final leg = widget.join.legId;
    if (leg != null) {
      unawaited(_api.endCallLeg(leg, reason).catchError((_) {}));
    }
  }

  void _end(String reason, {String? message}) {
    if (_ended || !mounted) return;
    _closeLeg(reason);
    if (message != null) {
      ScaffoldMessenger.maybeOf(context)
          ?.showSnackBar(SnackBar(content: Text(message)));
    }
    Navigator.of(context).pop();
  }

  Future<void> _toggleMic() async {
    final next = !_micOn;
    await _room.localParticipant?.setMicrophoneEnabled(next);
    _set(() => _micOn = next);
  }

  String get _status {
    if (_reconnecting) return 'Reconnecting…';
    if (!_connected) return 'Connecting…';
    final since = _answeredAt;
    if (since == null) {
      return 'Ringing… waiting for ${widget.join.hostName ?? 'the host'} to join';
    }
    final s = DateTime.now().difference(since).inSeconds;
    String two(int v) => v.toString().padLeft(2, '0');
    return '${s >= 3600 ? '${s ~/ 3600}:' : ''}${two(s % 3600 ~/ 60)}:${two(s % 60)}';
  }

  @override
  Widget build(BuildContext context) {
    final name = _peer ?? widget.join.hostName ?? 'TBT Team';
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _end('hangup');
      },
      child: Scaffold(
        backgroundColor: const Color(0xFF062A25),
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(28),
            child: Column(children: [
              const Text('TBT VOICE CALL',
                  style: TextStyle(
                      color: Colors.white70, fontSize: 12, letterSpacing: 2)),
              const SizedBox(height: 4),
              Text(widget.join.title,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white, fontSize: 14)),
              const Spacer(),
              CircleAvatar(
                radius: 60,
                backgroundColor: const Color(0xFF128C7E),
                child: Text(name.characters.first.toUpperCase(),
                    style: const TextStyle(color: Colors.white, fontSize: 44)),
              ),
              const SizedBox(height: 20),
              Text(name,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                      color: Colors.white,
                      fontSize: 24,
                      fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(_status,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.white70, fontSize: 15)),
              if (_connected && !_micOn)
                const Padding(
                  padding: EdgeInsets.only(top: 8),
                  child: Text('You are muted',
                      style: TextStyle(color: Colors.white70)),
                ),
              if (_teamTold && _peer == null)
                const Padding(
                  padding: EdgeInsets.only(top: 14),
                  child: Text(
                    "No one has picked up yet. We've told the team. Stay on the line, or they will call you back.",
                    textAlign: TextAlign.center,
                    style: TextStyle(color: Colors.white),
                  ),
                ),
              const Spacer(),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                children: [
                  _button(_micOn ? Icons.mic : Icons.mic_off,
                      _micOn ? 'Mute' : 'Unmute', Colors.white24,
                      _connected ? _toggleMic : null),
                  _button(Icons.call_end, 'End', const Color(0xFFE53935),
                      () => _end('hangup')),
                ],
              ),
            ]),
          ),
        ),
      ),
    );
  }

  Widget _button(
          IconData icon, String label, Color color, VoidCallback? onTap) =>
      Column(mainAxisSize: MainAxisSize.min, children: [
        IconButton.filled(
          tooltip: label,
          onPressed: onTap,
          iconSize: 28,
          padding: const EdgeInsets.all(18),
          style: IconButton.styleFrom(
              backgroundColor: color, foregroundColor: Colors.white),
          icon: Icon(icon),
        ),
        const SizedBox(height: 6),
        Text(label, style: const TextStyle(color: Colors.white70)),
      ]);
}
