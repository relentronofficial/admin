import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:path_provider/path_provider.dart';
import 'package:record/record.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../theme/design_constants.dart';
import '../theme/theme_tokens.dart';
import 'voice_note_player.dart';
import 'voice_notes.dart';

/// Takes the place of a chat's input row while a voice note is recorded. It
/// starts recording at once and has no time limit: send, stop to listen first,
/// or delete. If sending fails the recording stays, ready to send again.
class VoiceNoteBar extends StatefulWidget {
  const VoiceNoteBar({super.key, required this.onSend, required this.onClose});

  /// Uploads and sends; throws when it didn't work.
  final Future<void> Function(File file, Duration duration) onSend;
  final VoidCallback onClose;

  @override
  State<VoiceNoteBar> createState() => _VoiceNoteBarState();
}

class _VoiceNoteBarState extends State<VoiceNoteBar> {
  final _recorder = Record();
  final _clock = Stopwatch();
  Timer? _ticker;
  bool _recording = false;
  bool _sending = false;
  File? _file;
  Duration _length = Duration.zero;
  String? _problem;

  @override
  void initState() {
    super.initState();
    _start();
  }

  @override
  void dispose() {
    _ticker?.cancel();
    WakelockPlus.disable().ignore();
    _recorder.dispose();
    // A recording being sent is deleted by _send when it is done.
    if (!_sending) _delete(_file);
    super.dispose();
  }

  void _delete(File? f) => f?.delete().then((_) {}, onError: (_) {});

  Future<void> _start() async {
    try {
      if (!await _recorder.hasPermission()) {
        if (mounted) setState(() => _problem = 'Allow the microphone in your phone settings to record.');
        return;
      }
      final dir = await getTemporaryDirectory();
      final path = '${dir.path}${Platform.pathSeparator}voice_${DateTime.now().millisecondsSinceEpoch}.m4a';
      if (!mounted) return;
      await _recorder.start(path: path, encoder: AudioEncoder.aacLc, bitRate: 48000);
      if (!mounted) return;
      _file = File(path);
      _clock.start();
      // A locked phone would stop the microphone.
      WakelockPlus.enable().ignore();
      _ticker = Timer.periodic(const Duration(milliseconds: 250), (_) => setState(() {}));
      setState(() => _recording = true);
    } catch (_) {
      if (mounted) setState(() => _problem = "The microphone couldn't be started.");
    }
  }

  Future<void> _stop() async {
    if (!_recording) return;
    _ticker?.cancel();
    _clock.stop();
    _length = _clock.elapsed;
    await _recorder.stop();
    WakelockPlus.disable().ignore();
    if (mounted) setState(() => _recording = false);
  }

  Future<void> _discard() async {
    await _stop();
    widget.onClose();
  }

  Future<void> _send() async {
    if (_sending) return;
    await _stop();
    final file = _file;
    if (file == null || !mounted) return;
    setState(() {
      _sending = true;
      _problem = null;
    });
    try {
      await widget.onSend(file, _length);
      _delete(file);
      if (mounted) widget.onClose();
    } catch (_) {
      if (!mounted) {
        _delete(file);
        return;
      }
      setState(() {
        _sending = false;
        _problem = "Couldn't send. Check your connection and try again.";
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final time = TextStyle(
        color: tokens.textPrimary, fontWeight: FontWeight.w600, fontFeatures: const [FontFeature.tabularFigures()]);
    return Container(
      color: tokens.bgSurface,
      padding: const EdgeInsets.fromLTRB(8, 10, 12, 10),
      child: SafeArea(
        top: false,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                IconButton(
                  tooltip: 'Delete voice note',
                  onPressed: _sending ? null : _discard,
                  icon: Icon(Icons.delete_outline_rounded, color: tokens.textMuted),
                ),
                if (_recording) ...[
                  const Icon(Icons.fiber_manual_record_rounded, color: Color(0xFFEF4444), size: 14),
                  const SizedBox(width: 8),
                  Text(formatVoiceDuration(_clock.elapsed), style: time),
                  const SizedBox(width: 8),
                  Expanded(child: Text('Recording', style: TextStyle(color: tokens.textMuted, fontSize: 12))),
                  IconButton(
                    tooltip: 'Stop and listen',
                    onPressed: _stop,
                    icon: const Icon(Icons.stop_circle_outlined, color: Color(0xFFEF4444)),
                  ),
                ] else if (_sending)
                  Expanded(child: Text('Sending voice note…', style: TextStyle(color: tokens.textMuted, fontSize: 13)))
                else if (_file != null)
                  Expanded(child: VoiceNotePlayer(source: _file!.path, isFile: true, duration: _length))
                else
                  const Spacer(),
                const SizedBox(width: 8),
                IconButton.filled(
                  tooltip: 'Send voice note',
                  style: IconButton.styleFrom(backgroundColor: kColorAccent, minimumSize: const Size(48, 48)),
                  onPressed: _file == null || _sending ? null : _send,
                  icon: _sending
                      ? const SizedBox(
                          width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                      : const Icon(Icons.send_rounded, color: Colors.white, size: 18),
                ),
              ],
            ),
            if (_problem != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 4, 12, 0),
                child: Text(_problem!, style: const TextStyle(color: Color(0xFFEF4444), fontSize: 12)),
              ),
          ],
        ),
      ),
    );
  }
}
