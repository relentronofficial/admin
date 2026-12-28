import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../shared/api/dio_provider.dart';

/// A recorded call from the team (admin Support → Voice Broadcasts) that is
/// ringing for this member.
class IncomingVoiceCall {
  const IncomingVoiceCall({
    required this.id,
    required this.title,
    required this.audioUrl,
    required this.audioSeconds,
    required this.secondsLeft,
  });

  factory IncomingVoiceCall.fromJson(Map<String, dynamic> j) =>
      IncomingVoiceCall(
        id: j['id'] as String,
        title: (j['title'] as String?) ?? '',
        audioUrl: j['audioUrl'] as String,
        audioSeconds: (j['audioSeconds'] as num?)?.toInt() ?? 0,
        secondsLeft: (j['secondsLeft'] as num?)?.toInt() ?? 0,
      );

  final String id;
  final String title;
  final String audioUrl;
  final int audioSeconds;

  /// How long it keeps ringing.
  final int secondsLeft;
}

/// The server's answer to "is anything ringing?". [checkInSeconds] is when to
/// ask again; the server times it to the member's next scheduled call.
typedef VoiceCallCheck = ({IncomingVoiceCall? call, int checkInSeconds});

abstract class VoiceCallApi {
  Future<VoiceCallCheck> incoming();
  Future<void> ringing(String id);

  /// False when the call is no longer ringing (answered on another device,
  /// stopped by the team, or rang out).
  Future<bool> answer(String id);
  Future<void> decline(String id);
  Future<void> end(String id, int seconds);
}

class VoiceCallService implements VoiceCallApi {
  const VoiceCallService(this._dio);
  final Dio _dio;

  static const _base = '/api/user/voice-calls';

  @override
  Future<VoiceCallCheck> incoming() async {
    final res = await _dio.get<Map<String, dynamic>>('$_base/incoming');
    final data = (res.data?['data'] as Map<String, dynamic>?) ?? const {};
    final call = data['call'] as Map<String, dynamic>?;
    return (
      call: call == null ? null : IncomingVoiceCall.fromJson(call),
      checkInSeconds: (data['checkInSeconds'] as num?)?.toInt() ?? 60,
    );
  }

  @override
  Future<void> ringing(String id) =>
      _dio.post<dynamic>('$_base/$id/ringing', data: const <String, dynamic>{});

  @override
  Future<bool> answer(String id) async {
    try {
      await _dio.post<dynamic>('$_base/$id/answer',
          data: const <String, dynamic>{});
      return true;
    } on DioException catch (e) {
      if (e.response?.statusCode == 409) return false;
      rethrow;
    }
  }

  @override
  Future<void> decline(String id) =>
      _dio.post<dynamic>('$_base/$id/decline', data: const <String, dynamic>{});

  @override
  Future<void> end(String id, int seconds) =>
      _dio.post<dynamic>('$_base/$id/end', data: {'seconds': seconds});
}

final voiceCallServiceProvider = Provider<VoiceCallApi>(
  (ref) => VoiceCallService(ref.watch(dioProvider)),
);
