// Location messages: the model, when a position is precise enough, when a live
// one is worth sending, and the map maths. Same rules as lib/chat/location.ts
// in tbt-user-web.

import 'dart:math' as math;

/// Positions at least this precise are shared without a warning.
const kTargetAccuracyMeters = 5.0;

/// How long to wait for that before offering what we have.
const kLocationSearch = Duration(seconds: 30);

const kLiveDurations = [
  (seconds: 900, label: '15 minutes'),
  (seconds: 3600, label: '1 hour'),
  (seconds: 28800, label: '8 hours'),
];

/// A position read from this device.
class GeoFix {
  const GeoFix({
    required this.latitude,
    required this.longitude,
    required this.accuracy,
    required this.at,
  });
  final double latitude;
  final double longitude;

  /// Metres.
  final double accuracy;
  final DateTime at;

  bool get isPrecise => accuracy <= kTargetAccuracyMeters;

  Map<String, dynamic> toJson() =>
      {'latitude': latitude, 'longitude': longitude, 'accuracy': accuracy};
}

/// A location on a message. Coordinates are null once a live one has ended.
class ChatLocation {
  const ChatLocation({
    required this.isLiveKind,
    required this.live,
    this.latitude,
    this.longitude,
    this.accuracy,
    this.updatedAt,
    this.expiresAt,
  });

  /// Shared live (it may have ended) rather than once.
  final bool isLiveKind;
  final bool live;
  final double? latitude;
  final double? longitude;
  final double? accuracy;
  final DateTime? updatedAt;
  final DateTime? expiresAt;

  bool isLiveAt(DateTime now) =>
      isLiveKind && live && expiresAt != null && expiresAt!.isAfter(now);

  /// The place to show, or null when a live location is over.
  GeoFix? pointAt(DateTime now) {
    if (latitude == null || longitude == null || accuracy == null) return null;
    if (isLiveKind && !isLiveAt(now)) return null;
    return GeoFix(
      latitude: latitude!,
      longitude: longitude!,
      accuracy: accuracy!,
      at: updatedAt ?? now,
    );
  }

  static ChatLocation? maybe(Object? raw) {
    if (raw is! Map) return null;
    final j = raw.cast<String, dynamic>();
    DateTime? date(String k) =>
        j[k] is String ? DateTime.tryParse(j[k] as String) : null;
    return ChatLocation(
      isLiveKind: j['kind'] == 'live',
      live: j['live'] == true,
      latitude: (j['latitude'] as num?)?.toDouble(),
      longitude: (j['longitude'] as num?)?.toDouble(),
      accuracy: (j['accuracy'] as num?)?.toDouble(),
      updatedAt: date('updatedAt'),
      expiresAt: date('expiresAt'),
    );
  }
}

/// Keep the most precise recent position while searching.
GeoFix pickFix(GeoFix? prev, GeoFix next) {
  if (prev == null || next.isPrecise || next.accuracy <= prev.accuracy) {
    return next;
  }
  return next.at.difference(prev.at) > const Duration(seconds: 15)
      ? next
      : prev;
}

enum FixPhase {
  searching,

  /// Still improving.
  refining,

  /// Within 5 m.
  ready,

  /// Gave up improving.
  vague,
}

FixPhase fixPhase(GeoFix? fix, Duration elapsed) {
  if (fix == null) return FixPhase.searching;
  if (fix.isPrecise) return FixPhase.ready;
  return elapsed < kLocationSearch ? FixPhase.refining : FixPhase.vague;
}

/// Rounded up, so it never claims more than the device reported.
String accuracyText(double meters) => meters >= 1000
    ? '${((meters / 100).ceil() / 10).toStringAsFixed(1)} km'
    : '${meters.ceil()} m';

double _rad(double d) => d * math.pi / 180;

double distanceMeters(GeoFix a, GeoFix b) {
  final h = math.pow(math.sin(_rad(b.latitude - a.latitude) / 2), 2) +
      math.cos(_rad(a.latitude)) *
          math.cos(_rad(b.latitude)) *
          math.pow(math.sin(_rad(b.longitude - a.longitude) / 2), 2);
  return 2 * 6371000 * math.asin(math.min(1, math.sqrt(h)));
}

/// Whether a live position is worth sending: precise ones at once (at most
/// every 4 s, when moved 5 m or every 30 s), vaguer ones only when nothing has
/// been sent for 20 s, so they don't replace a precise position.
bool shouldSendFix(GeoFix? last, GeoFix next) {
  if (last == null) return true;
  final waited = next.at.difference(last.at);
  if (!next.isPrecise) return waited >= const Duration(seconds: 20);
  if (waited < const Duration(seconds: 4)) return false;
  return !last.isPrecise ||
      distanceMeters(last, next) >= kTargetAccuracyMeters ||
      waited >= const Duration(seconds: 30);
}

Uri mapsUri(GeoFix p) => Uri.https('www.google.com', '/maps/search/', {
      'api': '1',
      'query': '${p.latitude},${p.longitude}',
    });

typedef MapTile = ({String url, double left, double top});

const _tile = 256.0;

/// OpenStreetMap tiles covering a width × height preview centred on the point,
/// and the accuracy circle's radius in pixels.
({List<MapTile> tiles, double radius}) mapView(
    GeoFix p, double width, double height) {
  final lat = p.latitude.clamp(-85.0, 85.0);
  double metersPerPixel(int z) =>
      156543.03392 * math.cos(_rad(lat)) / math.pow(2, z);
  var zoom = 17;
  while (zoom > 3 && p.accuracy / metersPerPixel(zoom) > height * 0.4) {
    zoom--;
  }
  final n = math.pow(2, zoom).toInt();
  final size = _tile * n;
  final x = (p.longitude + 180) / 360 * size;
  final y = (1 -
          math.log(math.tan(_rad(lat)) + 1 / math.cos(_rad(lat))) / math.pi) /
      2 *
      size;
  final left = x - width / 2;
  final top = y - height / 2;
  return (
    tiles: [
      for (var tx = (left / _tile).floor(); tx * _tile < left + width; tx++)
        for (var ty = (top / _tile).floor(); ty * _tile < top + height; ty++)
          if (ty >= 0 && ty < n)
            (
              url: 'https://tile.openstreetmap.org/$zoom/${tx % n}/$ty.png',
              left: (tx * _tile - left).roundToDouble(),
              top: (ty * _tile - top).roundToDouble(),
            ),
    ],
    radius: p.accuracy / metersPerPixel(zoom),
  );
}
