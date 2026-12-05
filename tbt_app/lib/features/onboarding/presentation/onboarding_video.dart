import 'dart:convert';

import 'package:better_player_plus/better_player_plus.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../domain/onboarding_video_rules.dart';

/// Builds a step's player. A provider so tests can replace the native players.
final onboardingVideoBuilderProvider =
    Provider<Widget Function(String url, VoidCallback onWatched)>(
  (ref) => (url, onWatched) => OnboardingVideo(url: url, onWatched: onWatched),
);

/// A step's video: the Bunny player for Bunny Stream embeds (what the admin
/// panel uploads), the native player for plain HLS / MP4 files. [onWatched] is
/// called once, at 80 % or when the video ends.
class OnboardingVideo extends StatefulWidget {
  const OnboardingVideo({super.key, required this.url, required this.onWatched});
  final String url;
  final VoidCallback onWatched;

  @override
  State<OnboardingVideo> createState() => _OnboardingVideoState();
}

class _OnboardingVideoState extends State<OnboardingVideo> {
  BetterPlayerController? _player;
  WebViewController? _webView;
  bool _reported = false;

  @override
  void initState() {
    super.initState();
    final embed = bunnyEmbedUrl(widget.url);
    if (embed != null) {
      _webView = WebViewController()
        ..setJavaScriptMode(JavaScriptMode.unrestricted)
        ..setBackgroundColor(Colors.black)
        ..addJavaScriptChannel('OnboardingVideoChannel',
            onMessageReceived: (m) {
          if (isWatchedMessage(m.message)) _report();
        })
        ..loadHtmlString(_wrapperHtml(embed));
    } else {
      _player = BetterPlayerController(
        const BetterPlayerConfiguration(aspectRatio: 16 / 9, autoPlay: false),
        betterPlayerDataSource: BetterPlayerDataSource(
            BetterPlayerDataSourceType.network, widget.url.trim()),
      )..addEventsListener(_onPlayerEvent);
    }
  }

  void _report() {
    if (_reported || !mounted) return;
    _reported = true;
    widget.onWatched();
  }

  void _onPlayerEvent(BetterPlayerEvent event) {
    switch (event.betterPlayerEventType) {
      case BetterPlayerEventType.finished:
        _report();
      case BetterPlayerEventType.progress:
        final position = event.parameters?['progress'];
        final total = event.parameters?['duration'] ??
            _player?.videoPlayerController?.value.duration;
        if (position is Duration &&
            total is Duration &&
            isWatched(position.inMilliseconds / 1000,
                total.inMilliseconds / 1000)) {
          _report();
        }
      default:
        break;
    }
  }

  @override
  void dispose() {
    _player?.removeEventsListener(_onPlayerEvent);
    _player?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: AspectRatio(
          aspectRatio: 16 / 9,
          child: _webView != null
              ? WebViewWidget(controller: _webView!)
              : BetterPlayer(controller: _player!),
        ),
      );
}

/// Bunny's player (player.js protocol) sends nothing until it is subscribed
/// to; messages are passed on only from the player itself.
String _wrapperHtml(String embedUrl) {
  final src = const HtmlEscape(HtmlEscapeMode.attribute).convert(embedUrl);
  final origin = Uri.parse(embedUrl).origin;
  return '''
<!DOCTYPE html>
<html>
<head><meta name="viewport" content="width=device-width, initial-scale=1">
<style>*{margin:0;padding:0;box-sizing:border-box}html,body,iframe{width:100%;height:100%;border:0;background:#000;display:block}</style>
</head>
<body>
<iframe id="p" src="$src" allow="accelerometer;gyroscope;autoplay;encrypted-media;fullscreen" allowfullscreen></iframe>
<script>
var frame = document.getElementById('p');
function subscribe() {
  ['timeupdate', 'ended'].forEach(function (ev) {
    frame.contentWindow.postMessage(JSON.stringify({ context: 'player.js', method: 'addEventListener', value: ev }), '$origin');
  });
}
frame.addEventListener('load', subscribe);
window.addEventListener('message', function (e) {
  if (e.origin !== '$origin') return;
  var raw = typeof e.data === 'string' ? e.data : JSON.stringify(e.data);
  try { if (JSON.parse(raw).event === 'ready') subscribe(); } catch (x) { return; }
  OnboardingVideoChannel.postMessage(raw);
});
</script>
</body>
</html>''';
}
