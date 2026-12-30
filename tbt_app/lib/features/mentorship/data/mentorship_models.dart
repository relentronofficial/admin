// What the Mentorship dashboard reads from the server. Every number here is the
// server's; blank stays null (shown as "—"), never turned into 0.

typedef Json = Map<String, dynamic>;

/// Postgres numerics arrive as numbers or strings; blank or bad → null.
num? asNum(Object? v) {
  if (v == null || v == '') return null;
  if (v is num) return v.isFinite ? v : null;
  return num.tryParse(v.toString());
}

int asInt(Object? v, [int fallback = 0]) => asNum(v)?.toInt() ?? fallback;

String? asText(Object? v) {
  final s = v?.toString().trim() ?? '';
  return s.isEmpty ? null : s;
}

List<Json> asList(Object? v) =>
    v is List ? v.whereType<Json>().toList() : const [];

Json asJson(Object? v) => v is Json ? v : const {};

/// GET /api/user/mentorship/stats
class MentorshipStats {
  MentorshipStats.fromJson(Json j)
      : dailyHours = asNum(j['dailyTimeSpentHrs'])?.toDouble() ?? 0,
        dailyGoalHours = asNum(j['dailyTimeGoalHrs'])?.toDouble(),
        weeklyReportSubmitted = j['weeklyReportSubmitted'] == true,
        totalEpisodes = asInt(j['totalEpisodes']),
        completedEpisodes = asInt(j['completedEpisodes']),
        tasksCompleted = asInt(j['tasksCompleted']),
        tasksTotal = asInt(j['tasksTotal']),
        leaderboardRank = asNum(j['leaderboardRank'])?.toInt(),
        daysElapsed = asInt(j['daysElapsed']),
        activeDays = asInt(j['activeDays']),
        totalDays = asInt(j['totalDays']),
        programName = asText(j['programName']);

  final double dailyHours;
  final double? dailyGoalHours;
  final bool weeklyReportSubmitted;
  final int totalEpisodes;
  final int completedEpisodes;
  final int tasksCompleted;
  final int tasksTotal;
  final int? leaderboardRank;
  final int daysElapsed;

  /// Days the member was active in the program (Tier Access); not calendar days.
  final int activeDays;
  final int totalDays;
  final String? programName;

  int get daysLeft => (totalDays - daysElapsed).clamp(0, totalDays < 0 ? 0 : totalDays);
}

/// GET /api/user/mentorship/revenue — this week's saved numbers.
class MentorshipRevenue {
  MentorshipRevenue.fromJson(Json j)
      : weekNumber = asNum(j['weekNumber'])?.toInt(),
        year = asNum(j['year'])?.toInt(),
        totalAllTime = asNum(j['totalAllTime']),
        revenue = asNum(j['revenueGenerated']),
        revenuePrev = asNum(j['revenuePrev']),
        orders = asNum(j['numberOfOrders']),
        ordersPrev = asNum(j['ordersPrev']),
        adSpend = asNum(j['adBudgetSpent']),
        roas = asNum(j['roas']),
        cac = asNum(j['customerAcqCost']),
        leads = asNum(j['organicLeads']),
        leadsPrev = asNum(j['leadsPrev']),
        aov = asNum(j['avgOrderValue']),
        rto = asNum(j['rtoReturnsPercent']),
        conversionRate = asNum(j['conversionRate']),
        platform = asText(j['platformBadge']),
        dailyRevenue = daySeries(j['dailyRevenue']),
        dailyOrders = daySeries(j['dailyOrders']);

  final int? weekNumber;
  final int? year;
  final num? totalAllTime;
  final num? revenue;
  final num? revenuePrev;
  final num? orders;
  final num? ordersPrev;
  final num? adSpend;
  final num? roas;
  final num? cac;
  final num? leads;
  final num? leadsPrev;
  final num? aov;
  final num? rto;
  final num? conversionRate;
  final String? platform;
  final List<num?> dailyRevenue;
  final List<num?> dailyOrders;

  /// A saved row can still be empty (only older weeks were reported).
  bool get hasWeekNumbers =>
      revenue != null || orders != null || adSpend != null || leads != null;

  num? get effectiveAov {
    if (aov != null) return aov;
    final r = revenue, o = orders;
    return r != null && o != null && o > 0 ? (r / o).round() : null;
  }
}

/// Exactly 7 values, Mon–Sun; a day with nothing saved is null.
List<num?> daySeries(Object? v) => List.generate(
    7, (i) => v is List && i < v.length ? asNum(v[i]) : null);

