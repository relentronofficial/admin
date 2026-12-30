// Weekly Activity Graph data (GET /api/user-batch/weekly-graph) and where its
// line runs. The line uses only progress the backend confirmed (progressLevel);
// pending or planned work never lifts it (web: weeklyGraphProgression.ts).
import 'mentorship_models.dart';

class GraphActivity {
  GraphActivity.fromJson(Json j)
      : title = asText(j['title']) ?? '',
        status = asText(j['status']) ?? 'not_started',
        level = asNum(j['level'])?.toDouble() ?? 0;
  final String title;
  final String status;
  final double level;

  String get statusLabel => switch (status) {
        'completed' => 'Completed',
        'submitted' => 'Awaiting approval',
        'needs_revision' => 'Needs revision',
        'in_progress' => 'In progress',
        'upcoming' => 'Upcoming',
        _ => 'Not started',
      };
}

class GraphWeek {
  GraphWeek.fromJson(Json j)
      : number = asInt(j['weekNumber']),
        label = asText(j['label']) ?? 'W${asInt(j['weekNumber'])}',
        progressLevel = asNum(j['progressLevel'])?.toDouble(),
        total = asInt(j['total']),
        completed = asInt(j['completed']),
        revenue = asNum(j['revenue']),
        cumulativeRevenue = asNum(j['cumulativeRevenue']),
        activities =
            asList(j['activities']).map(GraphActivity.fromJson).toList();
  final int number;
  final String label;

  /// Null for a week that hasn't started.
  final double? progressLevel;
  final int total;
  final int completed;
  final num? revenue;
  final num? cumulativeRevenue;
  final List<GraphActivity> activities;
}

class GraphMilestone {
  GraphMilestone.fromJson(Json j)
      : label = asText(j['label']) ?? '',
        reached = j['reached'] == true,
        reachedBy = asText(j['reachedBy']),
        reachedWeek = asNum(j['reachedWeek'])?.toInt();
  final String label;
  final bool reached;
  final String? reachedBy;
  final int? reachedWeek;
}

enum MarkerKind { achieved, approved, awaiting, planned }

class GraphMarker {
  const GraphMarker(this.weekIndex, this.level, this.kind, this.activities);
  final int weekIndex;
  final double level;
  final MarkerKind kind;
  final List<GraphActivity> activities;
}

class WeeklyGraph {
  WeeklyGraph.fromJson(Json j)
      : weeks = asList(j['weeks']).map(GraphWeek.fromJson).toList(),
        milestones = asList(asJson(j['config'])['milestones'])
            .map(GraphMilestone.fromJson)
            .toList(),
        total = asInt(asJson(j['summary'])['total']),
        completed = asInt(asJson(j['summary'])['completed']),
        revenueToDate = asNum(asJson(j['revenue'])['totalToDate']);

  final List<GraphWeek> weeks;
  final List<GraphMilestone> milestones;
  final int total;
  final int completed;
  final num? revenueToDate;

  /// A point only where confirmed progress reached a new high, so it only rises.
  late final List<GraphMarker> line = () {
    final out = <GraphMarker>[];
    var best = 0.0;
    for (var i = 0; i < weeks.length; i++) {
      final level = weeks[i].progressLevel;
      if (level == null || level <= best + 1e-9) continue;
      best = level;
      out.add(GraphMarker(i, level, MarkerKind.achieved, weeks[i].activities));
    }
    return out;
  }();

  /// One marker per week and milestone row for the admin's activities; a spot
  /// the line already marks is left out.
  late final List<GraphMarker> planned = () {
    final out = <GraphMarker>[];
    for (var i = 0; i < weeks.length; i++) {
      final rows = <double, List<GraphActivity>>{};
      for (final a in weeks[i].activities) {
        final row = a.level >= 1 && a.level <= milestones.length ? a.level : 0.0;
        rows.putIfAbsent(row, () => []).add(a);
      }
      rows.forEach((level, acts) {
        if (line.any((p) => p.weekIndex == i && (p.level - level).abs() < 1e-9)) {
          return;
        }
        final kind = acts.every((a) => a.status == 'completed')
            ? MarkerKind.approved
            : acts.any((a) => a.status == 'submitted' || a.status == 'in_progress')
                ? MarkerKind.awaiting
                : MarkerKind.planned;
        out.add(GraphMarker(i, level, kind, acts));
      });
    }
    return out;
  }();

  /// The row a height has reached; between two rows it is the lower one.
  GraphMilestone? milestoneAt(double level) {
    final row = (level + 1e-9).floor();
    return row >= 1 && row <= milestones.length ? milestones[row - 1] : null;
  }

  String statusOf(GraphMarker m) {
    switch (m.kind) {
      case MarkerKind.achieved:
        final ms = milestoneAt(m.level);
        if (ms != null && ms.reached && ms.reachedWeek == weeks[m.weekIndex].number) {
          if (ms.reachedBy == 'record') return 'Recorded by your mentor';
          if (ms.reachedBy == 'revenue') return 'From your reported revenue';
        }
        return 'Completed — approved';
      case MarkerKind.approved:
        return 'Approved';
      case MarkerKind.awaiting:
        return 'Awaiting approval — not counted yet';
      case MarkerKind.planned:
        return 'Planned — not completed yet';
    }
  }
}
