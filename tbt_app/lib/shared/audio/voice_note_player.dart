import 'dart:async';

import 'package:flutter/material.dart';
import 'package:just_audio/just_audio.dart';

import '../theme/design_constants.dart';
import '../theme/theme_tokens.dart';
import 'voice_notes.dart';

/// Plays a voice note of any length: play/pause, drag to a point, speed.
/// [source] is a URL or, with [isFile], the path of a recording on this phone.
class VoiceNotePlayer extends StatefulWidget {
  const VoiceNotePlayer({super.key, required this.source, this.isFile = false, this.duration});
  final String source;
  final bool isFile;
  final Duration? duration;

  @override
  State<VoiceNotePlayer> createState() => _VoiceNotePlayerState();
}

class _VoiceNotePlayerState extends State<VoiceNotePlayer> {
  static _VoiceNotePlayerState? _current;

  AudioPlayer? _player;
  final _subs = <StreamSubscription<dynamic>>[];
  late Duration? _duration = widget.duration ?? voiceNoteDuration(widget.source);
  Duration _position = Duration.zero;
  bool _playing = false;
  bool _loading = false;
  bool _failed = false;
  double _speed = 1;

  @override
  void didUpdateWidget(VoiceNotePlayer old) {
    super.didUpdateWidget(old);
    if (old.source == widget.source) return;
    _release();
    _duration = widget.duration ?? voiceNoteDuration(widget.source);
    _position = Duration.zero;
    _playing = _loading = _failed = false;
  }

  @override
  void dispose() {
    _release();
    super.dispose();
  }

  void _release() {
    for (final s in _subs) {
      s.cancel();
    }
    _subs.clear();
    _player?.dispose();
    _player = null;
    if (_current == this) _current = null;
  }

  Future<void> _toggle() async {
    if (_loading) return;
    if (_playing) {
      await _player?.pause();
      return;
    }
    if (_current != this) await _current?._player?.pause();
    _current = this;
    try {
      if (_player == null) {
        setState(() {
          _loading = true;
          _failed = false;
        });
        final p = _player = AudioPlayer();
        final d = widget.isFile
            ? await p.setFilePath(widget.source)
            : await p.setUrl(voiceNoteSource(widget.source));
        if (!mounted || _player != p) return;
        await p.setSpeed(_speed);
        _subs.add(p.positionStream.listen((v) {
          if (mounted) setState(() => _position = v);
        }));
        _subs.add(p.playerStateStream.listen((s) {
          if (!mounted) return;
          final done = s.processingState == ProcessingState.completed;
          setState(() => _playing = s.playing && !done);
          if (done) {
            p.pause();
            p.seek(Duration.zero);
          }
        }));
        setState(() {
          _duration = d ?? _duration;
          _loading = false;
        });
      }
      unawaited(_player!.play());
    } catch (_) {
      _release();
      if (mounted) {
        setState(() {
          _loading = false;
          _failed = true;
        });
      }
    }
  }

  void _nextSpeed() {
    setState(() => _speed = _speed == 1 ? 1.5 : _speed == 1.5 ? 2 : 1);
    _player?.setSpeed(_speed);
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final total = _duration?.inMilliseconds ?? 0;
    final at = _position.inMilliseconds.clamp(0, total);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
      decoration: BoxDecoration(
        color: tokens.bgInput,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: tokens.borderCard),
      ),
      child: Row(
        children: [
          IconButton.filled(
            tooltip: _playing ? 'Pause' : 'Play voice note',
            style: IconButton.styleFrom(backgroundColor: kColorAccent),
            onPressed: _toggle,
            icon: _loading
                ? const SizedBox(
                    width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                : Icon(_playing ? Icons.pause_rounded : Icons.play_arrow_rounded, color: Colors.white, size: 20),
          ),
          Expanded(
            child: _failed
                ? Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    child: Text("Couldn't play this voice note. Tap to try again.",
                        style: TextStyle(color: tokens.textMuted, fontSize: 11)),
                  )
                : SliderTheme(
                    data: SliderTheme.of(context).copyWith(
                      trackHeight: 3,
                      overlayShape: const RoundSliderOverlayShape(overlayRadius: 12),
                      thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 6),
                    ),
                    child: Slider(
                      value: total == 0 ? 0 : at / total,
                      activeColor: kColorAccent,
                      onChanged: total == 0 || _player == null
                          ? null
                          : (v) => _player!.seek(Duration(milliseconds: (v * total).round())),
                    ),
                  ),
          ),
          if (!_failed) ...[
            Text(
              formatVoiceDuration(_position > Duration.zero ? _position : (_duration ?? Duration.zero)),
              style: TextStyle(
                  color: tokens.textMuted, fontSize: 11, fontFeatures: const [FontFeature.tabularFigures()]),
            ),
            TextButton(
              onPressed: _nextSpeed,
              style: TextButton.styleFrom(minimumSize: const Size(40, 36), padding: EdgeInsets.zero),
              child: Text(_speed == 1 ? '1×' : _speed == 1.5 ? '1.5×' : '2×',
                  style: const TextStyle(color: kColorAccent, fontSize: 11, fontWeight: FontWeight.w700)),
            ),
          ],
        ],
      ),
    );
  }
}
