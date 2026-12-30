import 'package:flutter/material.dart';

import '../../../../shared/theme/theme_tokens.dart';
import '../../data/course_reports_service.dart';

/// Filled, rounded box shared by the weekly report and setup form fields.
InputDecoration formFieldDecoration(
  BuildContext context, {
  String? hint,
  String? error,
  Widget? suffixIcon,
}) {
  final t = context.tokens;
  final accent = Theme.of(context).colorScheme.primary;
  OutlineInputBorder border(Color c) => OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: BorderSide(color: c),
      );
  return InputDecoration(
    hintText: hint,
    errorText: error,
    errorMaxLines: 3,
    suffixIcon: suffixIcon,
    hintStyle: TextStyle(color: t.textMuted, fontSize: 14),
    filled: true,
    fillColor: t.bgInput,
    counterText: '',
    contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
    border: border(t.borderInput),
    enabledBorder: border(t.borderInput),
    focusedBorder: border(accent),
    errorBorder: border(Theme.of(context).colorScheme.error),
    focusedErrorBorder: border(Theme.of(context).colorScheme.error),
  );
}

/// Question or field name, with a red star or "(optional)".
class FormFieldLabel extends StatelessWidget {
  const FormFieldLabel(this.text, {super.key, required this.required});

  final String text;
  final bool required;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Text.rich(
          TextSpan(
            text: text,
            children: [
              if (required)
                TextSpan(
                  text: ' *',
                  style: TextStyle(color: Theme.of(context).colorScheme.primary),
                )
              else
                TextSpan(
                  text: ' (optional)',
                  style: TextStyle(
                    color: context.tokens.textMuted,
                    fontWeight: FontWeight.w400,
                  ),
                ),
            ],
          ),
          style: TextStyle(
            color: context.tokens.textPrimary,
            fontSize: 13,
            fontWeight: FontWeight.w600,
          ),
        ),
      );
}

/// One admin-written weekly report question, drawn for its answer type.
class WeeklyQuestionField extends StatelessWidget {
  const WeeklyQuestionField({
    super.key,
    required this.question,
    required this.value,
    required this.enabled,
    required this.onChanged,
  });

  final WeeklyQuestion question;
  final Object? value;
  final bool enabled;
  final ValueChanged<Object> onChanged;

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          FormFieldLabel(question.question, required: question.required),
          if (question.help.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Text(
                question.help,
                style: TextStyle(
                  color: context.tokens.textSecondary,
                  fontSize: 12,
                ),
              ),
            ),
          _input(context),
        ],
      );

  Widget _input(BuildContext context) {
    final text = value is List ? '' : (value?.toString() ?? '');
    switch (question.type) {
      case 'yes_no':
        return _chips(context, const ['Yes', 'No'], text);
      case 'rating':
        return _chips(context, [for (var i = 1; i <= 10; i++) '$i'], text);
      case 'single_choice':
        return Column(children: [
          for (final o in question.options)
            RadioListTile<String>(
              value: o,
              groupValue: text,
              onChanged: enabled ? (v) => onChanged(v!) : null,
              title: Text(o, style: const TextStyle(fontSize: 14)),
              contentPadding: EdgeInsets.zero,
              dense: true,
            ),
        ]);
      case 'multi_choice':
        final picked = value is List ? (value as List).cast<String>() : const <String>[];
        return Column(children: [
          for (final o in question.options)
            CheckboxListTile(
              value: picked.contains(o),
              onChanged: enabled
                  ? (on) => onChanged(on == true
                      ? [...picked, o]
                      : picked.where((p) => p != o).toList())
                  : null,
              title: Text(o, style: const TextStyle(fontSize: 14)),
              controlAffinity: ListTileControlAffinity.leading,
              contentPadding: EdgeInsets.zero,
              dense: true,
            ),
        ]);
      case 'date':
        return OutlinedButton.icon(
          onPressed: enabled ? () => _pickDate(context, text) : null,
          icon: const Icon(Icons.calendar_today_outlined, size: 16),
          label: Text(text.isEmpty ? 'Choose a date' : text),
          style: OutlinedButton.styleFrom(
            minimumSize: const Size.fromHeight(48),
            alignment: Alignment.centerLeft,
          ),
        );
      default:
        final long = question.type == 'long_text';
        return TextFormField(
          initialValue: text,
          enabled: enabled,
          onChanged: onChanged,
          minLines: long ? 4 : 1,
          maxLines: long ? 8 : 1,
          maxLength: long ? 2000 : (question.type == 'short_text' ? 300 : 20),
          keyboardType: question.type == 'number'
              ? const TextInputType.numberWithOptions(decimal: true, signed: true)
              : (long ? TextInputType.multiline : TextInputType.text),
          style: TextStyle(color: context.tokens.textPrimary, fontSize: 14),
          decoration: formFieldDecoration(context),
        );
    }
  }

  Widget _chips(BuildContext context, List<String> choices, String selected) =>
      Wrap(
        spacing: 8,
        runSpacing: 4,
        children: [
          for (final c in choices)
            ChoiceChip(
              label: Text(c),
              selected: selected == c,
              onSelected: enabled ? (_) => onChanged(c) : null,
            ),
        ],
      );

  Future<void> _pickDate(BuildContext context, String current) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: DateTime.tryParse(current) ?? DateTime.now(),
      firstDate: DateTime(1950),
      lastDate: DateTime(2100),
    );
    if (picked != null) onChanged(picked.toIso8601String().substring(0, 10));
  }
}
