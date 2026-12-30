import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/exceptions/app_exception.dart';
import '../../../shared/theme/theme_tokens.dart';
import '../data/ecommerce_setup_service.dart';
import 'widgets/weekly_question_field.dart';

/// Shopify Tech Setup Form. Pops with `true` once submitted.
class ShopifySetupFormScreen extends ConsumerStatefulWidget {
  const ShopifySetupFormScreen({super.key});

  @override
  ConsumerState<ShopifySetupFormScreen> createState() =>
      _ShopifySetupFormScreenState();
}

class _ShopifySetupFormScreenState
    extends ConsumerState<ShopifySetupFormScreen> {
  final _fields = {
    for (final k in [...kSetupStoreFields, ...kSetupNewStoreFields])
      if (k != 'country') k: TextEditingController(),
  };
  String _country = 'IN';
  Map<String, String> _countries = const {'IN': 'India'};
  bool? _hasStore;
  bool _loading = true;
  bool _loadFailed = false;
  bool _showErrors = false;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in _fields.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    final service = ref.read(ecommerceSetupServiceProvider);
    try {
      final (start, countries) =
          await (service.load(), service.countries()).wait;
      if (!mounted) return;
      setState(() {
        start.values.forEach((k, v) => _fields[k]?.text = v);
        _countries = countries;
        _country = start.values['country'] ?? 'IN';
        _hasStore = start.hasStore;
        _loading = false;
      });
      _fillDomain();
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadFailed = true;
        });
      }
    }
  }

  /// Takes the domain from the website address while it is still empty.
  void _fillDomain() {
    final domain = _fields['domainName']!;
    if (domain.text.trim().isEmpty) {
      domain.text = cleanDomain(_fields['websiteUrl']!.text) ?? '';
    }
  }

  Map<String, String> get _values => {
        for (final e in _fields.entries) e.key: e.value.text,
        'country': _country,
      };

  Future<void> _submit() async {
    final hasStore = _hasStore;
    if (hasStore == null) return;
    if (hasStore) _fillDomain();
    final messenger = ScaffoldMessenger.of(context);
    if (setupFormErrors(hasStore, _values).isNotEmpty) {
      setState(() => _showErrors = true);
      messenger.showSnackBar(
        const SnackBar(content: Text('Please check the highlighted fields.')),
      );
      return;
    }
    setState(() => _submitting = true);
    try {
      await ref.read(ecommerceSetupServiceProvider).submit(hasStore, _values);
      if (!mounted) return;
      messenger.showSnackBar(
        const SnackBar(content: Text("You're all set! Your videos are unlocked.")),
      );
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _submitting = false);
      messenger.showSnackBar(SnackBar(
        content: Text(e is AppException
            ? e.message
            : 'Something went wrong. Please try again.'),
      ));
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;
    return Scaffold(
      backgroundColor: t.bgPage,
      appBar: AppBar(
        backgroundColor: t.bgSurface,
        elevation: 0,
        scrolledUnderElevation: 0,
        title: Text(
          'Shopify Tech Setup Form',
          style: TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w700,
            color: t.textPrimary,
          ),
        ),
      ),
      body: SafeArea(child: _body(context)),
    );
  }

  Widget _body(BuildContext context) {
    final t = context.tokens;
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_loadFailed) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text("We couldn't load the form.",
                style: TextStyle(color: t.textSecondary)),
            TextButton(
              onPressed: () {
                setState(() {
                  _loading = true;
                  _loadFailed = false;
                });
                _load();
              },
              child: const Text('Try again'),
            ),
          ],
        ),
      );
    }
    final hasStore = _hasStore;
    final errors = _showErrors && hasStore != null
        ? setupFormErrors(hasStore, _values)
        : const <String, String>{};

    Widget field(
      String key,
      String label, {
      bool required = false,
      String? hint,
      TextInputType? keyboard,
      TextCapitalization caps = TextCapitalization.none,
      Iterable<String>? autofill,
    }) =>
        Padding(
          padding: const EdgeInsets.only(bottom: 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              FormFieldLabel(label, required: required),
              TextField(
                key: ValueKey(key),
                controller: _fields[key],
                enabled: !_submitting,
                keyboardType: keyboard,
                textCapitalization: caps,
                autofillHints: autofill,
                autocorrect: false,
                textInputAction: TextInputAction.next,
                onChanged: (_) {
                  if (_showErrors) setState(() {});
                },
                onEditingComplete: () {
                  if (key == 'websiteUrl') _fillDomain();
                  FocusScope.of(context).nextFocus();
                },
                style: TextStyle(color: t.textPrimary, fontSize: 14),
                decoration: formFieldDecoration(
                  context,
                  hint: hint,
                  error: errors[key],
                ),
              ),
            ],
          ),
        );

    return SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Our tech team uses these details to set up your Shopify store. '
            'It takes about a minute, then your e-commerce videos unlock.',
            style: TextStyle(color: t.textSecondary, fontSize: 14, height: 1.5),
          ),
          const SizedBox(height: 20),
          const FormFieldLabel(
            'Do you have an existing e-commerce website?',
            required: true,
          ),
          SegmentedButton<bool>(
            segments: const [
              ButtonSegment(value: true, label: Text('Yes, I have one')),
              ButtonSegment(value: false, label: Text('No, not yet')),
            ],
            selected: {if (hasStore != null) hasStore},
            emptySelectionAllowed: true,
            onSelectionChanged: _submitting
                ? null
                : (s) {
                    if (s.isEmpty) return;
                    setState(() {
                      _hasStore = s.first;
                      _showErrors = false;
                    });
                  },
          ),
          const SizedBox(height: 24),
          if (hasStore == true) ...[
            field('websiteUrl', 'Website URL',
                required: true,
                hint: 'https://yourstore.com',
                keyboard: TextInputType.url),
            field('domainName', 'Domain name',
                required: true,
                hint: 'yourstore.com',
                keyboard: TextInputType.url),
          ],
          if (hasStore == false) ...[
            field('fullName', 'Full name',
                required: true,
                caps: TextCapitalization.words,
                autofill: const [AutofillHints.name]),
            field('email', 'Email for Shopify management',
                required: true,
                hint: 'you@yourbusiness.com',
                keyboard: TextInputType.emailAddress,
                autofill: const [AutofillHints.email]),
            field('companyName', 'Company / website name',
                required: true, caps: TextCapitalization.words),
            field('phone', 'Phone',
                required: true,
                hint: '+91 98765 43210',
                keyboard: TextInputType.phone,
                autofill: const [AutofillHints.telephoneNumber]),
            field('address', 'Address',
                hint: 'Area, landmark', caps: TextCapitalization.words),
            field('streetAddress', 'Street address',
                hint: 'Door no., street', caps: TextCapitalization.words),
            const FormFieldLabel('Country', required: false),
            DropdownButtonFormField<String>(
              value: _countries.containsKey(_country) ? _country : null,
              isExpanded: true,
              dropdownColor: t.bgModal,
              style: TextStyle(color: t.textPrimary, fontSize: 14),
              decoration: formFieldDecoration(context),
              items: [
                for (final c in _countries.entries)
                  DropdownMenuItem(value: c.key, child: Text(c.value)),
              ],
              onChanged: _submitting
                  ? null
                  : (v) => setState(() => _country = v ?? 'IN'),
            ),
            const SizedBox(height: 16),
            field('state', 'State', caps: TextCapitalization.words),
            field('city', 'City', caps: TextCapitalization.words),
            field('postalCode', 'Postal code', hint: '625001'),
          ],
          if (hasStore != null)
            FilledButton(
              onPressed: _submitting ? null : _submit,
              style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(50),
              ),
              child: Text(_submitting ? 'Submitting…' : 'Submit & start learning'),
            ),
          const SizedBox(height: 24),
        ],
      ),
    );
  }
}
