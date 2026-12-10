import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

import '../utils/chat_links.dart';

/// Message text with tappable http(s) links. Our own lesson links open the
/// in-app player (see [openChatLink]); other links open in the browser.
class LinkifiedChatText extends StatefulWidget {
  const LinkifiedChatText(this.text, {super.key, required this.style, this.linkColor});
  final String text;
  final TextStyle style;
  final Color? linkColor;

  @override
  State<LinkifiedChatText> createState() => _LinkifiedChatTextState();
}

class _LinkifiedChatTextState extends State<LinkifiedChatText> {
  static final _url = RegExp(r'https?://[^\s<]+');
  static final _trailing = RegExp(r'''[.,!?;:'")\]}>*_~]+$''');
  final List<TapGestureRecognizer> _recognizers = [];

  void _clear() {
    for (final r in _recognizers) {
      r.dispose();
    }
    _recognizers.clear();
  }

  @override
  void dispose() {
    _clear();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    _clear();
    final text = widget.text;
    final spans = <InlineSpan>[];
    var last = 0;
    for (final m in _url.allMatches(text)) {
      var url = m.group(0)!;
      final trail = _trailing.firstMatch(url)?.group(0) ?? '';
      if (trail.isNotEmpty) url = url.substring(0, url.length - trail.length);
      if (url.isEmpty) continue;
      if (m.start > last) spans.add(TextSpan(text: text.substring(last, m.start)));
      final rec = TapGestureRecognizer()..onTap = () => openChatLink(context, url);
      _recognizers.add(rec);
      spans.add(TextSpan(
        text: url,
        recognizer: rec,
        style: TextStyle(
          color: widget.linkColor ?? Colors.blue[300],
          decoration: TextDecoration.underline,
        ),
      ));
      last = m.start + url.length;
    }
    if (last < text.length) spans.add(TextSpan(text: text.substring(last)));
    return Text.rich(TextSpan(style: widget.style, children: spans));
  }
}
