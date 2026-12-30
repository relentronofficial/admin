import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/features/courses/data/ecommerce_setup_service.dart';
import 'package:tbt_app/features/courses/presentation/shopify_setup_form_screen.dart';

import 'fake_api.dart';

const _path = '/api/user/ecommerce-setup-form';

FakeApi _api({Object? post = const {'memberId': 'm'}}) => FakeApi({
      'GET $_path': {
        'submission': null,
        'prefill': {
          'fullName': 'Kavi R', 'email': 'kavi@example.com', 'phone': '9000000001', 'companyName': null,
          'country': 'IN', 'state': 'Tamil Nadu', 'city': 'Madurai', 'postalCode': '625001', 'websiteUrl': null, //
        },
      },
      'GET /api/location/countries': [
        {'name': 'India', 'isoCode': 'IN'},
        {'name': 'Singapore', 'isoCode': 'SG'},
      ],
      'POST $_path': post,
    });

Future<List<Object?>> _open(WidgetTester tester, FakeApi api) async {
  tester.view.physicalSize = const Size(400, 1800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final popped = <Object?>[];
  await tester.pumpWidget(ProviderScope(
    overrides: [
      ecommerceSetupServiceProvider.overrideWithValue(EcommerceSetupService(api.dio)),
    ],
    child: MaterialApp(
      theme: ThemeData.dark(),
      home: Builder(
        builder: (context) => TextButton(
          onPressed: () async => popped.add(await Navigator.of(context).push<bool>(
              MaterialPageRoute(builder: (_) => const ShopifySetupFormScreen()))),
          child: const Text('open'),
        ),
      ),
    ),
  ));
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
  return popped;
}

void main() {
  test('domain and field rules match the server', () {
    expect(cleanDomain('https://www.MyStore.com/shop?x=1'), 'mystore.com');
    expect(cleanDomain('my store'), isNull);
    expect(cleanDomain('localhost'), isNull);
    expect(setupFormErrors(true, {'websiteUrl': 'mystore.in/shop', 'domainName': 'mystore.in'}), isEmpty);
    expect(setupFormErrors(true, {'websiteUrl': 'ftp://mystore.in', 'domainName': ''}).keys, ['websiteUrl', 'domainName']);
    final ok = {'fullName': 'Kavi R', 'email': 'k@x.in', 'companyName': 'Kavi Crafts', 'phone': '+91 90000 00001'};
    expect(setupFormErrors(false, ok), isEmpty);
    expect(setupFormErrors(false, {...ok, 'phone': '12ab', 'email': 'k@x', 'postalCode': '!'}).keys, ['email', 'phone', 'postalCode']);
    expect(setupFormErrors(false, {}).keys, ['fullName', 'email', 'companyName', 'phone']);
  });

  test('an earlier submission wins over the profile and keeps its answer', () {
    final start = SetupFormStart.fromJson({
      'submission': {'hasExistingStore': null, 'fullName': 'Kavi Raj', 'city': null},
      'prefill': {'fullName': 'Kavi', 'city': 'Madurai'},
    });
    expect(start.hasStore, isFalse);
    expect(start.values, {'fullName': 'Kavi Raj', 'city': 'Madurai'});
  });

  testWidgets('Yes: only the website and domain are asked and sent', (tester) async {
    final api = _api();
    final popped = await _open(tester, api);
    expect(find.text('Submit & start learning'), findsNothing);
    await tester.tap(find.text('Yes, I have one'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('fullName')), findsNothing);

    await tester.enterText(find.byKey(const ValueKey('websiteUrl')), 'https://www.kavi.in');
    await tester.tap(find.text('Submit & start learning'));
    await tester.pumpAndSettle();
    expect(api.sent['POST $_path'],
        {'hasExistingStore': true, 'websiteUrl': 'https://www.kavi.in', 'domainName': 'kavi.in'});
    expect(popped, [true]);
  });

  testWidgets('No: starts from the profile, blocks on a missing field, then sends', (tester) async {
    final api = _api();
    final popped = await _open(tester, api);
    await tester.tap(find.text('No, not yet'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Submit & start learning'));
    await tester.pumpAndSettle();
    expect(find.text('Please enter your company or website name.'), findsOneWidget);
    expect(api.sent.containsKey('POST $_path'), isFalse);

    await tester.enterText(find.byKey(const ValueKey('companyName')), 'Kavi Crafts');
    await tester.tap(find.text('Submit & start learning'));
    await tester.pumpAndSettle();
    expect(api.sent['POST $_path'], {
      'hasExistingStore': false, 'fullName': 'Kavi R', 'email': 'kavi@example.com', 'companyName': 'Kavi Crafts',
      'phone': '9000000001', 'address': '', 'streetAddress': '', 'country': 'IN', 'state': 'Tamil Nadu',
      'city': 'Madurai', 'postalCode': '625001', //
    });
    expect(popped, [true]);
  });

  testWidgets('a server refusal keeps the form open and says why', (tester) async {
    final popped = await _open(tester, _api(post: (400, 'Please check the highlighted fields.')));
    await tester.tap(find.text('Yes, I have one'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('websiteUrl')), 'kavi.in');
    await tester.tap(find.text('Submit & start learning'));
    await tester.pumpAndSettle();
    expect(find.text('Please check the highlighted fields.'), findsOneWidget);
    expect(popped, isEmpty);
  });
}
