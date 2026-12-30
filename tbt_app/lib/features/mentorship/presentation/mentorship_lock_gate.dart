import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/exceptions/app_exception.dart';
import '../../../shared/theme/tbt_theme.dart';
import '../../../shared/theme/theme_tokens.dart';
import '../providers/mentorship_lock_provider.dart';

/// Shows [child] once the member has entered their password for this sign-in.
/// Until then the page behind it isn't built, so none of its numbers load.
class MentorshipLockGate extends ConsumerWidget {
  const MentorshipLockGate(
      {super.key, required this.child, this.appBar = false});

  final Widget child;

  /// For pages outside the app shell, which have no bar to go back with.
  final bool appBar;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lock = ref.watch(mentorshipLockProvider);
    if (!lock.isLoading && lock.valueOrNull?.locked == false) return child;
    return Scaffold(
      backgroundColor: Theme.of(context).scaffoldBackgroundColor,
      appBar: appBar ? AppBar(title: const Text('Mentorship')) : null,
      body: Center(
        child: lock.isLoading
            ? CircularProgressIndicator(color: context.tbt.accent)
            : lock.hasError
                ? _LoadError(
                    onRetry: () => ref.invalidate(mentorshipLockProvider))
                : _LockPrompt(hasPassword: lock.requireValue.hasPassword),
      ),
    );
  }
}

class _LoadError extends StatelessWidget {
  const _LoadError({required this.onRetry});
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(24),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text("We couldn't check your Mentorship access.",
              textAlign: TextAlign.center,
              style: TextStyle(color: context.tokens.textSecondary)),
          const SizedBox(height: 8),
          TextButton(onPressed: onRetry, child: const Text('Try again')),
        ]),
      );
}

class _LockPrompt extends ConsumerStatefulWidget {
  const _LockPrompt({required this.hasPassword});
  final bool hasPassword;

  @override
  ConsumerState<_LockPrompt> createState() => _LockPromptState();
}

class _LockPromptState extends ConsumerState<_LockPrompt> {
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  final _code = TextEditingController();

  /// Setting a new password with a WhatsApp code: none yet, or forgot it.
  late bool _creating = !widget.hasPassword;
  String? _sentTo;
  String? _error;
  bool _busy = false;
  bool _hidden = true;

  @override
  void dispose() {
    _password.dispose();
    _confirm.dispose();
    _code.dispose();
    super.dispose();
  }

  void _switchTo({required bool creating}) => setState(() {
        _creating = creating;
        _sentTo = null;
        _error = null;
        _password.clear();
        _confirm.clear();
        _code.clear();
      });

