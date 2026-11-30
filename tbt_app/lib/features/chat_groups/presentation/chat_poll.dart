// Group chat polls: the poll inside a message bubble and the create-poll sheet.

import 'package:flutter/material.dart';

import '../../../core/exceptions/app_exception.dart';
import '../../../shared/theme/design_constants.dart';
import '../../../shared/theme/theme_tokens.dart';
import '../domain/chat_group_models.dart';

const _kVoted = Color(0xFF22C55E);
const _kMaxOptions = 12;

/// Tap to vote, live counts, and who voted on request.
class ChatPollView extends StatefulWidget {
  const ChatPollView({
    super.key,
    required this.poll,
    required this.meId,
    required this.onVote,
    this.enabled = true,
  });

  final ChatGroupPoll poll;
  final String? meId;

  /// Saves the member's full selection (empty withdraws the vote).
  final Future<void> Function(List<String> optionIds) onVote;
  final bool enabled;

  @override
  State<ChatPollView> createState() => _ChatPollViewState();
}

class _ChatPollViewState extends State<ChatPollView> {
  bool _showVoters = false;

  /// The choice being saved, shown straight away. Null when idle.
  List<String>? _pending;

  Future<void> _choose(String id, List<String> mine) async {
    final next = mine.contains(id)
        ? mine.where((x) => x != id).toList()
        : widget.poll.allowMultiple
            ? [...mine, id]
            : [id];
    setState(() => _pending = next);
    try {
      await widget.onVote(next);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Could not save your vote.'),
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _pending = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final poll = widget.poll;
    final saved = poll.votesOf(widget.meId);
    final mine = _pending ?? saved;
    int countOf(ChatGroupPollOption o) =>
        o.voters.length +
        (mine.contains(o.id) ? 1 : 0) -
        (saved.contains(o.id) ? 1 : 0);
    var top = 1;
    for (final o in poll.options) {
      if (countOf(o) > top) top = countOf(o);
    }
    final people = poll.totalVoters +
        (mine.isNotEmpty ? 1 : 0) -
        (saved.isNotEmpty ? 1 : 0);
    final small = TextStyle(color: tokens.textMuted, fontSize: 11);

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            poll.question,
            style: TextStyle(
              color: tokens.textPrimary,
              fontSize: 15,
              fontWeight: FontWeight.w700,
            ),
          ),
          Text(
            poll.allowMultiple ? 'Select one or more' : 'Select one',
            style: small,
          ),
          const SizedBox(height: 4),
          for (final o in poll.options)
            Semantics(
              button: true,
              checked: mine.contains(o.id),
              child: InkWell(
                onTap: widget.enabled && widget.meId != null && _pending == null
                    ? () => _choose(o.id, mine)
                    : null,
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(
                        mine.contains(o.id)
                            ? Icons.check_circle_rounded
                            : Icons.radio_button_unchecked_rounded,
                        size: 20,
                        color: mine.contains(o.id) ? _kVoted : tokens.textMuted,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    o.text,
                                    style: TextStyle(
                                      color: tokens.textPrimary,
                                      fontSize: 14,
                                    ),
                                  ),
                                ),
                                Text('${countOf(o)}', style: small),
                              ],
                            ),
                            const SizedBox(height: 4),
                            ClipRRect(
                              borderRadius: BorderRadius.circular(4),
                              child: LinearProgressIndicator(
                                value: countOf(o) / top,
                                minHeight: 6,
                                color: _kVoted,
                                backgroundColor: tokens.borderCard,
                              ),
                            ),
                            if (_showVoters && o.voters.isNotEmpty)
                              Padding(
                                padding: const EdgeInsets.only(top: 3),
                                child: Text(
                                  o.voters
                                      .map((v) => v.memberId == widget.meId
                                          ? 'You'
                                          : v.name)
                                      .join(', '),
                                  style: small,
                                ),
                              ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          Row(
            children: [
              Expanded(
                child: Text(
                  '$people ${people == 1 ? 'person' : 'people'} voted',
                  style: small,
                ),
              ),
              if (poll.totalVoters > 0)
                GestureDetector(
                  onTap: () => setState(() => _showVoters = !_showVoters),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Text(
                      _showVoters ? 'Hide votes' : 'View votes',
                      style: const TextStyle(
                        color: kColorAccent,
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Opens the create-poll sheet. [onSend] throws when the poll was not sent;
/// the sheet then stays open with the text.
Future<void> showCreatePollSheet(
  BuildContext context, {
  required Future<void> Function(
    String question,
    List<String> options,
    bool allowMultiple,
  ) onSend,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: context.tokens.bgSurface,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
    ),
    builder: (_) => _CreatePollSheet(onSend: onSend),
  );
}

class _CreatePollSheet extends StatefulWidget {
  const _CreatePollSheet({required this.onSend});
  final Future<void> Function(String, List<String>, bool) onSend;

  @override
  State<_CreatePollSheet> createState() => _CreatePollSheetState();
}

class _CreatePollSheetState extends State<_CreatePollSheet> {
  final _question = TextEditingController();
  final _options = [TextEditingController(), TextEditingController()];
  bool _allowMultiple = true;
  bool _sending = false;
  String? _error;

  @override
  void dispose() {
    _question.dispose();
    for (final c in _options) {
      c.dispose();
    }
    super.dispose();
  }

  List<String> get _filled =>
      _options.map((c) => c.text.trim()).where((t) => t.isNotEmpty).toList();

  bool get _duplicate {
    final filled = _filled;
    return filled.map((t) => t.toLowerCase()).toSet().length != filled.length;
  }

  // Typing in the last box adds the next one, as in WhatsApp.
  void _onOptionChanged(String _) {
    setState(() {
      if (_options.length < _kMaxOptions &&
          _options.last.text.trim().isNotEmpty) {
        _options.add(TextEditingController());
      }
    });
  }

  Future<void> _submit() async {
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      await widget.onSend(_question.text.trim(), _filled, _allowMultiple);
      if (mounted) Navigator.of(context).pop();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _sending = false;
        _error = e is AppException ? e.message : 'Could not send the poll.';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final canSend = !_sending &&
        _question.text.trim().isNotEmpty &&
        _filled.length >= 2 &&
        !_duplicate;
    InputDecoration field(String hint) => InputDecoration(
          hintText: hint,
          hintStyle: TextStyle(color: tokens.textMuted, fontSize: 14),
          counterText: '',
          isDense: true,
        );
    final text = TextStyle(color: tokens.textPrimary, fontSize: 14);

    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(
            16, 16, 16, 16 + MediaQuery.viewInsetsOf(context).bottom),
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                'Create poll',
                style: TextStyle(
                  color: tokens.textPrimary,
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                key: const ValueKey('poll-question'),
                controller: _question,
                autofocus: true,
                maxLength: 255,
                style: text,
                decoration: field('Ask a question'),
                onChanged: (_) => setState(() {}),
              ),
              const SizedBox(height: 16),
              for (var i = 0; i < _options.length; i++)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: TextField(
                    key: ValueKey('poll-option-$i'),
                    controller: _options[i],
                    maxLength: 100,
                    style: text,
                    decoration: field('Add an option'),
                    onChanged: _onOptionChanged,
                  ),
                ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                activeColor: kColorAccent,
                title: Text('Allow multiple answers', style: text),
                value: _allowMultiple,
                onChanged: (v) => setState(() => _allowMultiple = v),
              ),
              if (_duplicate || _error != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Text(
                    _duplicate ? 'Each option must be different.' : _error!,
                    style: const TextStyle(color: kColorAccent, fontSize: 12),
                  ),
                ),
              FilledButton(
                style: FilledButton.styleFrom(backgroundColor: kColorAccent),
                onPressed: canSend ? _submit : null,
                child: Text(_sending ? 'Sending…' : 'Send poll'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
