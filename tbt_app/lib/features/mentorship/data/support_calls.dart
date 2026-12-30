// Expert Support Calls: what the server publishes, and which slots this member
// can still pick (web: supportCallSlots.ts). Nothing here invents availability,
// and the server checks everything again when a booking is confirmed.
import 'formatting.dart';
import 'mentorship_models.dart';

enum CallCategory {
  sales('sales_support', 'salesSupport', '☎', 'Sales Calls'),
  tech('tech_support', 'techSupport', '⚙️', 'Tech Calls'),
  content('content_support', 'contentSupport', '▶️', 'Content Calls'),
  marketing('ad_support', 'adSupport', '📢', 'Marketing Calls'),
  coach('one_to_one', 'callCredits', '🤝', 'Business Coach Calls'),
  group('group_call', 'groupCall', '👥', 'Live Group Q&A');

  const CallCategory(this.api, this.quotaKey, this.emoji, this.label);

  /// Name used by the support-call routes.
  final String api;

  /// Name used by GET /api/user/support-quota.
  final String quotaKey;
  final String emoji;
  final String label;
}

class CallQuota {
  CallQuota.fromJson(Json j)
      : allocated = asInt(j['allocated']),
        used = asInt(j['used']),
        reserved = asInt(j['reserved']),
        remaining = asInt(j['remaining']),
        included = asInt(j['included'], asInt(j['allocated']));
  final int allocated;
  final int used;
  final int reserved;
  final int remaining;

  /// Calls the plan itself includes, without ones unlocked with coins.
  final int included;
}

/// GET /api/user/support-calls/summary, one per category.
class CallCard {
  CallCard.fromJson(Json j)
      : quota = CallQuota.fromJson(asJson(j['quota'])),
        coinCost = asNum(j['coinCost'])?.toInt(),
        action = asText(j['action']) ?? 'locked',
        lockedReason = asText(j['lockedReason']);
  final CallQuota quota;
  final int? coinCost;
  final String action;
  final String? lockedReason;

  bool get notIncluded => action == 'locked' && lockedReason == 'not_included';

  String get hint {
    if (action == 'book') return '${quota.remaining} free · Book Call';
    if (notIncluded) return 'Not in your plan';
    return coinCost != null
        ? '$coinCost coins · Extra Call'
        : 'Limit reached · Tap for options';
  }
}

class CallBooking {
  CallBooking.fromJson(Json j)
      : id = asText(j['id']) ?? '',
        status = asText(j['status']) ?? 'booked',
        coinCost = asNum(j['coinCost'])?.toInt(),
        canCancel = j['canCancel'] == true,
        canJoin = j['canJoin'] == true,
        joinMessage = asText(j['joinMessage']),
        isLink = j['callMode'] == 'link';
  final String id;
  final String status;
  final int? coinCost;
  final bool canCancel;
  final bool canJoin;
  final String? joinMessage;

  /// The host's meeting link; otherwise a voice call inside the app.
  final bool isLink;
}

class CallSession {
  CallSession.fromJson(Json j)
      : id = asText(j['id']) ?? '',
        title = asText(j['title']) ?? '',
        description = asText(j['description']),
        hostId = asText(j['hostAdminId']),
        hostName = asText(j['hostName']),
        hostRole = asText(j['hostRoleLabel']),
        startsAtRaw = asText(j['startsAt']) ?? '',
        startsAt = DateTime.parse(j['startsAt'] as String),
        minutes = asInt(j['durationMinutes']),
        capacity = asInt(j['capacity'], 1),
        seatsLeft = asInt(j['seatsLeft']),
        booking = j['myBooking'] is Json
            ? CallBooking.fromJson(j['myBooking'] as Json)
            : null;
  final String id;
  final String title;
  final String? description;
  final String? hostId;
  final String? hostName;
  final String? hostRole;

  /// Sent back as it came, so the server can tell if the slot has moved.
  final String startsAtRaw;
  final DateTime startsAt;
  final int minutes;
  final int capacity;
  final int seatsLeft;
  final CallBooking? booking;

