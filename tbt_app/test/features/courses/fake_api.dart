import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

/// Answers by "METHOD path" and keeps what was sent.
class FakeApi implements HttpClientAdapter {
  FakeApi(this.answers);

  /// Value: the `data` of a success, or `(status, error message)`.
  final Map<String, Object?> answers;
  final sent = <String, Object?>{};
  final queries = <String, Map<String, dynamic>>{};

  Dio get dio => Dio(BaseOptions(baseUrl: 'https://api.test'))
    ..httpClientAdapter = this;

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(
      RequestOptions o, Stream<Uint8List>? body, Future<void>? cancel) async {
    final key = '${o.method} ${o.path}';
    sent[key] = o.data;
    queries[key] = o.queryParameters;
    final answer =
        answers.containsKey(key) ? answers[key] : (404, 'No route $key');
    final (status, json) = answer is (int, String)
        ? (answer.$1, {'success': false, 'error': {'message': answer.$2}})
        : (200, {'success': true, 'data': answer});
    return ResponseBody.fromString(jsonEncode(json), status, headers: {
      'content-type': ['application/json'],
    });
  }
}
