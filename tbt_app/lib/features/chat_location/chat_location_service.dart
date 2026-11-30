// Location messages over the API, and reading this device's position.

import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';

import '../../shared/api/dio_client.dart';
import '../../shared/api/dio_provider.dart';
import 'chat_location.dart';

/// Group and direct chats share the same three calls. `path` is the messages
/// endpoint of the chat, or of one message in it.
class ChatLocationService {
  const ChatLocationService(this._dio);
  final Dio _dio;

  /// Returns the new message's id.
  Future<String> send(
    String path,
    GeoFix fix, {
    int? liveSeconds,
    String? replyToId,
  }) async {
    try {
      final res = await _dio.post<Map<String, dynamic>>(path, data: {
        'location': {
          'kind': liveSeconds == null ? 'current' : 'live',
          ...fix.toJson(),
          if (liveSeconds != null) 'durationSeconds': liveSeconds,
        },
        if (replyToId != null) 'replyToId': replyToId,
      });
      return (res.data?['data'] as Map<String, dynamic>)['id'] as String;
    } on DioException catch (e) {
      throw mapDioError(e);
    }
  }

  Future<void> update(String path, GeoFix fix) async {
    try {
      await _dio.patch<dynamic>('$path/location', data: fix.toJson());
    } on DioException catch (e) {
      throw mapDioError(e);
    }
  }

  Future<ChatLocation?> stop(String path) async {
    try {
      final res = await _dio.post<Map<String, dynamic>>('$path/location/stop');
      return ChatLocation.maybe((res.data?['data'] as Map?)?['location']);
    } on DioException catch (e) {
      throw mapDioError(e);
    }
  }
}

final chatLocationServiceProvider =
    Provider((ref) => ChatLocationService(ref.watch(dioProvider)));

/// This device's position. Overridden in tests.
class GeoSource {
  const GeoSource();

  /// Asks for permission if needed. Null when positions can be read, else what
  /// the member has to do.
  Future<String?> prepare() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      return 'Location is turned off on this phone. Turn it on, then try again.';
    }
    var perm = await Geolocator.checkPermission();
    if (perm == LocationPermission.denied) {
      perm = await Geolocator.requestPermission();
    }
    if (perm == LocationPermission.denied ||
        perm == LocationPermission.deniedForever) {
      return 'Allow location for TBT in your phone settings, with precise location on, then try again.';
    }
    // Without precise location the phone only reports an area; the sheet then
    // shows how wide it is.
    if (Platform.isIOS &&
        await Geolocator.getLocationAccuracy() ==
            LocationAccuracyStatus.reduced) {
      await Geolocator.requestTemporaryFullAccuracy(purposeKey: 'ChatLocation');
    }
    return null;
  }

  /// [background] keeps going with the app closed or the phone locked, behind
  /// a permanent notification (Android) or the blue indicator (iOS).
  Stream<GeoFix> positions({bool background = false}) =>
      Geolocator.getPositionStream(locationSettings: _settings(background))
          .map((p) => GeoFix(
                latitude: p.latitude,
                longitude: p.longitude,
                accuracy: p.accuracy,
                at: DateTime.now(),
              ));

  LocationSettings _settings(bool background) {
    if (Platform.isAndroid) {
      return AndroidSettings(
        accuracy: LocationAccuracy.best,
        intervalDuration: const Duration(seconds: 2),
        foregroundNotificationConfig: background
            ? const ForegroundNotificationConfig(
                notificationTitle: 'Sharing live location',
                notificationText: 'Open TBT to stop sharing.',
                notificationChannelName: 'Live location',
                enableWakeLock: true,
                setOngoing: true,
              )
            : null,
      );
    }
    if (Platform.isIOS) {
      return AppleSettings(
        accuracy: LocationAccuracy.best,
        pauseLocationUpdatesAutomatically: false,
        allowBackgroundLocationUpdates: background,
        showBackgroundLocationIndicator: background,
      );
    }
    return const LocationSettings(accuracy: LocationAccuracy.best);
  }
}

final geoSourceProvider = Provider((ref) => const GeoSource());
