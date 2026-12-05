import 'dart:convert';

import 'onboarding_state.dart';

// Same rules as the web wizard (ContentBlock in app/(platform)/onboarding/page.tsx):
// a step's video counts as watched at 80 % or when it ends, and every video
// must be watched before the application can be submitted.

const double watchedFraction = 0.8;

bool isWatched(double seconds, double duration) =>
    duration > 0 && seconds / duration >= watchedFraction;

bool stepHasVideo(OnboardingContentStep step) =>
    (step.videoUrl ?? '').trim().isNotEmpty;

List<OnboardingContentStep> unwatchedVideoSteps(
        List<OnboardingContentStep> steps, Set<String> watched) =>
    steps.where((s) => stepHasVideo(s) && !watched.contains(s.stepKey)).toList();

/// The embed URL when [url] is a Bunny Stream page (what the admin panel
/// stores), or null for a plain HLS / MP4 file.
String? bunnyEmbedUrl(String url) {
  final uri = Uri.tryParse(url.trim());
  if (uri == null || uri.scheme != 'https') return null;
  final host = uri.host;
  if (host != 'mediadelivery.net' && !host.endsWith('.mediadelivery.net')) {
    return null;
  }
  return url.trim().replaceFirstMapped(
        RegExp(r'^https://player\.mediadelivery\.net/play/([\w-]+)/([\w-]+)'),
        (m) => 'https://iframe.mediadelivery.net/embed/${m[1]}/${m[2]}',
      );
}

/// Whether a player.js message from the Bunny player means "watched".
bool isWatchedMessage(String raw) {
  try {
    final data = json.decode(raw);
    if (data is! Map) return false;
    if (data['event'] == 'ended') return true;
    final value = data['value'];
    if (data['event'] != 'timeupdate' || value is! Map) return false;
    final seconds = value['seconds'], duration = value['duration'];
    return seconds is num &&
        duration is num &&
        isWatched(seconds.toDouble(), duration.toDouble());
  } on FormatException {
    return false;
  }
}