  Future<void> _run(Future<void> Function(MentorshipLockNotifier) action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action(ref.read(mentorshipLockProvider.notifier));
    } on AppException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'Something went wrong. Please try again.');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _sendCode() => _run((lock) async {
        final to = await lock.sendCode();
        if (mounted) setState(() => _sentTo = to);
      });

  /// What is wrong with the form, or null when it can be sent.
  String? get _problem {
    if (!_creating) return _password.text.isEmpty ? 'Enter your password.' : null;
    if (_code.text.length != 6) return 'Enter all 6 digits of the code.';
    if (_password.text.length < kMentorshipPasswordMin) {
      return 'Password must be at least $kMentorshipPasswordMin characters.';
    }
    if (_password.text != _confirm.text) return 'The two passwords do not match.';
    return null;
  }

  Future<void> _submit() async {
    if (_creating && _sentTo == null) return _sendCode();
    final problem = _problem;
    if (problem != null) return setState(() => _error = problem);
    await _run((lock) => _creating
        ? lock.setPassword(_code.text, _password.text)
        : lock.unlock(_password.text));
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    final accent = context.tbt.accent;
    final sent = _creating && _sentTo != null;
    final title = !_creating
        ? 'Enter your password'
        : widget.hasPassword
            ? 'Reset your password'
            : 'Create your password';
    final intro = !_creating
        ? 'Mentorship needs your TBT password. You only enter it once each time you sign in.'
        : sent
            ? 'We sent a 6-digit code to your WhatsApp $_sentTo.'
            : 'We will send a 6-digit code to your WhatsApp. Then choose a password for Mentorship.';
    final action = !_creating
        ? 'Open Mentorship'
        : sent
            ? 'Save password'
            : 'Send code on WhatsApp';

    return SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 420),
        child: Container(
          padding: const EdgeInsets.all(24),
          decoration: BoxDecoration(
            color: t.bgSurface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: t.borderCard),
          ),
          child: AutofillGroup(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Align(
                  alignment: Alignment.centerLeft,
                  child: CircleAvatar(
                    radius: 24,
                    backgroundColor: accent.withValues(alpha: 0.14),
                    child: Icon(Icons.lock_outline, color: accent, size: 22),
                  ),
                ),
                const SizedBox(height: 16),
                Semantics(
                  header: true,
                  child: Text(title,
                      style: TextStyle(
                          color: t.textPrimary,
                          fontSize: 22,
                          fontWeight: FontWeight.w700)),
                ),
                const SizedBox(height: 8),
                Text(intro,
                    style: TextStyle(
                        color: t.textSecondary, fontSize: 14, height: 1.5)),
                const SizedBox(height: 20),
                if (sent) ...[
                  TextField(
                    controller: _code,
                    enabled: !_busy,
                    keyboardType: TextInputType.number,
                    autofillHints: const [AutofillHints.oneTimeCode],
                    inputFormatters: [
                      FilteringTextInputFormatter.digitsOnly,
                      LengthLimitingTextInputFormatter(6),
                    ],
                    decoration: const InputDecoration(labelText: '6-digit code'),
                  ),
                  const SizedBox(height: 14),
                ],
                if (!_creating || sent) ...[
                  TextField(
                    controller: _password,
                    enabled: !_busy,
                    obscureText: _hidden,
                    enableSuggestions: false,
                    autocorrect: false,
                    autofillHints: [
                      _creating
                          ? AutofillHints.newPassword
                          : AutofillHints.password
                    ],
                    textInputAction:
                        _creating ? TextInputAction.next : TextInputAction.done,
                    onSubmitted: _creating ? null : (_) => _submit(),
                    decoration: InputDecoration(
                      labelText: _creating ? 'New password' : 'Password',
                      suffixIcon: IconButton(
                        tooltip: _hidden ? 'Show password' : 'Hide password',
                        icon: Icon(_hidden
                            ? Icons.visibility_off_outlined
                            : Icons.visibility_outlined),
                        onPressed: () => setState(() => _hidden = !_hidden),
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                ],
                if (sent) ...[
                  TextField(
                    controller: _confirm,
                    enabled: !_busy,
                    obscureText: _hidden,
                    enableSuggestions: false,
                    autocorrect: false,
                    autofillHints: const [AutofillHints.newPassword],
                    onSubmitted: (_) => _submit(),
                    decoration: const InputDecoration(
                        labelText: 'Type the password again'),
                  ),
                  const SizedBox(height: 14),
                ],
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 14),
                    child: Semantics(
                      liveRegion: true,
                      child: Text(_error!,
                          style: TextStyle(
                              color: Theme.of(context).colorScheme.error,
                              fontSize: 13)),
                    ),
                  ),
                FilledButton(
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(48),
                    backgroundColor: accent,
                    foregroundColor: Colors.white,
                  ),
                  onPressed: _busy ? null : _submit,
                  child: Text(_busy ? 'Please wait…' : action),
                ),
                const SizedBox(height: 8),
                Wrap(children: [
                  if (!_creating)
                    TextButton(
                      onPressed: _busy ? null : () => _switchTo(creating: true),
                      child: const Text('Forgot password?'),
                    ),
                  if (_creating && widget.hasPassword)
                    TextButton(
                      onPressed: _busy ? null : () => _switchTo(creating: false),
                      child: const Text('Back to password'),
                    ),
                  if (sent)
                    TextButton(
                      onPressed: _busy ? null : _sendCode,
                      child: const Text('Send a new code'),
                    ),
                ]),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
