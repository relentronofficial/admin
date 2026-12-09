/// Required-field rules of the onboarding wizard. Same rules as the web form
/// (tbt-user-web/lib/onboarding/profileValidation.ts) and the backend's submit
/// check (missingFullProfileFields in onboardingLogic.ts): every field is
/// required unless the member says they don't have it. Those answers are kept
/// in the profile itself as `has…` flags (false = "I don't have one").
library;

typedef Profile = Map<String, dynamic>;

/// "Don't have it" answer → the fields it makes unnecessary.
const Map<String, List<String>> exemptedFields = {
  'hasLastName': ['lastName'],
  'hasBusiness': [
    'businessName',
    'businessStartedFrom',
    'teamSize',
    'businessAddress',
    'annualTurnover',
    'gstNumber',
  ],
  'hasGst': ['gstNumber'],
  'hasInstagram': ['instagramLink', 'instagramStats'],
  'hasFacebook': ['facebookStats'],
  'hasWebsite': ['websiteUrl', 'domainHostingDetails'],
};

/// Shown on the review step in place of an exempted field.
const Map<String, (String flag, String text)> notApplicableText = {
  'lastName': ('hasLastName', 'No last name'),
  'businessName': ('hasBusiness', 'No business yet'),
  'gstNumber': ('hasGst', 'No GST'),
  'instagramLink': ('hasInstagram', 'No Instagram'),
  'facebookStats': ('hasFacebook', 'No Facebook'),
  'websiteUrl': ('hasWebsite', 'No website'),
};

const Map<String, String> fieldLabels = {
  'profilePhotoUrl': 'Profile photo',
  'firstName': 'First name',
  'lastName': 'Last name',
  'dob': 'Date of birth',
  'gender': 'Gender',
  'country': 'Country',
  'state': 'State',
  'city': 'City',
  'pincode': 'Pincode',
  'businessName': 'Brand name',
  'productServiceType': 'Business type',
  'businessStartedFrom': 'Business started from',
  'teamSize': 'Team size',
  'websiteUrl': 'Website link',
  'businessAddress': 'Business address',
  'annualTurnover': 'Revenue until now',
  'revenueGoalAfterTbt': 'Revenue goal after TBT',
  'goalAfter90Days': 'Learning goals',
  'preferredSessionMode': 'Preferred session mode',
  'instagramLink': 'Instagram link',
  'instagramStats': 'Instagram posts & followers',
  'facebookStats': 'Facebook posts & followers',
  'marketingChannels': 'Marketing channels',
  'marketingChannelName': 'Marketing channel name',
  'domainHostingDetails': 'Domain & hosting details',
  'hasMarketingTeam': 'Social media handling',
  'marketingTeamDetails': 'Social media team details',
  'hasVideoEditing': 'Video editing',
  'videoEditingDetails': 'Video editing details',
  'gstNumber': 'GST number',
  'challenge1': 'Key challenge 1',
  'challenge2': 'Key challenge 2',
  'challenge3': 'Key challenge 3',
  'weeklyWebsiteOrders': 'Weekly website orders',
};

/// Skill rating fields, in display order.
const Map<String, String> skillFields = {
  'skillBusinessFoundation': 'Business Foundation',
  'skillContent': 'Content Creation',
  'skillFunnels': 'Sales Funnels',
  'skillAds': 'Paid Ads',
  'skillSales': 'Sales & Closing',
  'skillOverallMarketing': 'Overall Marketing',
};

const int defaultSkill = 5;

/// Stored in weeklyLearningHours, but it is hours per day (1–24).
int learningHoursPerDay(Object? v) =>
    v is num ? v.round().clamp(1, 24).toInt() : 1;

int skillValue(Profile p, String key) {
  final v = p[key];
  return v is num ? v.round().clamp(1, 10).toInt() : defaultSkill;
}

final _pincode = RegExp(r'^[1-9]\d{5}$');
final _postal = RegExp(r'^[A-Z0-9][A-Z0-9 -]{1,11}$', caseSensitive: false);
// 15-character GSTIN, same pattern as the backend.
final _gst = RegExp(r'^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');
final _url = RegExp(r'^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$',
    caseSensitive: false);
final _isoDate = RegExp(r'^\d{4}-\d{2}-\d{2}');
const _minAge = 16;

String textOf(Profile p, String key) => (p[key] ?? '').toString().trim();

String normalizeGst(Object? v) =>
    (v ?? '').toString().replaceAll(RegExp(r'\s+'), '').toUpperCase();

/// The member said they don't have this ("No GST", "No website"…).
bool lacks(Profile p, String flag) => p[flag] == false;

/// GST also doesn't apply before there is a business.
bool lacksGst(Profile p) => lacks(p, 'hasGst') || lacks(p, 'hasBusiness');