/// GET /api/user/mentorship/social — may have nothing saved yet.
class MentorshipSocial {
  MentorshipSocial.fromJson(Json j)
      : followers = asNum(j['totalFollowers']),
        followersPrev = asNum(j['followersPrev']),
        videoViews = asNum(j['videoViews']),
        videoViewsPrev = asNum(j['videoViewsPrev']),
        uploads = asNum(j['contentUploads']),
        uploadTarget = asInt(j['contentUploadTarget'], 7),
        interactions = asNum(j['interactions']),
        interactionsPrev = asNum(j['interactionsPrev']),
        dmLeads = asNum(j['dmLeads']),
        bioClicks = asNum(j['bioLinkClicks']),
        bioClicksPrev = asNum(j['bioLinkClicksPrev']);

  final num? followers;
  final num? followersPrev;
  final num? videoViews;
  final num? videoViewsPrev;
  final num? uploads;
  final int uploadTarget;
  final num? interactions;
  final num? interactionsPrev;
  final num? dmLeads;
  final num? bioClicks;
  final num? bioClicksPrev;

  int get targetPace => uploads != null && uploadTarget > 0
      ? (uploads! / uploadTarget * 100).round()
      : 0;
}

/// GET /api/user/mentorship/instagram/status
class InstagramStatus {
  InstagramStatus.fromJson(Json j)
      : connected = j['connected'] == true,
        enabled = j['enabled'] != false,
        username = asText(j['username']),
        syncedAt = DateTime.tryParse(asText(j['syncedAt']) ?? '');

  final bool connected;

  /// False when the server has no Instagram app set up: nothing to connect to.
  final bool enabled;
  final String? username;
  final DateTime? syncedAt;
}

/// GET /api/user/courses/:id/lifelines — the pool the video player spends.
class CourseLifelines {
  CourseLifelines.fromJson(Json j) : remaining = asInt(j['remaining']);

  /// A member never holds more than this many (backend lib/lifelineCap.ts).
  static const maxHeld = 5;

  final int remaining;
  int get held => remaining.clamp(0, maxHeld);
}

/// GET /api/user/activity/history — minutes per day, dates already in IST.
class ActivityHistory {
  ActivityHistory.fromJson(Json j)
      : today = asText(j['today']) ?? '',
        trackedFrom = asText(j['trackedFrom']),
        rangeStart = asText(j['rangeStart']),
        totalMinutes = asNum(j['totalMinutes']) ?? 0,
        averageDailyMinutes = asNum(j['averageDailyMinutes']) ?? 0,
        activeDays = asInt(j['activeDays']),
        trackedDays = asInt(j['trackedDays']),
        days = asList(j['days'])
            .map((d) => (
                  date: asText(d['date']) ?? '',
                  minutes: asNum(d['activeMinutes']) ?? 0,
                ))
            .toList();

  final String today;
  final String? trackedFrom;
  final String? rangeStart;
  final num totalMinutes;
  final num averageDailyMinutes;
  final int activeDays;
  final int trackedDays;
  final List<({String date, num minutes})> days;
}

/// The course the lesson being learned belongs to, and the lesson to open.
class NowLearning {
  NowLearning.fromJson(Json j)
      : isCourse = j['type'] == 'course',
        id = asText(j['id']) ?? '',
        lessonId = asText(j['lessonId']),
        title = asText(j['title']) ?? '',
        lessonTitle = asText(j['lastLessonTitle']),
        thumbnailUrl = asText(j['thumbnailUrl']),
        lessonNumber = asInt(j['episodeOrder']),
        lessonCount = asInt(j['episodeCount']),
        progressPercent = asInt(j['progressPercent']).clamp(0, 100),
        isCompleted = j['isCompleted'] == true,
        duration = asText(j['durationDisplay']),
        taskDuration = asText(j['taskDurationDisplay']);

  final bool isCourse;
  final String id;
  final String? lessonId;
  final String title;
  final String? lessonTitle;
  final String? thumbnailUrl;
  final int lessonNumber;
  final int lessonCount;
  final int progressPercent;
  final bool isCompleted;
  final String? duration;
  final String? taskDuration;
}

/// A multi-stage batch process, as shown in the row above Now Learning.
class ProcessCard {
  const ProcessCard(this.title, this.state);
  final String title;

  /// `completed` | `active` | `locked`
  final String state;

  /// From GET /api/user-batch, by the same rule as the web page.
  static List<ProcessCard> fromBatch(Json batch) {
    final tasks = asList(batch['programTasks']);
    final approved = asList(batch['mySubmissions'])
        .where((s) => s['status'] == 'approved')
        .map((s) => s['taskId'])
        .toSet();
    return asList(batch['processes']).map((p) {
      final mine = tasks.where((t) => t['processId'] == p['id']).toList()
        ..sort((a, b) =>
            asInt(a['stagePosition']).compareTo(asInt(b['stagePosition'])));
      final state = mine.isEmpty || mine.first['stageLocked'] == true
          ? 'locked'
          : mine.every((t) => approved.contains(t['id']))
              ? 'completed'
              : 'active';
      return ProcessCard(asText(p['title']) ?? '', state);
    }).toList();
  }
}

