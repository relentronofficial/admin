import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/constants/api.dart';
import '../../../core/exceptions/app_exception.dart';
import '../../../shared/api/dio_client.dart';
import '../../../shared/api/dio_provider.dart';

// Member calendar (header calendar icon → /calendar). Same API as the web
// calendar: GET /api/planner (backend modules/planner, lib/plannerLogic.ts).

/// Web app origin: paid add-ons and the check-in QR open here (store-fee-free
/// checkout, same as course payments).
const String kPlannerWebBase = 'https://app.tamilbusinesstribe.com';

class PlannerEvent {
  const PlannerEvent({
    required this.id,
    required this.title,
    this.description,
    this.audienceNote,
    this.tagLabel,
    this.city,
    this.coverImageUrl,
    required this.startDate,
    required this.endDate,
    this.startTime,
    required this.status,
    required this.canRequest,
    required this.canPay,
    required this.canWithdraw,
    required this.requestsClosed,
    this.requestDeadline,
    required this.full,
    this.seatsLeft,
    this.priceInr,
    required this.points,
    this.venueAddress,
    this.mapUrl,
    this.recordingUrl,
    required this.photoUrls,
    required this.attended,
    this.holdUntil,
    required this.daysUntil,
    required this.ongoing,
    required this.forYouCount,
    this.adminNote,
    required this.children,
  });

  final String id;
  final String title;
  final String? description;
  final String? audienceNote;
  final String? tagLabel;
  final String? city;
  final String? coverImageUrl;
  final String startDate; // YYYY-MM-DD
  final String endDate;
  final String? startTime; // HH:MM IST

  /// included | confirmed | pending | declined | addon | waitlisted | awaiting_payment | offered
  final String status;
  final bool canRequest;
  final bool canPay;
  final bool canWithdraw;
  final bool requestsClosed;
  final String? requestDeadline;
  final bool full;
  final int? seatsLeft;
  final double? priceInr;
  final int points;
  final String? venueAddress;
  final String? mapUrl;
  final String? recordingUrl;
  final List<String> photoUrls;
  final bool attended;
  final DateTime? holdUntil;
  final int daysUntil;
  final bool ongoing;
  final int forYouCount;
  final String? adminNote;
  final List<PlannerEvent> children;

  bool get inPlan => status == 'included' || status == 'confirmed';
  bool get waiting => status == 'pending' || status == 'waitlisted' || status == 'awaiting_payment' || status == 'offered';
  bool get isPaid => (priceInr ?? 0) > 0;
  DateTime get start => DateTime.parse(startDate);
  DateTime get end => DateTime.parse(endDate);

  factory PlannerEvent.fromJson(Map<String, dynamic> j) => PlannerEvent(
        id: j['id'] as String,
        title: j['title'] as String? ?? '',
        description: j['description'] as String?,
        audienceNote: j['audienceNote'] as String?,
        tagLabel: j['tagLabel'] as String?,
        city: j['city'] as String?,
        coverImageUrl: j['coverImageUrl'] as String?,
        startDate: j['startDate'] as String,
        endDate: j['endDate'] as String? ?? j['startDate'] as String,
        startTime: j['startTime'] as String?,
        status: j['status'] as String? ?? 'addon',
        canRequest: j['canRequest'] as bool? ?? false,
        canPay: j['canPay'] as bool? ?? false,
        canWithdraw: j['canWithdraw'] as bool? ?? false,
        requestsClosed: j['requestsClosed'] as bool? ?? false,
        requestDeadline: j['requestDeadline'] as String?,
        full: j['full'] as bool? ?? false,
        seatsLeft: (j['seatsLeft'] as num?)?.toInt(),
        priceInr: (j['priceInr'] as num?)?.toDouble(),
        points: (j['points'] as num?)?.toInt() ?? 0,
        venueAddress: j['venueAddress'] as String?,
        mapUrl: j['mapUrl'] as String?,
        recordingUrl: j['recordingUrl'] as String?,
        photoUrls: (j['photoUrls'] as List<dynamic>? ?? const []).whereType<String>().toList(),
        attended: j['attended'] as bool? ?? false,
        holdUntil: j['holdUntil'] == null ? null : DateTime.tryParse(j['holdUntil'] as String)?.toLocal(),
        daysUntil: (j['daysUntil'] as num?)?.toInt() ?? 0,
        ongoing: j['ongoing'] as bool? ?? false,
        forYouCount: (j['forYouCount'] as num?)?.toInt() ?? 0,
        adminNote: j['adminNote'] as String?,
        children: (j['children'] as List<dynamic>? ?? const [])
            .map((c) => PlannerEvent.fromJson(c as Map<String, dynamic>))
            .toList(),
      );
}

class MemberPlanner {
  const MemberPlanner({required this.today, required this.events, required this.lineup, required this.past});
  final String today;
  final List<PlannerEvent> events;
  final List<PlannerEvent> lineup;
  final List<PlannerEvent> past;

  factory MemberPlanner.fromJson(Map<String, dynamic> j) {
    List<PlannerEvent> list(String k) =>
        (j[k] as List<dynamic>? ?? const []).map((e) => PlannerEvent.fromJson(e as Map<String, dynamic>)).toList();
    return MemberPlanner(today: j['today'] as String, events: list('events'), lineup: list('lineup'), past: list('past'));
  }
}

class PlannerService {
  const PlannerService(this._dio);
  final Dio _dio;

  Future<MemberPlanner> get() async {
    try {
      final res = await _dio.get<Map<String, dynamic>>(kPlanner);
      final data = res.data?['data'] as Map<String, dynamic>?;
      if (data == null) throw const ServerException('Could not load your calendar');
      return MemberPlanner.fromJson(data);
    } on DioException catch (e) {
      throw mapDioError(e);
    }
  }

  /// Returns the new status. Paid add-ons come back `awaiting_payment` — finish on the web.
  Future<String> request(String eventId, {String? note}) async {
    try {
      final res = await _dio.post<Map<String, dynamic>>('$kPlanner/events/$eventId/request', data: {'note': note});
      return (res.data?['data'] as Map<String, dynamic>?)?['status'] as String? ?? 'pending';
    } on DioException catch (e) {
      throw mapDioError(e);
    }
  }

  Future<void> cancel(String eventId) async {
    try {
      await _dio.delete<dynamic>('$kPlanner/events/$eventId/request');
    } on DioException catch (e) {
      throw mapDioError(e);
    }
  }

  /// Calendar file contents for the event: `(filename, content)`.
  Future<(String, String)> ics(String eventId) async {
    try {
      final res = await _dio.get<Map<String, dynamic>>('$kPlanner/events/$eventId/ics');
      final d = res.data?['data'] as Map<String, dynamic>? ?? const {};
      return (d['filename'] as String? ?? 'event.ics', d['content'] as String? ?? '');
    } on DioException catch (e) {
      throw mapDioError(e);
    }
  }
}

final plannerServiceProvider = Provider<PlannerService>((ref) => PlannerService(ref.watch(dioProvider)));

final plannerProvider = FutureProvider.autoDispose<MemberPlanner>((ref) => ref.watch(plannerServiceProvider).get());
