import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/core/exceptions/app_exception.dart';
import 'package:tbt_app/features/onboarding/data/onboarding_repository.dart';
import 'package:tbt_app/features/onboarding/domain/onboarding_state.dart';
import 'package:tbt_app/features/onboarding/presentation/onboarding_screen.dart';
import 'package:tbt_app/features/onboarding/presentation/onboarding_video.dart';
import 'package:tbt_app/features/onboarding/providers/onboarding_provider.dart';

class _FakeRepository extends OnboardingRepository {
  _FakeRepository(this.profile, {this.content = const []}) : super(Dio());
  final Map<String, dynamic> profile;
  final List<OnboardingContentStep> content;
  bool failSaves = false;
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
  Future<List<OnboardingContentStep>> getContent() async => content;

  @override
  Future<List<(String, String)>> getCountries() async =>
      const [('IN', 'India'), ('GB', 'United Kingdom')];

  @override
  Future<Map<String, dynamic>> saveProgress(Map<String, dynamic> profile) async {
    if (failSaves) throw const NetworkException();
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
    WidgetTester t, Map<String, dynamic> profile,
    {List<OnboardingContentStep> content = const []}) async {
  // Phone width, so overflowing rows fail the test. Tall, because the test
  // font's height doesn't fit the welcome step's fixed layout.
  t.view.physicalSize = const Size(400, 1100);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  final repo = _FakeRepository(profile, content: content);
  await t.pumpWidget(ProviderScope(
    overrides: [
      onboardingRepositoryProvider.overrideWithValue(repo),
      // Stands in for the native player: a tap is "watched to 80 %".
      onboardingVideoBuilderProvider.overrideWithValue((url, onWatched) =>
          TextButton(onPressed: onWatched, child: Text('play $url'))),
    ],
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

  group('video steps', () {
    const steps = [
      OnboardingContentStep(
          id: '1', stepKey: 'intro', title: 'Intro', videoUrl: 'v1'),
      OnboardingContentStep(
          id: '2', stepKey: 'rules', title: 'Rules', videoUrl: 'v2'),
      OnboardingContentStep(
          id: '3', stepKey: 'text', title: 'Text only', videoUrl: ''),
    ];

    testWidgets('Continue waits for each video, and each is saved', (t) async {
      final repo = await _openProfile(t, {}, content: steps);
      expect(find.text('Watch the video to continue'), findsOneWidget);
      await t.tap(find.text('Continue'));
      await _settle(t);
      expect(find.text('play v1'), findsOneWidget);

      await t.tap(find.text('play v1'));
      await t.tap(find.text('play v1')); // reported again: saved once
      await _settle(t);
      expect(repo.saved, [
        {
          'watchedVideoSteps': ['intro']
        }
      ]);
      await t.tap(find.text('Continue'));
      await _settle(t);

      expect(find.text('Watch the video to continue'), findsOneWidget);
      await t.tap(find.text('play v2'));
      await _settle(t);
      expect(repo.saved.last, {
        'watchedVideoSteps': ['intro', 'rules']
      });
      await t.tap(find.text('Continue'));
      await _settle(t);

      // No video here: nothing to wait for.
      expect(find.text('Text only'), findsOneWidget);
      expect(find.text('Watch the video to continue'), findsNothing);
      await t.tap(find.text('Continue'));
      await _settle(t);
      expect(find.text('Personal Information'), findsOneWidget);
    });

    testWidgets('videos already watched do not block', (t) async {
      await _openProfile(
          t,
          {
            'watchedVideoSteps': ['intro']
          },
          content: steps);
      expect(find.text('Watch the video to continue'), findsNothing);
      await t.tap(find.text('Continue'));
      await _settle(t);
      expect(find.text('play v2'), findsOneWidget);
    });

    testWidgets('a failed save does not trap the member', (t) async {
      final repo = await _openProfile(t, {}, content: steps);
      repo.failSaves = true;
      await t.tap(find.text('play v1'));
      await _settle(t);
      await t.tap(find.text('Continue'));
      await _settle(t);
      expect(find.text('play v2'), findsOneWidget);
      // The next save carries the one that failed.
      repo.failSaves = false;
      await t.tap(find.text('play v2'));
      await _settle(t);
      expect(repo.saved, [
        {
          'watchedVideoSteps': ['intro', 'rules']
        }
      ]);
    });
  });
}
