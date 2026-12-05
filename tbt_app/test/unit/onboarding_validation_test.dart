import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/features/onboarding/domain/onboarding_validation.dart';

final _now = DateTime(2026, 11, 30);

Profile complete() => editableProfile({
      'phone': '+919999999999',
      'email': 'a@b.co',
      'watchedVideoSteps': <String>[],
      'profilePhotoUrl': 'https://x/y.webp',
      'firstName': 'Asha',
      'lastName': 'R',
      'dob': '1995-04-02T00:00:00.000Z',
      'gender': 'female',
      'country': 'IN',
      'state': 'Tamil Nadu',
      'city': 'Chennai',
      'pincode': '600001',
      'businessName': 'Brand',
      'productServiceType': 'Product-based',
      'businessStartedFrom': '2020-01-01',
      'teamSize': '5',
      'businessAddress': '1 Street',
      'annualTurnover': 'Under 10L',
      'revenueGoalAfterTbt': '1Cr',
      'goalAfter90Days': 'Grow',
      'preferredSessionMode': 'hybrid',
      'websiteUrl': 'https://brand.com',
      'domainHostingDetails': 'GoDaddy',
      'instagramLink': '@brand',
      'instagramStats': '10',
      'facebookStats': '10',
      'marketingChannels': ['SEO'],
      'marketingChannelName': 'Blog',
      'hasMarketingTeam': false,
      'hasVideoEditing': false,
      'gstNumber': '22AAAAA0000A1Z5',
      'currentChallenges': ['a', 'b', 'c'],
      'weeklyWebsiteOrders': 3,
    });

Profile withValues(Map<String, dynamic> values) => complete()..addAll(values);

Map<String, String> errs(Profile p) => profileErrors(p, now: _now);

void main() {
  test('a complete profile has no errors', () {
    expect(errs(complete()), isEmpty);
    expect(skillsErrors(complete()), isEmpty);
  });

  test('an empty profile reports every required field', () {
    final expected = fieldLabels.keys.toSet().difference({
      'country', // defaults to India
      // asked only after another answer
      'marketingChannelName', 'marketingTeamDetails', 'videoEditingDetails',
      'weeklyWebsiteOrders', // skills step
    });
    expect(errs(editableProfile({})).keys.toSet(), expected);
    expect(skillsErrors({}).keys, ['weeklyWebsiteOrders']);
  });

  test('every field is required on its own', () {
    for (final field in errs(editableProfile({})).keys) {
      final p = withValues(
          {field: field == 'marketingChannels' ? <String>[] : null});
      expect(errs(p).keys, [field], reason: field);
    }
  });

  test('"do not have it" answers replace their fields', () {
    exemptedFields.forEach((flag, fields) {
      final p = complete();
      setLacks(p, flag, true);
      expect(errs(p), isEmpty, reason: flag);
      for (final f in fields) {
        expect(saveBody(p)[f], '', reason: '$flag clears $f');
      }
      expect(saveBody(p)[flag], false);

      setLacks(p, flag, false);
      expect(errs(p).keys.toSet(), fields.toSet(), reason: '$flag unticked');
    });
  });

  test('GST format is checked and stored normalised', () {
    final p = withValues({'gstNumber': 'ABC'});
    expect(errs(p)['gstNumber'], contains('valid 15-character'));
    p['gstNumber'] = ' 22aaaaa0000a1z5 ';
    expect(errs(p), isEmpty);
    expect(saveBody(p)['gstNumber'], '22AAAAA0000A1Z5');
    expect(saveBody(p)['hasGst'], true);
  });

  test('no business yet also means no GST', () {
    final p = complete();
    setLacks(p, 'hasBusiness', true);
    expect(saveBody(p)['hasGst'], false);
    expect(saveBody(p)['gstNumber'], '');
  });

  test('details are asked only for the answers that need them', () {
    expect(
      errs(withValues({
        'hasMarketingTeam': true,
        'hasVideoEditing': true,
        'marketingChannelName': '',
      })).keys.toSet(),
      {'marketingTeamDetails', 'videoEditingDetails', 'marketingChannelName'},
    );
    expect(
      errs(withValues({
        'marketingChannels': ['None'],
        'marketingChannelName': '',
      })),
      isEmpty,
    );
  });

  test('pincode follows the country; dates are checked', () {
    expect(errs(withValues({'pincode': '123'})).keys, ['pincode']);
    expect(
        errs(withValues({'country': 'GB', 'pincode': 'SW1A 1AA'})), isEmpty);
    expect(errs(withValues({'dob': '2020-01-01'}))['dob'], contains('16'));
    expect(errs(withValues({'dob': '2027-01-01'}))['dob'], contains('future'));
    expect(errs(withValues({'businessStartedFrom': '2027-01-01'})).keys,
        ['businessStartedFrom']);
    expect(errs(withValues({'businessStartedFrom': '2019'})), isEmpty);
  });

  test('save body holds only what the backend accepts, correctly typed', () {
    final p = withValues({'weeklyWebsiteOrders': '7'});
    final body = saveBody(p);
    for (final k in [
      'phone',
      'email',
      'watchedVideoSteps',
      'challenge1',
      'weeklyWebsiteOrders',
    ]) {
      expect(body.containsKey(k), false, reason: k);
    }
    expect(body['currentChallenges'], ['a', 'b', 'c']);
    expect(body['country'], 'IN');
    expect(body['preferredSessionMode'], 'hybrid');

    final skills = skillsSaveBody(p);
    expect(skills['weeklyWebsiteOrders'], 7);
    expect(skills['skillContent'], defaultSkill);
    expect(skills['weeklyLearningHours'], 1);
  });

  test('loading keeps sign-up answers and reads older saves', () {
    expect(lacks(editableProfile({'hasBusiness': false}), 'hasBusiness'), true);
    expect(
        lacks(editableProfile({'hasBusiness': false, 'businessName': 'X'}),
            'hasBusiness'),
        false);
    expect(
        lacks(editableProfile({'businessStartedFrom': '2020'}), 'hasGst'), true);
    expect(editableProfile({})['hasGst'], isNull);
  });
}
