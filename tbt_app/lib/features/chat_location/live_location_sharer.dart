// Sends this phone's position to the live-location messages the member is
// sharing, in the foreground and the background, until they end. Shares are
// remembered, so reopening the chat after the app was closed picks them up.

import 'dart:async';
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart' show PermissionDeniedException;
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/exceptions/app_exception.dart';
import '../auth/domain/auth_state.dart';
import '../auth/providers/auth_provider.dart';
import 'chat_location.dart';
import 'chat_location_service.dart';

class _Share {
  _Share(this.path, this.expiresAt);
  final String path;
  final DateTime expiresAt;
  GeoFix? last;
  bool sending = false;
  Timer? end;
}

class LiveLocationSharer {
  LiveLocationSharer(this._source, this._send);

  final GeoSource _source;
  final Future<void> Function(String path, GeoFix fix) _send;

  static const _store = 'tbt_live_locations';
  static const _over = ['This live location has ended.', 'Message not found.'];

  final _shares = <String, _Share>{};
  StreamSubscription<GeoFix>? _sub;
  Timer? _retry;

  bool isSharing(String messageId) => _shares.containsKey(messageId);

  /// [path] is the message's endpoint.
  Future<void> start(String messageId, String path, DateTime expiresAt) async {
    final left = expiresAt.difference(DateTime.now());
    if (_shares.containsKey(messageId) || left <= Duration.zero) return;
    _shares[messageId] = _Share(path, expiresAt)
      ..end = Timer(left, () => stop(messageId));
    _listen();
    await _save();
  }

  /// Stop sending (the server is told separately).
  Future<void> stop(String messageId) async {
    final share = _shares.remove(messageId);
    share?.end?.cancel();
    if (_shares.isEmpty) _unlisten();
    if ((await _read()).containsKey(messageId)) await _save(remove: messageId);
  }

  Future<void> stopAll() async {
    for (final s in _shares.values) {
      s.end?.cancel();
    }
    _shares.clear();
    _unlisten();
    await (await SharedPreferences.getInstance()).remove(_store);
  }

  /// Continue a share started on this phone.
  Future<void> resume(String messageId) async {
    if (_shares.containsKey(messageId)) return;
    final saved = (await _read())[messageId];
    if (saved is! Map) return;
    final expiresAt = DateTime.tryParse('${saved['expiresAt']}');
    if (expiresAt == null) return;
    await start(messageId, '${saved['path']}', expiresAt);
  }

  void _listen() {
    _sub ??= _source.positions(background: true).listen(
      _onFix,
      onError: (Object e) {
        _unlisten();
        if (e is PermissionDeniedException) {
          unawaited(stopAll());
        } else {
          _retryLater(); // e.g. location switched off — it may come back
        }
      },
      onDone: () {
        _unlisten();
        _retryLater();
      },
    );
  }

  void _retryLater() {
    if (_shares.isEmpty) return;
    _retry = Timer(const Duration(seconds: 20), () {
      if (_shares.isNotEmpty) _listen();
    });
  }

  void _unlisten() {
    _retry?.cancel();
    _retry = null;
    unawaited(_sub?.cancel());
    _sub = null;
  }

  void _onFix(GeoFix fix) {
    for (final entry in _shares.entries.toList()) {
      final share = entry.value;
      // Timers can run late while the phone sleeps.
      if (!share.expiresAt.isAfter(DateTime.now())) {
        unawaited(stop(entry.key));
      } else if (!share.sending && shouldSendFix(share.last, fix)) {
        unawaited(_sendFix(entry.key, share, fix));
      }
    }
  }

  Future<void> _sendFix(String messageId, _Share share, GeoFix fix) async {
    share.sending = true;
    try {
      await _send(share.path, fix);
      share.last = fix;
    } on ForbiddenException {
      await stop(messageId);
    } on AppException catch (e) {
      // Anything else is retried with the next position.
      if (_over.contains(e.message)) await stop(messageId);
    } finally {
      share.sending = false;
    }
  }

  Future<Map<String, dynamic>> _read() async {
    try {
      final raw = (await SharedPreferences.getInstance()).getString(_store);
      return raw == null ? {} : (jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      return {};
    }
  }

  Future<void> _save({String? remove}) async {
    final all = await _read();
    for (final e in _shares.entries) {
      all[e.key] = {
        'path': e.value.path,
        'expiresAt': e.value.expiresAt.toIso8601String(),
      };
    }
    if (remove != null && !_shares.containsKey(remove)) all.remove(remove);
    await (await SharedPreferences.getInstance())
        .setString(_store, jsonEncode(all));
  }
}

final liveLocationSharerProvider = Provider<LiveLocationSharer>((ref) {
  final sharer = LiveLocationSharer(
    ref.watch(geoSourceProvider),
    ref.watch(chatLocationServiceProvider).update,
  );
  // Signing out ends sharing from this phone.
  ref.listen(authNotifierProvider, (_, next) {
    if (next.valueOrNull?.step == AuthStep.idle) unawaited(sharer.stopAll());
  });
  return sharer;
});
