import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../shared/providers/socket_provider.dart';
import '../../../shared/socket/socket_events.dart';
import '../../auth/domain/auth_state.dart';
import '../../auth/providers/auth_provider.dart';
import '../data/voice_call_audio.dart';
import '../data/voice_call_controller.dart';
import '../data/voice_call_service.dart';

/// Shows a ringing call over whatever screen the member is on. Mounted once,
/// above the router, so it covers every route and survives navigation.
class VoiceCallHost extends ConsumerStatefulWidget {
  const VoiceCallHost({super.key, required this.child});

  final Widget child;

  @override
  ConsumerState<VoiceCallHost> createState() => _VoiceCallHostState();
}

class _VoiceCallHostState extends ConsumerState<VoiceCallHost>
    with WidgetsBindingObserver {
  late final VoiceCallController _calls;
  late final SocketNotifier _socket;
  bool _foreground = true;

  @override
  void initState() {
    super.initState();
    // Registered before the router's own observer, so didPopRoute sees back first.
    WidgetsBinding.instance.addObserver(this);
    _calls = VoiceCallController(
      ref.read(voiceCallServiceProvider),
      JustAudioVoiceCallAudio(),
    );
    _socket = ref.read(socketNotifierProvider.notifier);
    _socket.on(kSocketVoiceCallChanged, _onChanged);
    ref.listenManual<AsyncValue<AuthState>>(
      authNotifierProvider,
      (_, __) => _sync(),
      fireImmediately: true,
    );
  }

  void _onChanged(dynamic _) => unawaited(_calls.check());

  void _sync() {
    final step = ref.read(authNotifierProvider).valueOrNull?.step;
    if (step == AuthStep.authenticated) {
      _calls.setActive(_foreground);
    } else if (step == AuthStep.idle) {
      _calls.reset();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _foreground = true;
    } else if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached) {
      _foreground = false;
    } else {
      return; // `inactive` is a passing state (e.g. the notification shade).
    }
    _sync();
  }

  /// Back must not leave the screen underneath a call.
  @override
  Future<bool> didPopRoute() async => _calls.call != null;

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _socket.off(kSocketVoiceCallChanged, _onChanged);
    _calls.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        widget.child,
        ListenableBuilder(
          listenable: _calls,
          builder: (_, __) {
            final call = _calls.call;
            if (call == null) return const SizedBox.shrink();
            return Positioned.fill(
              child: VoiceCallScreen(
                key: ValueKey(call.id),
                call: call,
                answered: _calls.answered,
                heardSeconds: () => _calls.heardSeconds,
                onAnswer: () => unawaited(_calls.answer()),
                onDecline: _calls.decline,
                onHangUp: _calls.hangUp,
              ),
            );
          },
        ),
      ],
    );
  }
}

class VoiceCallScreen extends StatefulWidget {
  const VoiceCallScreen({
    super.key,
    required this.call,
    required this.answered,
    required this.heardSeconds,
    required this.onAnswer,
    required this.onDecline,
    required this.onHangUp,
  });

  final IncomingVoiceCall call;
  final bool answered;
  final int Function() heardSeconds;
  final VoidCallback onAnswer;
  final VoidCallback onDecline;
  final VoidCallback onHangUp;

  @override
  State<VoiceCallScreen> createState() => _VoiceCallScreenState();
}

class _VoiceCallScreenState extends State<VoiceCallScreen> {
  Timer? _tick;

  @override
  void initState() {
    super.initState();
    var n = 0;
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (widget.answered) {
        setState(() {}); // moves the clock
      } else if (n++ % 2 == 0) {
        unawaited(HapticFeedback.vibrate());
      }
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  static String _clock(int s) => '${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')}';

  @override
  Widget build(BuildContext context) {
    final call = widget.call;
    final status = widget.answered
        ? 'On call · ${_clock(widget.heardSeconds())} / ${_clock(call.audioSeconds)}'
        : 'Incoming voice call';
    return Material(
      child: DecoratedBox(
        decoration: const BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Color(0xFF1C1C1E), Color(0xFF0B0B0C)],
          ),
        ),
        child: SafeArea(
          child: SizedBox(
            width: double.infinity,
            child: Column(
              children: [
                Expanded(
                  child: Center(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.symmetric(horizontal: 24),
                      child: Column(
                        children: [
                          Container(
                            width: 112,
                            height: 112,
                            padding: const EdgeInsets.all(12),
                            decoration: const BoxDecoration(
                              color: Colors.white,
                              shape: BoxShape.circle,
                            ),
                            child: Image.asset('assets/images/tbt_logo.webp'),
                          ),
                          const SizedBox(height: 24),
                          const Text(
                            'Tamil Business Tribe',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 24,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Text(
                            call.title,
                            textAlign: TextAlign.center,
                            style: const TextStyle(
                              color: Colors.white70,
                              fontSize: 16,
                            ),
                          ),
                          const SizedBox(height: 14),
                          Text(
                            status,
                            style: const TextStyle(
                              color: Colors.white70,
                              fontSize: 14,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.only(bottom: 48),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                    children: [
                      _CallButton(
                        label: widget.answered ? 'End call' : 'Decline',
                        icon: Icons.call_end,
                        color: const Color(0xFFDC2626),
                        onTap: widget.answered
                            ? widget.onHangUp
                            : widget.onDecline,
                      ),
                      if (!widget.answered)
                        _CallButton(
                          label: 'Answer',
                          icon: Icons.call,
                          color: const Color(0xFF16A34A),
                          onTap: widget.onAnswer,
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _CallButton extends StatelessWidget {
  const _CallButton({
    required this.label,
    required this.icon,
    required this.color,
    required this.onTap,
  });

  final String label;
  final IconData icon;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return MergeSemantics(
      child: Semantics(
        button: true,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Material(
              color: color,
              shape: const CircleBorder(),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: onTap,
                child: SizedBox(
                  width: 68,
                  height: 68,
                  child: Icon(icon, color: Colors.white, size: 30),
                ),
              ),
            ),
            const SizedBox(height: 8),
            Text(
              label,
              style: const TextStyle(color: Colors.white70, fontSize: 13),
            ),
          ],
        ),
      ),
    );
  }
}
