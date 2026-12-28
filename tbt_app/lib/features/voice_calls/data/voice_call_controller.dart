import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../../shared/media/media_interruption_coordinator.dart';
import 'voice_call_service.dart';

/// Sounds of a call. An interface so the controller is tested without a device.
abstract class VoiceCallAudio {
  Future<void> startRingtone();
  Future<void> stopRingtone();

  /// Plays the recording; completes when it has finished, throws if it cannot
  /// be played.
  Future<void> playRecording(String url);
  int get heardSeconds;
  Future<void> stopRecording();
  Future<void> dispose();
}

/// Rings and plays in-app voice calls while the app is open. Same rules as
/// user-web's `IncomingVoiceCall.tsx`: the server decides what is ringing, the
/// socket event only makes the app ask sooner, and the timer set from
/// `checkInSeconds` is what guarantees the call is noticed.
class VoiceCallController extends ChangeNotifier {
  VoiceCallController(this._api, this._audio);

  final VoiceCallApi _api;
  final VoiceCallAudio _audio;

  /// While ringing, how often to ask whether it was answered elsewhere.
  static const _ringingCheck = Duration(seconds: 5);
  static const _retry = Duration(seconds: 60);

  IncomingVoiceCall? _call;
  bool _answered = false;
  bool _active = false;
  bool _disposed = false;
  int _run = 0;
  Timer? _checkTimer;
  Timer? _ringTimer;
  Future<void> _answerSent = Future.value();
  VoidCallback _resumeMedia = () {};
  final Set<String> _handled = {};

  IncomingVoiceCall? get call => _call;
  bool get answered => _answered;
  int get heardSeconds => _audio.heardSeconds;

  /// Signed in and in the foreground: calls may ring. Turning it off stops a
  /// ringing call; one already answered keeps playing.
  void setActive(bool value) {
    if (_active == value) return;
    _active = value;
    if (value) {
      unawaited(check());
    } else {
      _run++;
      _checkTimer?.cancel();
      // Not marked as handled: it rings again if the member comes back in time.
      if (_call != null && !_answered) _close(handled: false);
    }
  }

  /// Signed out: nothing may keep playing.
  void reset() {
    setActive(false);
    if (_call != null) _close();
  }

  Future<void> check() async {
    if (!_active || _answered) return;
    final mine = ++_run;
    _checkTimer?.cancel();
    var wait = _retry;
    try {
      final res = await _api.incoming();
      if (_disposed || mine != _run || !_active || _answered) return;
      wait = Duration(seconds: res.checkInSeconds);
      final next = res.call;
      if (_call != null && next?.id != _call!.id) _close(recheck: false);
      if (next != null && _call == null && !_handled.contains(next.id)) {
        _ring(next);
      }
    } catch (_) {
      // Offline or signed out: ask again later.
    }
    if (_disposed || mine != _run || !_active || _answered) return;
    _checkTimer = Timer(_call != null ? _ringingCheck : wait, check);
  }

  void _ring(IncomingVoiceCall c) {
    _call = c;
    MediaInterruptionCoordinator.instance.suppress('voice-call');
    _resumeMedia = MediaInterruptionCoordinator.instance.pausePlaying();
    unawaited(_audio.startRingtone().catchError((_) {}));
    unawaited(_api.ringing(c.id).catchError((_) {}));
    _ringTimer = Timer(Duration(seconds: c.secondsLeft), () {
      if (!_answered) _close();
    });
    notifyListeners();
  }

  Future<void> answer() async {
    final c = _call;
    if (c == null || _answered) return;
    _answered = true;
    _ringTimer?.cancel();
    _checkTimer?.cancel();
    notifyListeners();
    _answerSent = _sendAnswer(c);
    try {
      await _audio.stopRingtone();
      if (_call?.id != c.id) return;
      await _audio.playRecording(c.audioUrl);
    } catch (_) {
      // Could not be played: end the call below.
    }
    if (_call?.id == c.id) hangUp();
  }

  Future<void> _sendAnswer(IncomingVoiceCall c) async {
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        // Answered on another device, or the team stopped the call.
        if (!await _api.answer(c.id) && _call?.id == c.id) _close();
        return;
      } catch (_) {
        // Network trouble: try once more, and let the member listen anyway.
      }
    }
  }

  void decline() {
    final c = _call;
    if (c == null || _answered) return;
    unawaited(_api.decline(c.id).catchError((_) {}));
    _close();
  }

  /// The recording finished or the member hung up.
  void hangUp() {
    final c = _call;
    if (c == null || !_answered) return;
    final seconds = _audio.heardSeconds;
    unawaited(
      _answerSent.then((_) => _api.end(c.id, seconds)).catchError((_) {}),
    );
    _close();
  }

  void _close({bool handled = true, bool recheck = true}) {
    final c = _call;
    if (c == null) return;
    if (handled) _handled.add(c.id);
    final wasAnswered = _answered;
    _call = null;
    _answered = false;
    _ringTimer?.cancel();
    unawaited(_audio.stopRingtone().catchError((_) {}));
    if (wasAnswered) unawaited(_audio.stopRecording().catchError((_) {}));
    MediaInterruptionCoordinator.instance.unsuppress('voice-call');
    _resumeMedia();
    _resumeMedia = () {};
    if (!_disposed) notifyListeners();
    if (_active && recheck && !_disposed) unawaited(check());
  }

  @override
  void dispose() {
    _active = false;
    _disposed = true;
    _checkTimer?.cancel();
    if (_call != null) _close(recheck: false);
    unawaited(_audio.dispose().catchError((_) {}));
    super.dispose();
  }
}
