// Number and date wording shared by the Mentorship dashboard sections.

const months = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', //
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/// Indian digit grouping: 1234567 → 12,34,567. Up to 2 decimals.
String grouped(num v) {
  final neg = v < 0;
  var text = v.abs().toStringAsFixed(2);
  final dot = text.indexOf('.');
  final frac = text.substring(dot + 1).replaceFirst(RegExp(r'0+$'), '');
  text = text.substring(0, dot);
  if (text.length > 3) {
    final last3 = text.substring(text.length - 3);
    final head = text
        .substring(0, text.length - 3)
        .replaceAllMapped(RegExp(r'\B(?=(\d{2})+$)'), (_) => ',');
    text = '$head,$last3';
  }
  return '${neg ? '-' : ''}$text${frac.isEmpty ? '' : '.$frac'}';
}

String inr(num v) => '₹${grouped(v)}';

/// 1200 → 1K+, 2500000 → 2.5M.
String compact(num v) {
  if (v >= 1000000) return '${(v / 1000000).toStringAsFixed(1)}M';
  if (v >= 1000) return '${(v / 1000).toStringAsFixed(0)}K+';
  return grouped(v);
}

/// Change against last week in %, one decimal; null when it can't be known.
double? growthPct(num? current, num? previous) {
  if (current == null || current == 0 || previous == null || previous == 0) {
    return null;
  }
  return ((current - previous) / previous * 1000).round() / 10;
}

/// 12.0 → "12", 12.5 → "12.5".
String trimmed(num v) =>
    v == v.roundToDouble() ? v.toInt().toString() : v.toString();

String signedPct(double v) => '${v >= 0 ? '+' : ''}${trimmed(v)}%';

String ordinal(int n) {
  final v = n % 100;
  if (v >= 11 && v <= 13) return '${n}th';
  return switch (n % 10) { 1 => '${n}st', 2 => '${n}nd', 3 => '${n}rd', _ => '${n}th' };
}

/// "45 min", "1 hr 25 min", "2 hrs".
String minutesText(num minutes) {
  final total = minutes.round() < 0 ? 0 : minutes.round();
  final h = total ~/ 60, m = total % 60;
  if (h == 0) return '$m min';
  return '$h ${h == 1 ? 'hr' : 'hrs'}${m > 0 ? ' $m min' : ''}';
}

/// A "YYYY-MM-DD" calendar day, kept in UTC so the phone's timezone can't shift it.
DateTime dayOf(String ymd) => DateTime.parse('${ymd}T00:00:00Z');
String ymdOf(DateTime d) => d.toIso8601String().substring(0, 10);
String dayText(String ymd) {
  final d = dayOf(ymd);
  return '${d.day.toString().padLeft(2, '0')} ${months[d.month - 1]} ${d.year}';
}

const _ist = Duration(hours: 5, minutes: 30);

/// The instant's wall-clock parts in India, whatever timezone the phone uses.
DateTime toIst(DateTime t) => t.toUtc().add(_ist);
String istDay(DateTime t) => ymdOf(toIst(t));
String istTime(DateTime t) {
  final d = toIst(t);
  final h = d.hour % 12 == 0 ? 12 : d.hour % 12;
  return '$h:${d.minute.toString().padLeft(2, '0')} ${d.hour < 12 ? 'am' : 'pm'}';
}

String istShortDate(DateTime t) {
  final d = toIst(t);
  return '${weekdays[d.weekday - 1]}, ${d.day} ${months[d.month - 1]}';
}