  String get hostKey => hostId ?? hostName?.toLowerCase() ?? 'team';
  String get day => istDay(startsAt);
  String get range =>
      '${istTime(startsAt)} – ${istTime(startsAt.add(Duration(minutes: minutes)))}';

  /// Open to anyone who still has a call left.
  bool isOpen(DateTime now) =>
      booking == null && startsAt.isAfter(now) && seatsLeft > 0;

  String stateLabel(DateTime now) {
    if (booking != null) return 'Booked by you';
    if (!startsAt.isAfter(now)) return 'Started';
    if (seatsLeft <= 0) return 'Full';
    return capacity > 1 ? '$seatsLeft of $capacity seats left' : 'Available';
  }
}

class CallHistoryItem {
  CallHistoryItem.fromJson(Json j)
      : title = asText(j['title']) ?? '',
        startsAt = DateTime.parse(j['startsAt'] as String),
        status = asText(j['status']) ?? 'booked';
  final String title;
  final DateTime startsAt;
  final String status;

  String get statusLabel => switch (status) {
        'attended' => 'Completed',
        'no_show' => 'Missed',
        'cancelled' => 'Cancelled',
        'session_cancelled' => 'Cancelled by TBT',
        _ => 'Booked',
      };
}

class CallHost {
  CallHost(this.key, this.name, this.role, this.openSlots);
  final String key;
  final String name;
  final String? role;
  final int openSlots;
}

/// GET /api/user/support-calls?category=
class CallsView {
  CallsView.fromJson(Json j)
      : quota = CallQuota.fromJson(asJson(j['quota'])),
        coinCost = asNum(asJson(j['coin'])['cost'])?.toInt(),
        coinBalance = asInt(asJson(j['coin'])['balance']),
        sessions = asList(j['sessions']).map(CallSession.fromJson).toList()
          ..sort((a, b) => a.startsAt.compareTo(b.startsAt)),
        history = asList(j['history']).map(CallHistoryItem.fromJson).toList();
  final CallQuota quota;

  /// Price of one extra call; null when the admin offers none.
  final int? coinCost;
  final int coinBalance;
  final List<CallSession> sessions;
  final List<CallHistoryItem> history;

  bool get notIncluded => quota.included <= 0;
  bool get canBook => !notIncluded && quota.remaining > 0;

  List<CallSession> get mine =>
      sessions.where((s) => s.booking != null).toList();

  /// Who hosts these slots — the ones with free slots first, then by name.
  List<CallHost> hosts(DateTime now) {
    final by = <String, List<CallSession>>{};
    for (final s in sessions) {
      by.putIfAbsent(s.hostKey, () => []).add(s);
    }
    return by.entries
        .map((e) => CallHost(e.key, e.value.first.hostName ?? 'TBT Team',
            e.value.first.hostRole, e.value.where((s) => s.isOpen(now)).length))
        .toList()
      ..sort((a, b) {
        final free = (b.openSlots > 0 ? 1 : 0) - (a.openSlots > 0 ? 1 : 0);
        return free != 0 ? free : a.name.compareTo(b.name);
      });
  }

  /// Days with at least one free slot of [hostKey], in order.
  List<String> openDays(String hostKey, DateTime now) => sessions
      .where((s) => s.hostKey == hostKey && s.isOpen(now))
      .map((s) => s.day)
      .toSet()
      .toList();
}

/// GET .../bookings/:id/join — a meeting link, or a voice call in the app.
class CallJoin {
  CallJoin.fromJson(Json j)
      : meetingUrl = j['mode'] == 'link' ? asText(j['meetingUrl']) : null,
        token = asText(j['token']),
        wsUrl = asText(j['wsUrl']),
        title = asText(j['title']) ?? 'Support call',
        hostName = asText(j['hostName']),
        endsAt = DateTime.tryParse(asText(j['endsAt']) ?? ''),
        legId = asText(j['legId']);
  final String? meetingUrl;
  final String? token;
  final String? wsUrl;
  final String title;
  final String? hostName;
  final DateTime? endsAt;
  final String? legId;
}