/// One chapter on the learning roadmap.
class RoadmapLevel {
  const RoadmapLevel({
    required this.number,
    required this.title,
    required this.completed,
    required this.total,
    required this.state,
    this.lessonId,
  });

  final int number;
  final String title;
  final int completed;
  final int total;

  /// `completed` | `current` | `available` | `locked`
  final String state;

  /// First unfinished lesson; null while locked.
  final String? lessonId;

  /// One level per course section in order, then "General" for lessons without
  /// one. A level opens only when every earlier level is finished (web:
  /// lib/utils/roadmapLevels.ts).
  static List<RoadmapLevel> build(Json course, Set<String> completedIds) {
    final lessons = asList(course['lessons']);
    final sections = asList(course['sections']);
    final order = {
      for (var i = 0; i < sections.length; i++)
        sections[i]: asNum(sections[i]['sortOrder']) ?? i
    };
    final sorted = [...sections]
      ..sort((a, b) => order[a]!.compareTo(order[b]!));
    final known = sorted.map((s) => s['id']).toSet();
    final groups = <({String title, List<Json> lessons})>[
      for (final s in sorted)
        (
          title: asText(s['title']) ?? '',
          lessons: lessons.where((l) => l['sectionId'] == s['id']).toList(),
        ),
    ];
    final general =
        lessons.where((l) => !known.contains(l['sectionId'])).toList();
    if (general.isNotEmpty) groups.add((title: 'General', lessons: general));

    var earlierDone = true;
    var hasCurrent = false;
    final out = <RoadmapLevel>[];
    for (final g in groups) {
      final total = g.lessons.length;
      final done =
          g.lessons.where((l) => completedIds.contains(l['id'])).length;
      final complete = total > 0 && done >= total;
      final serverLocked = total > 0 && g.lessons.first['locked'] == true;
      final open = earlierDone && total > 0 && (!serverLocked || complete);
      final String state;
      if (!open) {
        state = 'locked';
      } else if (complete) {
        state = 'completed';
      } else if (!hasCurrent) {
        state = 'current';
        hasCurrent = true;
      } else {
        state = 'available';
      }
      earlierDone = earlierDone && complete;
      final n = out.length + 1;
      final target =
          g.lessons.where((l) => !completedIds.contains(l['id'])).firstOrNull ??
              g.lessons.firstOrNull;
      out.add(RoadmapLevel(
        number: n,
        title: g.title.isEmpty ? 'Level $n' : g.title,
        completed: done,
        total: total,
        state: state,
        lessonId: state == 'locked' ? null : asText(target?['id']),
      ));
    }
    return out;
  }
}

/// The course the page is about, chosen like the web page does.
class MentorshipFocus {
  const MentorshipFocus({this.title, this.courseId, this.roadmapCourseId});

  /// The member's program course; null → use the program's own name.
  final String? title;

  /// Whose lifelines the hearts show.
  final String? courseId;
  final String? roadmapCourseId;

  static MentorshipFocus pick({
    required List<Json> courses,
    required Json meta,
    required List<NowLearning> learning,
    required List<Json> enrollments,
  }) {
    final allowed = meta['allowedModules'] is List
        ? (meta['allowedModules'] as List).map((m) => m.toString()).toList()
        : const <String>[];
    final inModule = allowed.isEmpty
        ? courses
        : courses
            .where((c) =>
                c['module'] == allowed.first ||
                (allowed.length == 1 && asText(c['module']) == null))
            .toList();
    final enrolled = enrollments.map((e) => e['courseId']).toSet();

    Json? primary;
    if (meta['personalizationState'] == 'program' && inModule.isNotEmpty) {
      primary = inModule
              .where((c) => c['hasAccess'] == true || enrolled.contains(c['id']))
              .firstOrNull ??
          inModule.first;
    }

    final pool =
        (inModule.isEmpty ? courses : inModule).map((c) => c['id']).toSet();
    // The server lists the most recently watched first.
    String? roadmap = learning
        .where((l) => l.isCourse && !l.isCompleted && pool.contains(l.id))
        .map((l) => l.id)
        .firstOrNull;
    if (roadmap == null) {
      final open = enrollments
          .where((e) => e['completedAt'] == null && pool.contains(e['courseId']))
          .toList()
        ..sort((a, b) => (asText(b['enrolledAt']) ?? '')
            .compareTo(asText(a['enrolledAt']) ?? ''));
      roadmap = asText(open.firstOrNull?['courseId']);
    }
    final watching = learning
        .where((l) => l.isCourse && !l.isCompleted)
        .map((l) => l.id)
        .firstOrNull;
    return MentorshipFocus(
      title: asText(primary?['title']),
      courseId: roadmap ?? asText(primary?['id']) ?? watching,
      roadmapCourseId: roadmap,
    );
  }
}