bool isIndia(Profile p) {
  final c = textOf(p, 'country');
  return c.isEmpty || c == 'IN';
}

List<String> channelsOf(Profile p) =>
    ((p['marketingChannels'] as List?) ?? const [])
        .map((c) => c.toString())
        .toList();

bool needsChannelName(Profile p) => channelsOf(p).any((c) => c != 'None');

/// Date part of an ISO value ("2001-05-09T00:00:00.000Z" → "2001-05-09").
String dateText(Profile p, String key) {
  final t = textOf(p, key);
  return _isoDate.hasMatch(t) ? t.substring(0, 10) : t;
}

/// The form's working copy of the profile the server returned.
Profile editableProfile(Profile server) {
  final p = Profile.from(server)
    // Read-only here; the backend rejects keys the member may not set. Watched
    // videos are not edited by this form, so a stale copy is never sent back.
    ..remove('phone')
    ..remove('email')
    ..remove('watchedVideoSteps');

  final challenges = p.remove('currentChallenges');
  for (var i = 0; i < 3; i++) {
    p['challenge${i + 1}'] = challenges is List && challenges.length > i
        ? (challenges[i] ?? '').toString()
        : '';
  }
  final channels = p['marketingChannels'];
  p['marketingChannels'] = channels is List
      ? channels.map((c) => c.toString()).toList()
      : <String>[];
  if (textOf(p, 'country').isEmpty) p['country'] = 'IN';

  // A value always wins over an older "don't have it" answer.
  if (textOf(p, 'lastName').isNotEmpty) p['hasLastName'] = true;
  if (textOf(p, 'businessName').isNotEmpty) p['hasBusiness'] = true;
  // Saved before the GST answer existed: no number on a saved form means the
  // member had ticked "No GST" (same inference as the web form).
  if (p['hasGst'] == null &&
      textOf(p, 'businessStartedFrom').isNotEmpty &&
      textOf(p, 'gstNumber').isEmpty) {
    p['hasGst'] = false;
  }
  return p;
}

/// Ticks or unticks a "don't have it" answer, clearing the fields it replaces.
void setLacks(Profile p, String flag, bool lacksIt) {
  p[flag] = !lacksIt;
  if (!lacksIt) return;
  for (final f in exemptedFields[flag]!) {
    p[f] = '';
  }
  if (flag == 'hasWebsite') p.remove('weeklyWebsiteOrders');
}

/// Body for PATCH /api/onboarding. Every answer is stored, and the fields an
/// answer replaces are cleared.
Profile saveBody(Profile profile) {
  final body = <String, dynamic>{};
  profile.forEach((k, v) {
    // Typed text until the skills step stores it as a number.
    if (k == 'weeklyWebsiteOrders') return;
    final value = v is String ? v.trim() : v;
    if (value == null || value == '' || k.startsWith('challenge')) return;
    body[k] = value;
  });
  body['currentChallenges'] = [
    for (var i = 1; i <= 3; i++) textOf(profile, 'challenge$i'),
  ].where((c) => c.isNotEmpty).toList();

  for (final flag in exemptedFields.keys) {
    body[flag] = !lacks(profile, flag);
    if (lacks(profile, flag)) {
      for (final f in exemptedFields[flag]!) {
        body[f] = '';
      }
    }
  }
  if (lacksGst(profile)) {
    body['hasGst'] = false;
  } else if (body['gstNumber'] != null) {
    body['gstNumber'] = normalizeGst(body['gstNumber']);
  }
  return body;
}

/// What the skills step shows is what gets stored, touched or not.
Profile skillsSaveBody(Profile p) => {
      for (final key in skillFields.keys) key: skillValue(p, key),
      'weeklyLearningHours': learningHoursPerDay(p['weeklyLearningHours']),
      'hasWebsite': !lacks(p, 'hasWebsite'),
      if (!lacks(p, 'hasWebsite') &&
          int.tryParse(textOf(p, 'weeklyWebsiteOrders')) != null)
        'weeklyWebsiteOrders': int.parse(textOf(p, 'weeklyWebsiteOrders')),
    };

int _ageOn(DateTime dob, DateTime today) {
  var age = today.year - dob.year;
  if (today.month < dob.month ||
      (today.month == dob.month && today.day < dob.day)) {
    age--;
  }
  return age;
}

