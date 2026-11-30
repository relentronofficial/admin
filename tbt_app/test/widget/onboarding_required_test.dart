import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/features/onboarding/data/onboarding_repository.dart';
import 'package:tbt_app/features/onboarding/domain/onboarding_state.dart';
import 'package:tbt_app/features/onboarding/presentation/onboarding_screen.dart';
import 'package:tbt_app/features/onboarding/providers/onboarding_provider.dart';

class _FakeRepository extends OnboardingRepository {
  _FakeRepository(this.profile) : super(Dio());
  final Map<String, dynamic> profile;
  final saved = <Map<String, dynamic>>[];

  @override
  Future<OnboardingWizardState> getState() async => OnboardingWizardState(
        status: 'pending',
        verificationStatus: 'awaiting_kyc',
        onboardingCompleted: false,
        onboardingSubmittedAt: null,
        onboardingReviewNote: null,
        profile: profile,
        documents: const [],
      );

  @override
  Future<List<OnboardingContentStep>> getContent() async => const [];

  @override
  Future<List<(String, String)>> getCountries() async =>
      const [('IN', 'India'), ('GB', 'United Kingdom')];

  @override
  Future<Map<String, dynamic>> saveProgress(Map<String, dynamic> profile) async {
    saved.add(profile);
    return {};
  }
}

Future<void> _settle(WidgetTester t) async {
  for (var i = 0; i < 8; i++) {
    await t.pump(const Duration(milliseconds: 100));
  }
}

Future<_FakeRepository> _openProfile(
    WidgetTester t, Map<String, dynamic> profile) async {
  // Phone width, so overflowing rows fail the test. Tall, because the test
  // font's height doesn't fit the welcome step's fixed layout.
  t.view.physicalSize = const Size(400, 1100);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  final repo = _FakeRepository(profile);
  await t.pumpWidget(ProviderScope(
    overrides: [onboardingRepositoryProvider.overrideWithValue(repo)],
    child: const MaterialApp(home: OnboardingScreen()),
  ));
  await _settle(t);
  await t.tap(find.text('Get Started'));
  await _settle(t);
  return repo;
}

Future<void> _tap(WidgetTester t, String label) async {
  await t.ensureVisible(find.text(label));
  await t.pump();
  await t.tap(find.text(label));
  await _settle(t);
}

void main() {
  testWidgets('empty form: Continue shows every error and saves nothing',
      (t) async {
    final repo = await _openProfile(t, {});
    await t.tap(find.text('Continue'));
    await _settle(t);
    expect(repo.saved, isEmpty);
    expect(find.text('First name is required'), findsOneWidget);
    expect(
        find.text('GST number is required (or tick “No GST”)'), findsOneWidget);
    expect(find.text('Please select an option'), findsNWidgets(2));
  });

  testWidgets('the alternatives clear their fields and errors', (t) async {
    final repo = await _openProfile(t, {'gstNumber': 'bad'});
    await t.tap(find.text('Continue'));
    await _settle(t);
    expect(find.text('bad'), findsOneWidget);
    await _tap(t, 'No GST');
    expect(find.textContaining('GST number,'), findsNothing);
    expect(find.text('bad'), findsNothing);
    for (final label in [
      'No last name',
      'No business yet',
      'No Instagram',
      'No Facebook',
      'No website',
    ]) {
      await _tap(t, label);
    }
    expect(find.text('Team size is required'), findsNothing);
    expect(find.textContaining('(or tick'), findsNothing);
    expect(repo.saved, isEmpty);
  });

  testWidgets('a complete form saves, then the skills step saves too',
      (t) async {
    final repo = await _openProfile(t, {
      'profilePhotoUrl': 'https://x/y.webp',
      'firstName': 'Asha',
      'hasLastName': false,
      'dob': '1995-04-02',
      'gender': 'female',
      'state': 'Tamil Nadu',
      'city': 'Chennai',
      'pincode': '600001',
      'hasBusiness': false,
      'productServiceType': 'Coaching',
      'revenueGoalAfterTbt': '1Cr',
      'goalAfter90Days': 'Grow',
      'hasInstagram': false,
      'hasFacebook': false,
      'websiteUrl': 'brand.com',
      'domainHostingDetails': 'x',
      'marketingChannels': ['None'],
      'hasMarketingTeam': false,
      'hasVideoEditing': false,
      'currentChallenges': ['a', 'b', 'c'],
    });
    await _tap(t, 'Both');
    await t.tap(find.text('Continue'));
    await _settle(t);
    expect(repo.saved, hasLength(1));
    expect(repo.saved.first['preferredSessionMode'], 'hybrid');
    expect(repo.saved.first['hasGst'], false);
    expect(repo.saved.first['hasWebsite'], true);

    await t.tap(find.text('Continue'));
    await _settle(t);
    expect(repo.saved, hasLength(1));
    expect(find.textContaining('enter 0 if none'), findsWidgets);
    await t.enterText(find.byType(TextFormField).first, '0');
    await t.tap(find.text('Continue'));
    await _settle(t);
    expect(repo.saved, hasLength(2));
    expect(repo.saved.last['weeklyWebsiteOrders'], 0);
    expect(repo.saved.last['skillAds'], 5);
  });
}
