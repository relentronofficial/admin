import 'dart:convert';

import 'package:better_player_plus/better_player_plus.dart';
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';

/// Share of a sign-up video that counts as watched. Same as the web wizard.
const kWatchedShare = 0.8;

bool isWatched(num position, num duration) =>
    duration > 0 && position / duration >= kWatchedShare;

/// The Bunny page to embed, or null when [url] is a plain video file/stream.
String? bunnyEmbedUrl(String url) {
  final uri = Uri.tryParse(url.trim());
  if (uri == null || !uri.host.endsWith('mediadelivery.net')) return null;
  return url.trim().replaceFirstMapped(
        RegExp(r'^https?://player\.mediadelivery\.net/play/(\d+)/([\w-]+)'),
        (m) => 'https://iframe.mediadelivery.net/embed/${m[1]}/${m[2]}',
      );
}

/// Reads one Bunny player message: true once the video counts as watched.
bool isWatchedMessage(String raw) {
  try {
    final msg = json.decode(raw);
    if (msg is! Map) return false;
    if (msg['event'] == 'ended') return true;
    final value = msg['value'];
    if (msg['event'] != 'timeupdate' || value is! Map) return false;
    final at = value['seconds'], of = value['duration'];
    return at is num && of is num && isWatched(at, of);
  } catch (_) {
    return false;
  }
}

/// A sign-up step's video. Calls [onWatched] once, when most of it has played.
class OnboardingVideo extends StatefulWidget {
  const OnboardingVideo({super.key, required this.url, required this.onWatched});

  final String url;
  final VoidCallback onWatched;

  @override
  State<OnboardingVideo> createState() => _OnboardingVideoState();
}

class _OnboardingVideoState extends State<OnboardingVideo> {
  BetterPlayerController? _player;
  WebViewController? _web;
  bool _reported = false;

  @override
  void initState() {
    super.initState();
    final embed = bunnyEmbedUrl(widget.url);
    if (embed != null) {
      _web = WebViewController()
        ..setJavaScriptMode(JavaScriptMode.unrestricted)
        ..setBackgroundColor(Colors.black)
        ..addJavaScriptChannel('BunnyChannel', onMessageReceived: (m) {
          if (isWatchedMessage(m.message)) _report();
        })
        ..loadHtmlString(_embedHtml(embed));
    } else {
      _player = BetterPlayerController(
        const BetterPlayerConfiguration(aspectRatio: 16 / 9, autoPlay: false),
        betterPlayerDataSource: BetterPlayerDataSource(
            BetterPlayerDataSourceType.network, widget.url),
      )..addEventsListener(_onPlayerEvent);
    }
  }

  void _onPlayerEvent(BetterPlayerEvent event) {
    if (event.betterPlayerEventType == BetterPlayerEventType.finished) {
      _report();
    } else if (event.betterPlayerEventType == BetterPlayerEventType.progress) {
      final at = event.parameters?['progress'];
      final of = event.parameters?['duration'];
      if (at is Duration &&
          of is Duration &&
          isWatched(at.inMilliseconds, of.inMilliseconds)) {
        _report();
      }
    }
  }

  void _report() {
    if (_reported || !mounted) return;
    _reported = true;
    widget.onWatched();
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
          child: _web != null
              ? WebViewWidget(controller: _web!)
              : BetterPlayer(controller: _player!),
        ),
      );
}

/// Bunny's player sends its events only after the page subscribes to them.
String _embedHtml(String url) => '''
<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
* { margin:0; padding:0; box-sizing:border-box; }
html, body, iframe { width:100%; height:100%; border:0; background:#000; display:block; }
</style>
</head>
<body>
<iframe id="player" src="${const HtmlEscape().convert(url)}"
  allow="accelerometer; gyroscope; autoplay; encrypted-media; fullscreen"
  allowfullscreen></iframe>
<script>
var frame = document.getElementById('player');
window.addEventListener('message', function(e) {
  if (!e.origin || e.origin.indexOf('mediadelivery.net') === -1) return;
  var raw = typeof e.data === 'string' ? e.data : JSON.stringify(e.data);
  try {
    if (JSON.parse(raw).event === 'ready') {
      ['timeupdate', 'ended'].forEach(function(name) {
        frame.contentWindow.postMessage(JSON.stringify({
          context: 'player.js', method: 'addEventListener', value: name
        }), 'https://iframe.mediadelivery.net');
      });
    }
  } catch (err) { return; }
  BunnyChannel.postMessage(raw);
});
</script>
</body>
</html>''';
