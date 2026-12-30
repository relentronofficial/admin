// Points for the "Weekly Revenue & Order Trajectory" chart. Same rules as the
// web's revenuePeriods.ts: daily values sit on their real dates; a week saved
// without daily values counts on its Thursday (the day that decides which month
// and year an ISO week belongs to). A period with nothing saved is null, never 0.
import 'formatting.dart';
import 'mentorship_models.dart';

enum ChartPeriod {
  daily('Daily', 'DAY'),
  weekly('Weekly', 'WEEK'),
  monthly('Monthly', 'MONTH'),
  yearly('Yearly', 'YEAR'),
  overall('Overall', 'WEEK');

  const ChartPeriod(this.label, this.peakKind);
  final String label;
  final String peakKind;
}

class PeriodPoint {
  const PeriodPoint(this.label, this.tip, this.revenue, this.orders);
  final String label;
  final String tip;
  final num? revenue;
  final num? orders;
}

/// GET /api/user/mentorship/revenue/history
class RevenueHistory {
  RevenueHistory.fromJson(Json j)
      : currentWeek = asInt(asJson(j['currentWeek'])['weekNumber'], 1),
        currentYear = asInt(asJson(j['currentWeek'])['year'], 1970),
        weeks = asList(j['weeks'])
            .map((w) => (
                  week: asInt(w['weekNumber'], 1),
                  year: asInt(w['year'], 1970),
                  revenue: asNum(w['revenueGenerated']),
                  orders: asNum(w['numberOfOrders']),
                  dailyRevenue: daySeries(w['dailyRevenue']),
                  dailyOrders: daySeries(w['dailyOrders']),
                ))
            .toList();

  final int currentWeek;
  final int currentYear;
  final List<
      ({
        int week,
        int year,
        num? revenue,
        num? orders,
        List<num?> dailyRevenue,
        List<num?> dailyOrders,
      })> weeks;

  /// Everything saved so far, counted the way the chart counts it.
  num? get total {
    final values =
        periodPoints(ChartPeriod.overall, this).map((p) => p.revenue).nonNulls;
    return values.isEmpty ? null : values.fold<num>(0, (a, b) => a + b);
  }
}

const _window = 12;

DateTime isoWeekMonday(int year, int week) {
  final jan4 = DateTime.utc(year, 1, 4);
  return jan4.add(Duration(days: (week - 1) * 7 - (jan4.weekday - 1)));
}

({int week, int year}) isoWeekOf(DateTime d) {
  final thursday =
      DateTime.utc(d.year, d.month, d.day).add(Duration(days: 4 - d.weekday));
  final monday = thursday.subtract(const Duration(days: 3));
  return (
    week: 1 + monday.difference(isoWeekMonday(thursday.year, 1)).inDays ~/ 7,
    year: thursday.year,
  );
}

List<(DateTime, num)> _entries(RevenueHistory h, {required bool revenue}) {
  final out = <(DateTime, num)>[];
  for (final w in h.weeks) {
    final monday = isoWeekMonday(w.year, w.week);
    final daily = revenue ? w.dailyRevenue : w.dailyOrders;
    if (daily.any((v) => v != null)) {
      for (var i = 0; i < 7; i++) {
        if (daily[i] != null) {
          out.add((monday.add(Duration(days: i)), daily[i]!));
        }
      }
    } else {
      final total = revenue ? w.revenue : w.orders;
      if (total != null) out.add((monday.add(const Duration(days: 3)), total));
    }
  }
  return out;
}

Map<K, num> _sums<K>(List<(DateTime, num)> list, K Function(DateTime) keyOf) {
  final m = <K, num>{};
  for (final (date, value) in list) {
    m.update(keyOf(date), (v) => v + value, ifAbsent: () => value);
  }
  return m;
}

/// Mon–Sun of the week the saved report belongs to.
List<PeriodPoint> dailyPoints(MentorshipRevenue? r, DateTime now) {
  final current = isoWeekOf(toIst(now));
  final monday =
      isoWeekMonday(r?.year ?? current.year, r?.weekNumber ?? current.week);
  return List.generate(7, (i) {
    final d = monday.add(Duration(days: i));
    return PeriodPoint(weekdays[i], '${weekdays[i]} ${d.day} ${months[d.month - 1]}',
        r?.dailyRevenue[i], r?.dailyOrders[i]);
  });
}

/// Points for every period except Daily.
List<PeriodPoint> periodPoints(ChartPeriod period, RevenueHistory h) {
  final revenue = _entries(h, revenue: true);
  final orders = _entries(h, revenue: false);
  final thisMonday = isoWeekMonday(h.currentYear, h.currentWeek);
  final anchor = thisMonday.add(const Duration(days: 3));

  switch (period) {
    case ChartPeriod.monthly:
      final rev = _sums(revenue, (d) => (d.year, d.month));
      final ord = _sums(orders, (d) => (d.year, d.month));
      return List.generate(_window, (i) {
        final d = DateTime.utc(anchor.year, anchor.month - (_window - 1 - i), 1);
        final name = months[d.month - 1];
        return PeriodPoint(name, '$name ${d.year}', rev[(d.year, d.month)],
            ord[(d.year, d.month)]);
      });
    case ChartPeriod.yearly:
      final years = [...revenue, ...orders].map((e) => e.$1.year);
      if (years.isEmpty) return const [];
      final rev = _sums(revenue, (d) => d.year);
      final ord = _sums(orders, (d) => d.year);
      final first =
          years.fold(anchor.year, (int a, int b) => a < b ? a : b);
      return [
        for (var y = first; y <= anchor.year; y++)
          PeriodPoint('$y', '$y', rev[y], ord[y])
      ];
    case ChartPeriod.weekly || ChartPeriod.overall || ChartPeriod.daily:
      final rev = _sums(revenue, isoWeekOf);
      final ord = _sums(orders, isoWeekOf);
      var first = thisMonday.subtract(const Duration(days: 7 * (_window - 1)));
      if (period == ChartPeriod.overall) {
        if (h.weeks.isEmpty) return const [];
        first = h.weeks
            .map((w) => isoWeekMonday(w.year, w.week))
            .fold(thisMonday, (a, b) => a.isBefore(b) ? a : b);
      }
      final spansYears = isoWeekOf(first).year != h.currentYear;
      return [
        for (var m = first;
            !m.isAfter(thisMonday);
            m = m.add(const Duration(days: 7)))
          () {
            final k = isoWeekOf(m);
            final sunday = m.add(const Duration(days: 6));
            final label =
                spansYears ? "W${k.week} '${k.year % 100}" : 'W${k.week}';
            return PeriodPoint(
                label,
                '$label (${m.day} ${months[m.month - 1]} – ${sunday.day} ${months[sunday.month - 1]})',
                rev[k],
                ord[k]);
          }()
      ];
  }
}
