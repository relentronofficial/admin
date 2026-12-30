import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tbt_app/features/auth/domain/auth_state.dart';
import 'package:tbt_app/features/auth/providers/auth_provider.dart';
import 'package:tbt_app/features/mentorship/presentation/mentorship_lock_gate.dart';
import 'package:tbt_app/features/mentorship/providers/mentorship_lock_provider.dart';
import 'package:tbt_app/shared/api/dio_provider.dart';
import 'package:tbt_app/shared/api/refresh_interceptor.dart';
import 'package:tbt_app/shared/api/token_storage.dart';
import 'package:tbt_app/shared/theme/app_theme.dart';
import 'package:tbt_app/shared/theme/tbt_theme.dart';

import '../courses/fake_api.dart';

const _lock = 'GET /api/user/mentorship/lock';
const _unlock = 'POST /api/user/mentorship/unlock';
const _code = 'POST /api/user/mentorship/password/code';
const _set = 'POST /api/user/mentorship/password';

class _Auth extends AuthNotifier {
  @override
  Future<AuthState> build() async =>
      const AuthState(step: AuthStep.authenticated);
  void signedOut() => state = const AsyncData(AuthState(step: AuthStep.idle));
  void signedIn() =>
      state = const AsyncData(AuthState(step: AuthStep.authenticated));
}

String _token(String? loginId) {
  String part(Object o) =>
      base64Url.encode(utf8.encode(jsonEncode(o))).replaceAll('=', '');
  return '${part({'alg': 'x'})}.${part({'memberId': 'm', 'loginId': loginId})}.s';
}

late ProviderContainer _container;

