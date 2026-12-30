import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api.dart';
import '../../../shared/api/dio_client.dart';
import '../../../shared/api/dio_provider.dart';

/// Shopify Tech Setup Form: asked once, before the e-commerce course videos.
/// Rules match the server (backend/src/lib/ecommerceSetupForm.ts).

const kSetupStoreFields = ['websiteUrl', 'domainName'];
const kSetupNewStoreFields = [
  'fullName', 'email', 'companyName', 'phone', 'address', 'streetAddress',
  'country', 'state', 'city', 'postalCode', //
];

final _hostRe = RegExp(
  r'^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.[a-z]{2,63}$',
  caseSensitive: false,
);
final _schemeRe = RegExp(r'^[a-z][a-z0-9+.-]*://', caseSensitive: false);
final _emailRe = RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]{2,}$');

/// "https://www.MyStore.com/shop" → "mystore.com", or null if not a domain.
String? cleanDomain(String v) {
  final host = v
      .trim()
      .toLowerCase()
      .replaceFirst(_schemeRe, '')
      .split(RegExp('[/?#:]'))
      .first
      .replaceFirst(RegExp(r'^www\.'), '')
      .replaceFirst(RegExp(r'\.$'), '');
  return _hostRe.hasMatch(host) ? host : null;
}

bool _isWebsite(String v) {
  final t = v.trim();
  if (t.contains(RegExp(r'\s'))) return false;
  final uri = Uri.tryParse(_schemeRe.hasMatch(t) ? t : 'https://$t');
  return uri != null &&
      (uri.scheme == 'https' || uri.scheme == 'http') &&
      _hostRe.hasMatch(uri.host);
}

/// Field → message, for the answer given. Empty means ready to send.
Map<String, String> setupFormErrors(bool hasStore, Map<String, String> values) {
  String v(String k) => (values[k] ?? '').trim();
  final e = <String, String>{};
  if (hasStore) {
    if (v('websiteUrl').isEmpty) {
      e['websiteUrl'] = 'Please enter your website URL.';
    } else if (!_isWebsite(v('websiteUrl'))) {
      e['websiteUrl'] =
          'Please enter a valid website URL, like https://yourstore.com.';
    }
    if (v('domainName').isEmpty) {
      e['domainName'] = 'Please enter your domain name.';
    } else if (cleanDomain(v('domainName')) == null) {
      e['domainName'] = 'Please enter a valid domain name, like yourstore.com.';
    }
    return e;
  }
  if (v('fullName').length < 2) e['fullName'] = 'Please enter your full name.';
  if (v('email').isEmpty) {
    e['email'] = 'Please enter the email for Shopify management.';
  } else if (!_emailRe.hasMatch(v('email'))) {
    e['email'] = 'Please enter a valid email address.';
  }
  if (v('companyName').isEmpty) {
    e['companyName'] = 'Please enter your company or website name.';
  }
  final digits = v('phone').replaceAll(RegExp(r'\D'), '');
  if (v('phone').isEmpty) {
    e['phone'] = 'Please enter your phone number.';
  } else if (!RegExp(r'^\+?[\d\s()-]+$').hasMatch(v('phone')) ||
      digits.length < 7 ||
      digits.length > 15) {
    e['phone'] = 'Please enter a valid phone number.';
  }
  if (v('postalCode').isNotEmpty &&
      !RegExp(r'^[A-Za-z0-9 -]{3,12}$').hasMatch(v('postalCode'))) {
    e['postalCode'] = 'Please enter a valid postal code.';
  }
  return e;
}

/// What the member gave before (an earlier submission, else their profile).
class SetupFormStart {
  const SetupFormStart({required this.values, this.hasStore});

  final Map<String, String> values;

  /// Null until the member has answered the first question.
  final bool? hasStore;

  factory SetupFormStart.fromJson(Map<String, dynamic> j) {
    final submission = (j['submission'] as Map?)?.cast<String, dynamic>();
    final merged = <String, dynamic>{
      ...?(j['prefill'] as Map?)?.cast<String, dynamic>(),
      for (final e in (submission ?? const <String, dynamic>{}).entries)
        if (e.value != null) e.key: e.value,
    };
    return SetupFormStart(
      hasStore: submission == null ? null : submission['hasExistingStore'] == true,
      values: {
        for (final k in [...kSetupStoreFields, ...kSetupNewStoreFields])
          if (merged[k] is String) k: merged[k] as String,
      },
    );
  }
}

class EcommerceSetupService {
  const EcommerceSetupService(this._dio);
  final Dio _dio;

  Future<SetupFormStart> load() async {
    try {
      final res = await _dio.get<Map<String, dynamic>>(kEcommerceSetupForm);
      return SetupFormStart.fromJson(
          (res.data?['data'] as Map? ?? const {}).cast<String, dynamic>());
    } on DioException catch (e) {
      throw mapDioError(e);
    }
  }

  Future<void> submit(bool hasStore, Map<String, String> values) async {
    try {
      await _dio.post<dynamic>(kEcommerceSetupForm, data: {
        'hasExistingStore': hasStore,
        for (final k in hasStore ? kSetupStoreFields : kSetupNewStoreFields)
          k: (values[k] ?? '').trim(),
      });
    } on DioException catch (e) {
      throw mapDioError(e);
    }
  }

  /// ISO code → name. India alone if the list can't be loaded.
  Future<Map<String, String>> countries() async {
    try {
      final res = await _dio.get<Map<String, dynamic>>(kLocationCountries);
      final list = {
        for (final c in (res.data?['data'] as List? ?? const []))
          (c as Map)['isoCode'] as String: c['name'] as String,
      };
      if (list.isNotEmpty) return list;
    } catch (_) {}
    return const {'IN': 'India'};
  }
}

final ecommerceSetupServiceProvider = Provider<EcommerceSetupService>(
  (ref) => EcommerceSetupService(ref.watch(dioProvider)),
);
