import 'dart:io';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/shared/audio/voice_notes.dart';

/// Stands in for the API: keeps the parts, and can drop a connection once.
class _FakeApi implements HttpClientAdapter {
  final parts = <int, List<int>>{};
  final ids = <String>{};
  int dropPart = -1;
  int refuse = 0;
  int calls = 0;
  Map<String, dynamic>? complete;

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(RequestOptions o, Stream<Uint8List>? body, Future<void>? cancel) async {
    calls++;
    final bytes = <int>[];
    if (body != null) await for (final b in body) { bytes.addAll(b); }
    final headers = {'content-type': ['application/json']};
    if (refuse > 0) return ResponseBody.fromString('{}', refuse, headers: headers);
    if (o.path.endsWith('audio-part')) {
      final i = int.parse(o.queryParameters['index'] as String);
      if (i == dropPart) {
        dropPart = -1;
        throw DioException.connectionError(requestOptions: o, reason: 'dropped');
      }
      ids.add(o.queryParameters['uploadId'] as String);
      parts[i] = bytes;
      return ResponseBody.fromString('{"success":true}', 200, headers: headers);
    }
    complete = o.data as Map<String, dynamic>;
    return ResponseBody.fromString('{"data":{"publicUrl":"https://cdn/x.m4a"}}', 200, headers: headers);
  }
}

void main() {
  test('formats and marks durations of any length', () {
    expect(formatVoiceDuration(const Duration(seconds: 7)), '0:07');
    expect(formatVoiceDuration(const Duration(minutes: 12, seconds: 30)), '12:30');
    expect(formatVoiceDuration(const Duration(hours: 1, minutes: 2, seconds: 3)), '1:02:03');
    final url = withVoiceNoteDuration('https://cdn/x.m4a', const Duration(seconds: 90));
    expect(url, 'https://cdn/x.m4a#d=90');
    expect(voiceNoteDuration(url), const Duration(seconds: 90));
    expect(voiceNoteSource(url), 'https://cdn/x.m4a');
    expect(voiceNoteDuration('https://cdn/x.m4a'), isNull);
  });

  group('uploadAudioInParts', () {
    late Directory dir;
    late File file;
    late List<int> content;
    late _FakeApi api;
    late Dio dio;
    setUp(() {
      dir = Directory.systemTemp.createTempSync('voice');
      content = List.generate(2 * kAudioPartBytes + 1234, (i) => (i * 31) % 251);
      file = File('${dir.path}/voice.m4a')..writeAsBytesSync(content);
      api = _FakeApi();
      dio = Dio(BaseOptions(baseUrl: 'https://api'))..httpClientAdapter = api;
    });
    tearDown(() => dir.deleteSync(recursive: true));
    Future<String> upload() => uploadAudioInParts(dio, file,
        contentType: 'audio/mp4', pathPrefix: 'chat-audio', retryDelays: const [Duration.zero, Duration.zero]);

    test('sends every byte in order and survives a dropped connection', () async {
      api.dropPart = 1;
      expect(await upload(), 'https://cdn/x.m4a');
      expect([...api.parts[0]!, ...api.parts[1]!, ...api.parts[2]!], content);
      expect(api.ids, hasLength(1));
      expect(api.complete, containsPair('parts', 3));
      expect(api.complete, containsPair('size', content.length));
      expect(api.complete, containsPair('contentType', 'audio/mp4'));
    });

    test('does not repeat a refused upload', () async {
      api.refuse = 401;
      await expectLater(upload(), throwsA(isA<DioException>()));
      expect(api.calls, 1);
    });
  });
}