/// Errors of the profile step, keyed by field. Empty = valid.
Map<String, String> profileErrors(Profile p, {DateTime? now}) {
  final today = now ?? DateTime.now();
  final e = <String, String>{};
  void req(String key, String message) {
    if (textOf(p, key).isEmpty) e[key] = message;
  }

  final business = !lacks(p, 'hasBusiness');

  req('profilePhotoUrl', 'Profile photo is required');
  req('firstName', 'First name is required');
  if (!lacks(p, 'hasLastName')) {
    req('lastName', 'Last name is required (or tick “No last name”)');
  }

  final dob = dateText(p, 'dob');
  if (dob.isEmpty) {
    e['dob'] = 'Date of birth is required';
  } else {
    final d = DateTime.tryParse(dob);
    if (d == null || _ageOn(d, today) > 100) {
      e['dob'] = 'Enter a valid date of birth';
    } else if (d.isAfter(today)) {
      e['dob'] = "Date of birth can't be in the future";
    } else if (_ageOn(d, today) < _minAge) {
      e['dob'] = 'You must be at least $_minAge years old';
    }
  }
  req('gender', 'Please select your gender');

  req('state', 'State is required');
  req('city', 'City is required');
  final pin = textOf(p, 'pincode');
  if (pin.isEmpty) {
    e['pincode'] = isIndia(p)
        ? 'Pincode is required'
        : 'Postal code is required (enter 00000 if your country has none)';
  } else if (isIndia(p) && !_pincode.hasMatch(pin)) {
    e['pincode'] = 'Enter a valid 6-digit pincode';
  } else if (!isIndia(p) && !_postal.hasMatch(pin)) {
    e['pincode'] = 'Enter a valid postal code';
  }

  req('productServiceType', 'Please select a business type');
  if (business) {
    req('businessName', 'Brand name is required (or tick “No business yet”)');
    req('businessStartedFrom', 'Please select when your business started');
    final started = dateText(p, 'businessStartedFrom');
    final d = _isoDate.hasMatch(started) ? DateTime.tryParse(started) : null;
    if (d != null && d.isAfter(today)) {
      e['businessStartedFrom'] = "This date can't be in the future";
    }
    req('teamSize', 'Team size is required');
    req('businessAddress', 'Business address is required');
    req('annualTurnover', 'Please select your revenue range');
  }
  req('revenueGoalAfterTbt', 'Revenue goal is required');
  req('goalAfter90Days', 'Learning goal is required');
  req('preferredSessionMode', 'Please select a session mode');

  if (!lacks(p, 'hasWebsite')) {
    final url = textOf(p, 'websiteUrl');
    if (url.isEmpty) {
      e['websiteUrl'] = 'Website link is required (or tick “No website”)';
    } else if (!_url.hasMatch(url)) {
      e['websiteUrl'] = 'Enter a valid website, e.g. https://yourbrand.com';
    }
    req('domainHostingDetails',
        'Domain & hosting details are required (or tick “No website”)');
  }
  if (!lacks(p, 'hasInstagram')) {
    req('instagramLink',
        'Instagram link is required (or tick “No Instagram”)');
    req('instagramStats',
        'Instagram stats are required (or tick “No Instagram”)');
  }
  if (!lacks(p, 'hasFacebook')) {
    req('facebookStats', 'Facebook stats are required (or tick “No Facebook”)');
  }

  if (channelsOf(p).isEmpty) {
    e['marketingChannels'] = 'Select at least one channel (or “None”)';
  } else if (needsChannelName(p)) {
    req('marketingChannelName', 'Marketing channel name is required');
  }

  if (p['hasMarketingTeam'] == null) {
    e['hasMarketingTeam'] = 'Please select an option';
  } else if (p['hasMarketingTeam'] == true) {
    req('marketingTeamDetails', 'Please describe your social media team');
  }
  if (p['hasVideoEditing'] == null) {
    e['hasVideoEditing'] = 'Please select an option';
  } else if (p['hasVideoEditing'] == true) {
    req('videoEditingDetails', 'Please describe your video editing setup');
  }

  if (!lacksGst(p)) {
    final gst = normalizeGst(p['gstNumber']);
    if (gst.isEmpty) {
      e['gstNumber'] = 'GST number is required (or tick “No GST”)';
    } else if (!_gst.hasMatch(gst)) {
      e['gstNumber'] =
          'Enter a valid 15-character GST number, e.g. 22AAAAA0000A1Z5';
    }
  }

  req('challenge1', 'Please enter your primary business obstacle');
  req('challenge2', 'Please enter your secondary concern');
  req('challenge3', 'Please enter other support you need');
  return e;
}

/// Errors of the skills step (the sliders always have a value).
Map<String, String> skillsErrors(Profile p) {
  if (lacks(p, 'hasWebsite')) return {};
  final orders = int.tryParse(textOf(p, 'weeklyWebsiteOrders'));
  return orders == null || orders < 0
      ? {
          'weeklyWebsiteOrders':
              'Weekly orders are required (enter 0 if none)'
        }
      : {};
}
