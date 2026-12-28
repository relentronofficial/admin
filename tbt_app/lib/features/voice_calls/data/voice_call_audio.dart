import 'dart:async';

import 'package:just_audio/just_audio.dart';

import 'voice_call_controller.dart';

class JustAudioVoiceCallAudio implements VoiceCallAudio {
  static const _ringtoneAsset = 'assets/audio/voice-call-ringtone.mp3';

  /// Created on first use, so an app that never gets a call opens no players.
  AudioPlayer? _ringtone;
  AudioPlayer? _recording;
  bool _wantRingtone = false;

  @override
  Future<void> startRingtone() async {
    _wantRingtone = true;
    final p = _ringtone ??= AudioPlayer();
    await p.setAsset(_ringtoneAsset);
    await p.setLoopMode(LoopMode.one);
    // Answered or declined while it was loading.
    if (!_wantRingtone) return;
    await p.play();
  }

  @override
  Future<void> stopRingtone() async {
    _wantRingtone = false;
    await _ringtone?.stop();
  }

  @override
  Future<void> playRecording(String url) async {
    final p = AudioPlayer();
    _recording = p;
    await p.setUrl(url);
    if (_recording != p) return;
    // Completes when the recording ends or is stopped.
    await p.play();
  }

  @override
  int get heardSeconds => _recording?.position.inSeconds ?? 0;

  @override
  Future<void> stopRecording() async {
    final p = _recording;
    _recording = null;
    await p?.dispose();
  }

  @override
  Future<void> dispose() async {
    await _ringtone?.dispose();
    await stopRecording();
  }
}
