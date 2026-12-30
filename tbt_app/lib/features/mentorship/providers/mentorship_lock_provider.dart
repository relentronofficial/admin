import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../core/constants/storage_keys.dart';
import '../../../shared/api/token_storage.dart';
import '../../auth/domain/auth_state.dart';
import '../../auth/providers/auth_provider.dart';
import '../data/mentorship_service.dart';

const int kMentorshipPasswordMin = 6;

typedef MentorshipLock = ({bool locked, bool hasPassword});

/// Id of this sign-in (the access token's `loginId`, the same across token
/// refreshes), or null when the token doesn't carry one.
String? loginIdOf(String? accessToken) {
  final parts = accessToken?.split('.');
  if (parts == null || parts.length != 3) return null;
  try {
    final json =
        jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))));
    final id = json is Map ? json['loginId'] : null;
    return id is String && id.isNotEmpty ? id : null;
  } on FormatException {
    return null;
  }
}

/// Mentorship asks for the member's password once per sign-in, like user-web.
///
/// The server only marks user-web's WhatsApp-code sign-ins as locked, so for an
/// app sign-in its `locked` is always false. The app therefore remembers here
/// which sign-in entered the password; the server still checks the password.
class MentorshipLockNotifier extends AsyncNotifier<MentorshipLock> {
  @override
  Future<MentorshipLock> build() async {
    // Signing out (and in again) starts over, even while the page stays open.
    ref.watch(authNotifierProvider
        .select((a) => a.valueOrNull?.step == AuthStep.authenticated));
    final api = ref.watch(mentorshipServiceProvider);
    final loginId = await _loginId();
    if (loginId != null) {
      final prefs = await SharedPreferences.getInstance();
      if (prefs.getString(kPrefMentorshipUnlocked) == loginId) {
        return (locked: false, hasPassword: true);
      }
    }
    return (locked: true, hasPassword: await api.hasMentorshipPassword());
  }

  Future<String?> _loginId() async =>
      loginIdOf(await TokenStorage.readAccessToken());

  Future<void> unlock(String password) async {
    await ref.read(mentorshipServiceProvider).unlockMentorship(password);
    await _opened();
  }

  /// Sends a WhatsApp code to the member's own number; returns its last digits.
  Future<String> sendCode() =>
      ref.read(mentorshipServiceProvider).sendMentorshipPasswordCode();

  Future<void> setPassword(String code, String password) async {
    await ref.read(mentorshipServiceProvider).setMentorshipPassword(code, password);
    await _opened();
  }

  Future<void> _opened() async {
    final loginId = await _loginId();
    if (loginId != null) {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(kPrefMentorshipUnlocked, loginId);
    }
    state = const AsyncData((locked: false, hasPassword: true));
  }
}

final mentorshipLockProvider =
    AsyncNotifierProvider<MentorshipLockNotifier, MentorshipLock>(
        MentorshipLockNotifier.new);