Future<FakeApi> _open(WidgetTester tester,
    {Map<String, Object?> change = const {},
    double width = 360,
    double textScale = 1}) async {
  tester.view.physicalSize = Size(width, 700);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final api = FakeApi({
    _lock: {'locked': false, 'hasPassword': true},
    _unlock: {'locked': false},
    _code: {'sentTo': '•••• 3210'},
    _set: {'locked': false},
    ...change,
  });
  _container = ProviderContainer(overrides: [
    dioProvider.overrideWithValue(api.dio),
    authNotifierProvider.overrideWith(_Auth.new),
  ]);
  addTearDown(_container.dispose);
  await tester.pumpWidget(UncontrolledProviderScope(
    container: _container,
    child: MaterialApp(
      theme: buildDarkTheme(TbtTheme.defaults),
      builder: (c, child) => MediaQuery(
          data: MediaQuery.of(c)
              .copyWith(textScaler: TextScaler.linear(textScale)),
          child: child!),
      home: const MentorshipLockGate(child: Text('DASHBOARD')),
    ),
  ));
  await _settle(tester);
  return api;
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 8; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

Future<void> _tap(WidgetTester tester, String text) async {
  await tester.ensureVisible(find.text(text));
  await tester.tap(find.text(text));
  await _settle(tester);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final field = find.byType(TextField);

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
            const MethodChannel('plugins.it_nomads.com/flutter_secure_storage'),
            (_) async => null);
    await TokenStorage.writeAccessToken(_token('login-1'));
  });

  test('reads the sign-in id from the token', () {
    expect(loginIdOf(_token('abc')), 'abc');
    expect(loginIdOf(_token(null)), isNull);
    expect(loginIdOf('not-a-token'), isNull);
    expect(loginIdOf('a.%%%.c'), isNull);
    expect(loginIdOf(null), isNull);
  });

  testWidgets('asks for the password although the server says unlocked',
      (tester) async {
    final api = await _open(tester);
    expect(find.text('Enter your password'), findsOneWidget);
    expect(find.text('DASHBOARD'), findsNothing);

    await _tap(tester, 'Open Mentorship');
    expect(find.text('Enter your password.'), findsOneWidget);
    expect(api.sent.containsKey(_unlock), isFalse);

    await tester.enterText(field, 'secret1');
    await _tap(tester, 'Open Mentorship');
    expect(api.sent[_unlock], {'password': 'secret1'});
    expect(find.text('DASHBOARD'), findsOneWidget);
  });

  testWidgets('a wrong password keeps it closed and says why', (tester) async {
    await _open(tester,
        change: {_unlock: (401, 'That password is not right.')});
    await tester.enterText(field, 'nope123');
    await _tap(tester, 'Open Mentorship');
    expect(find.text('That password is not right.'), findsOneWidget);
    expect(find.text('DASHBOARD'), findsNothing);
  });

  testWidgets('asks once per sign-in, also after the app restarts',
      (tester) async {
    await _open(tester);
    await tester.enterText(field, 'secret1');
    await _tap(tester, 'Open Mentorship');
    await tester.pumpWidget(const SizedBox());

    final again = await _open(tester);
    expect(find.text('DASHBOARD'), findsOneWidget);
    expect(again.sent, isEmpty);

    // Sign out and in again, with the page still open.
    final auth = _container.read(authNotifierProvider.notifier) as _Auth;
    auth.signedOut();
    await TokenStorage.writeAccessToken(_token('login-2'));
    auth.signedIn();
    await _settle(tester);
    expect(find.text('Enter your password'), findsOneWidget);
    expect(find.text('DASHBOARD'), findsNothing);
  });

  testWidgets('without a password, creates one with a WhatsApp code',
      (tester) async {
    final api = await _open(tester,
        change: {
          _lock: {'locked': false, 'hasPassword': false}
        },
        width: 320,
        textScale: 1.5);
    expect(find.text('Create your password'), findsOneWidget);
    expect(field, findsNothing);
    expect(api.sent.containsKey(_code), isFalse, reason: 'only on tap');

    await _tap(tester, 'Send code on WhatsApp');
    expect(find.textContaining('•••• 3210'), findsOneWidget);
    await tester.enterText(field.at(0), '123456');
    await tester.enterText(field.at(1), 'secret1');
    await tester.enterText(field.at(2), 'secret2');
    await _tap(tester, 'Save password');
    expect(find.text('The two passwords do not match.'), findsOneWidget);
    expect(api.sent.containsKey(_set), isFalse);

    await tester.enterText(field.at(2), 'secret1');
    await _tap(tester, 'Save password');
    expect(api.sent[_set], {'code': '123456', 'password': 'secret1'});
    expect(find.text('DASHBOARD'), findsOneWidget);
  });

  testWidgets('forgot password goes to the code and back', (tester) async {
    await _open(tester);
    await _tap(tester, 'Forgot password?');
    expect(find.text('Reset your password'), findsOneWidget);
    await _tap(tester, 'Back to password');
    expect(find.text('Enter your password'), findsOneWidget);
  });

  testWidgets('stays closed with a retry when the check fails', (tester) async {
    final api = await _open(tester, change: {_lock: (500, 'down')});
    expect(find.text('DASHBOARD'), findsNothing);
    api.answers[_lock] = {'locked': false, 'hasPassword': true};
    await _tap(tester, 'Try again');
    expect(find.text('Enter your password'), findsOneWidget);
  });

  test('a wrong password does not refresh the session or send twice', () async {
    await TokenStorage.writeRefreshToken('r');
    var calls = 0;
    final dio = Dio(BaseOptions(baseUrl: 'https://api.test'))
      ..httpClientAdapter = _Counting((path) {
        calls++;
        return (
          401,
          {
            'success': false,
            'error': {'code': 'WRONG_PASSWORD', 'message': 'no'}
          }
        );
      });
    dio.interceptors.add(RefreshInterceptor(dio));
    await expectLater(
        dio.post<dynamic>('/api/user/mentorship/unlock', data: {'password': 'x'}),
        throwsA(isA<DioException>()));
    expect(calls, 1);
  });
}

class _Counting implements HttpClientAdapter {
  _Counting(this.answer);
  final (int, Object) Function(String path) answer;

  @override
  void close({bool force = false}) {}

  @override
  Future<ResponseBody> fetch(RequestOptions o, Stream<Uint8List>? body,
      Future<void>? cancel) async {
    final (status, json) = answer(o.path);
    return ResponseBody.fromString(jsonEncode(json), status, headers: {
      'content-type': ['application/json'],
    });
  }
}
