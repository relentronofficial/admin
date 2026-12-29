import 'dart:io';
import 'dart:math' as math;

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:uuid/uuid.dart';

/// One request to the API can carry at most 32 MB, so a longer recording goes
/// up in parts of this size, each retried on its own (backend lib/audioUpload.ts).
const int kAudioPartBytes = 4 * 1024 * 1024;

/// "0:07", "12:30", "1:02:03".
String formatVoiceDuration(Duration d) {
  final s = math.max(0, d.inSeconds);
  final ss = (s % 60).toString().padLeft(2, '0');
  final mm = (s % 3600) ~/ 60;
  if (s < 3600) return '$mm:$ss';
  return '${s ~/ 3600}:${mm.toString().padLeft(2, '0')}:$ss';
}

/// The length a voice note's URL carries as a "#d=" mark (web lib/voiceNotes.ts).
Duration? voiceNoteDuration(String url) {
  final m = RegExp(r'#d=(\d+)(?:\.\d+)?$').firstMatch(url);
  return m == null ? null : Duration(seconds: int.parse(m.group(1)!));
}

String withVoiceNoteDuration(String url, Duration d) =>
    d > Duration.zero ? '$url#d=${math.max(1, d.inSeconds)}' : url;

/// The address to download, without the length mark.
String voiceNoteSource(String url) => url.split('#').first;

/// Repeats [call] after a dropped connection or a busy server, not after a refusal (4xx).
Future<T> _withRetry<T>(Future<T> Function() call, List<Duration> delays) async {
  for (var i = 0;; i++) {
    try {
      return await call();
    } on DioException catch (e) {
      final status = e.response?.statusCode ?? 0;
      final refused = status >= 400 && status < 500 && status != 408 && status != 429;
      if (refused || i >= delays.length) rethrow;
      await Future<void>.delayed(delays[i]);
    }
  }
}

/// Uploads a recording of any size and returns its public URL. Reads the file
/// part by part, so hours of audio never sit in memory.
Future<String> uploadAudioInParts(
  Dio dio,
  File file, {
  required String contentType,
  required String pathPrefix,
  @visibleForTesting
  List<Duration> retryDelays = const [Duration(seconds: 1), Duration(seconds: 3), Duration(seconds: 8)],
}) async {
  final size = await file.length();
  final parts = (size / kAudioPartBytes).ceil();
  final uploadId = const Uuid().v4();
  final reader = await file.open();
  try {
    for (var i = 0; i < parts; i++) {
      await reader.setPosition(i * kAudioPartBytes);
      final bytes = await reader.read(kAudioPartBytes);
      await _withRetry(
        () => dio.put<Map<String, dynamic>>(
          '/api/upload/audio-part',
          queryParameters: {'uploadId': uploadId, 'index': '$i'},
          data: bytes,
          options: Options(
            contentType: 'application/octet-stream',
            sendTimeout: const Duration(minutes: 3),
            receiveTimeout: const Duration(minutes: 3),
          ),
        ),
        retryDelays,
      );
    }
  } finally {
    await reader.close();
  }
  final res = await _withRetry(
    () => dio.post<Map<String, dynamic>>(
      '/api/upload/audio-complete',
      data: {
        'uploadId': uploadId,
        'parts': parts,
        'size': size,
        'contentType': contentType,
        'filename': file.uri.pathSegments.last,
        'pathPrefix': pathPrefix,
      },
      options: Options(receiveTimeout: const Duration(minutes: 5)),
    ),
    retryDelays,
  );
  final url = (res.data?['data'] as Map<String, dynamic>?)?['publicUrl'] as String?;
  if (url == null || url.isEmpty) throw StateError('The voice note was not stored');
  return url;
}
