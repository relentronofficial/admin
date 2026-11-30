// Location messages: accuracy rules, the share sheet, the card, and live
// sharing from this phone.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:tbt_app/core/exceptions/app_exception.dart';
import 'package:tbt_app/features/chat_groups/domain/chat_group_models.dart';
import 'package:tbt_app/features/chat_location/chat_location.dart';
import 'package:tbt_app/features/chat_location/chat_location_service.dart';
import 'package:tbt_app/features/chat_location/chat_location_views.dart';
import 'package:tbt_app/features/chat_location/live_location_sharer.dart';
import 'package:tbt_app/shared/models/chat_message.dart';

final _t0 = DateTime(2026, 11, 30, 10);

GeoFix fix(double accuracy, {int s = 0, double lat = 13.0827}) => GeoFix(
    latitude: lat,
    longitude: 80.2707,
    accuracy: accuracy,
    at: _t0.add(Duration(seconds: s)));

Map<String, dynamic> liveJson({bool live = true}) => {
      'kind': 'live',
      'live': live,
      'latitude': live ? 13.0827 : null,
      'longitude': live ? 80.2707 : null,
      'accuracy': live ? 4.2 : null,
      'updatedAt': DateTime.now().toUtc().toIso8601String(),
      'expiresAt': DateTime.now()
          .toUtc()
          .add(const Duration(minutes: 15))
          .toIso8601String(),
      'endedAt': null,
    };

class FakeSource extends GeoSource {
  FakeSource([this.problem]);
  final String? problem;
  final opened = <bool>[];
  var ctl = StreamController<GeoFix>.broadcast();

  @override
  Future<String?> prepare() async => problem;

  @override
  Stream<GeoFix> positions({bool background = false}) {
    opened.add(background);
    return ctl.stream;
  }
}

class FakeService implements ChatLocationService {
  final sent = <(String, GeoFix, int?, String?)>[];
  final updated = <(String, GeoFix)>[];
  final stopped = <String>[];
  Object? fail;

  @override
  Future<String> send(String path, GeoFix fix,
      {int? liveSeconds, String? replyToId}) async {
    sent.add((path, fix, liveSeconds, replyToId));
    return 'm1';
  }

  @override
  Future<void> update(String path, GeoFix fix) async {
    updated.add((path, fix));
    if (fail != null) throw fail!;
  }

  @override
  Future<ChatLocation?> stop(String path) async {
    stopped.add(path);
    return ChatLocation.maybe(liveJson(live: false));
  }
}

void main() {
  late FakeSource source;
  late FakeService service;
  late LiveLocationSharer sharer;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    source = FakeSource();
    service = FakeService();
    sharer = LiveLocationSharer(source, service.update);
  });

  Widget host(Widget child) => ProviderScope(
        overrides: [
          geoSourceProvider.overrideWithValue(source),
          chatLocationServiceProvider.overrideWithValue(service),
          liveLocationSharerProvider.overrideWithValue(sharer),
        ],
        child: MaterialApp(
          theme: ThemeData.dark(),
          home: Scaffold(body: SingleChildScrollView(child: child)),
        ),
      );

  group('accuracy rules', () {
    test('keeps the most precise recent position', () {
      expect(pickFix(null, fix(40)).accuracy, 40);
      expect(pickFix(fix(10), fix(40, s: 5)).accuracy, 10);
      expect(pickFix(fix(10), fix(40, s: 16)).accuracy, 40);
      expect(pickFix(fix(3), fix(4.9)).accuracy, 4.9);
    });
    test('ready only within 5 m; gives up after 30 s', () {
      expect(fixPhase(null, Duration.zero), FixPhase.searching);
      expect(fixPhase(fix(5), Duration.zero), FixPhase.ready);
      expect(fixPhase(fix(5.1), const Duration(seconds: 29)), FixPhase.refining);
      expect(fixPhase(fix(5.1), const Duration(seconds: 30)), FixPhase.vague);
    });
    test('never claims more than the phone reported', () {
      expect(accuracyText(5.1), '6 m');
      expect(accuracyText(1201), '1.3 km');
    });
    test('sends precise moves, vague ones only as a last resort', () {
      expect(shouldSendFix(null, fix(50)), isTrue);
      expect(shouldSendFix(fix(3), fix(3, s: 3, lat: 13.1)), isFalse);
      expect(shouldSendFix(fix(3), fix(3, s: 5)), isFalse);
      expect(shouldSendFix(fix(3), fix(3, s: 5, lat: 13.0828)), isTrue);
      expect(shouldSendFix(fix(3), fix(3, s: 30)), isTrue);
      expect(shouldSendFix(fix(3), fix(50, s: 10, lat: 13.2)), isFalse);
      expect(shouldSendFix(fix(3), fix(50, s: 20)), isTrue);
    });
    test('map tiles cover the preview', () {
      final v = mapView(fix(5), 240, 150);
      expect(v.tiles.first.url,
          matches(r'^https://tile\.openstreetmap\.org/17/\d+/\d+\.png$'));
      expect(v.tiles.map((t) => t.left).reduce((a, b) => a < b ? a : b),
          lessThanOrEqualTo(0));
      expect(mapView(fix(3000), 240, 150).radius, lessThanOrEqualTo(60));
    });
  });

  test('both kinds of message carry it', () {
    final group = ChatGroupMessage.fromJson({
      'id': 'm',
      'groupId': 'g',
      'createdAt': '2026-11-30T10:00:00.000Z',
      'location': liveJson(),
    });
    expect(group.location!.isLiveAt(DateTime.now()), isTrue);
    expect(group.copyWith(readByCount: 1).location, same(group.location));
    final dm = ChatMessage.fromJson({'id': 'm', 'location': liveJson(live: false)});
    expect(dm.location!.pointAt(DateTime.now()), isNull);
    expect(ChatMessage.fromJson({'id': 'm'}).location, isNull);
  });

  group('share sheet', () {
    String? sentId;
    ChatLocation? sentLocation;
    Future<void> open(WidgetTester t) async {
      tester(t);
      await t.pumpWidget(host(ShareLocationSheet(
        basePath: '/b',
        replyToId: 'r1',
        onSent: (id, loc) {
          sentId = id;
          sentLocation = loc;
        },
      )));
      await t.pump();
    }

    bool enabled(WidgetTester t, String label) => t
        .widget<ButtonStyleButton>(find.ancestor(
            of: find.text(label),
            matching: find.byWidgetPredicate((w) => w is ButtonStyleButton)))
        .enabled;

    testWidgets('sends once within 5 m', (t) async {
      await open(t);
      expect(enabled(t, 'Send current location'), isFalse);
      source.ctl.add(fix(12));
      await t.pump();
      await t.pump();
      expect(find.textContaining('now within 12 m'), findsOneWidget);
      expect(enabled(t, 'Send current location'), isFalse);
      source.ctl.add(fix(4.2));
      await t.pump();
      await t.pump();
      expect(find.text('Accurate to 5 m'), findsOneWidget);
      await t.tap(find.text('Send current location'));
      await t.pump();
      expect(service.sent.single.$1, '/b');
      expect(service.sent.single.$3, isNull);
      expect(service.sent.single.$4, 'r1');
      expect((sentId, sentLocation!.isLiveKind), ('m1', false));
      expect(sharer.isSharing('m1'), isFalse);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('warns after 30 s and allows sharing anyway', (t) async {
      await open(t);
      source.ctl.add(fix(48));
      await t.pump();
      for (var i = 0; i < 61; i++) {
        await t.pump(const Duration(milliseconds: 500));
      }
      expect(find.textContaining('within 48 m, not 5 m'), findsOneWidget);
      expect(enabled(t, 'Share current location anyway'), isTrue);
      expect(find.text('Try again'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('live sharing reopens positions in the background', (t) async {
      await open(t);
      source.ctl.add(fix(4));
      await t.pump();
      await t.pump();
      await t.tap(find.text('15 minutes'));
      await t.pump();
      // Closing the first stream finishes outside the fake clock.
      await t.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 20)));
      await t.pump();
      expect(service.sent.single.$3, 900);
      expect(source.opened, [false, true]);
      expect(sharer.isSharing('m1'), isTrue);
      await sharer.stopAll();
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('says what to do when location is off', (t) async {
      source = FakeSource('Turn it on.');
      await open(t);
      await t.pump();
      expect(find.text('Turn it on.'), findsOneWidget);
      expect(enabled(t, 'Send current location'), isFalse);
    });
  });

  group('card', () {
    Widget card(Map<String, dynamic> json,
            {bool mine = false, void Function(ChatLocation)? onChange}) =>
        host(ChatLocationCard(
          location: ChatLocation.maybe(json)!,
          messageId: 'm1',
          path: '/b/m1',
          mine: mine,
          onChange: onChange ?? (_) {},
        ));

    testWidgets('shows accuracy; only the sender can stop', (t) async {
      await t.pumpWidget(card(liveJson()));
      expect(find.text('Live location'), findsOneWidget);
      expect(find.text('Accurate to 5 m'), findsOneWidget);
      expect(find.text('Stop sharing'), findsNothing);
      await t.pumpWidget(const SizedBox());

      ChatLocation? ended;
      await t.pumpWidget(
          card(liveJson(), mine: true, onChange: (l) => ended = l));
      await t.tap(find.text('Stop sharing'));
      await t.pump();
      await t.pump();
      expect(service.stopped, ['/b/m1']);
      expect(ended!.live, isFalse);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('an ended one has no place', (t) async {
      await t.pumpWidget(card(liveJson(live: false)));
      expect(find.text('Live location ended'), findsOneWidget);
    });
  });

  group('live sharing', () {
    final end = DateTime.now().add(const Duration(minutes: 15));
    Future<void> settle() => Future<void>.delayed(Duration.zero);

    test('one position stream for every share', () async {
      await sharer.start('m1', '/p1', end);
      await sharer.start('m2', '/p2', end);
      expect(source.opened, [true]);
      source.ctl.add(fix(3));
      await settle();
      expect(service.updated.map((u) => u.$1), ['/p1', '/p2']);
      await sharer.stop('m1');
      expect(source.ctl.hasListener, isTrue);
      await sharer.stop('m2');
      expect(source.ctl.hasListener, isFalse);
    });

    test('retries after a network error, stops when the share is over',
        () async {
      await sharer.start('m1', '/p1', end);
      service.fail = const NetworkException();
      source.ctl.add(fix(3));
      await settle();
      expect(sharer.isSharing('m1'), isTrue);
      service.fail = const ServerException('This live location has ended.');
      source.ctl.add(fix(3));
      await settle();
      expect(service.updated, hasLength(2));
      expect(sharer.isSharing('m1'), isFalse);
    });

    test('resumes after a restart only what this phone started', () async {
      await sharer.resume('m1');
      expect(source.opened, isEmpty);
      await sharer.start('m1', '/p1', end);
      final restarted = LiveLocationSharer(FakeSource(), service.update);
      await restarted.resume('m1');
      expect(restarted.isSharing('m1'), isTrue);
      await restarted.stopAll();
      final again = LiveLocationSharer(FakeSource(), service.update);
      await again.resume('m1');
      expect(again.isSharing('m1'), isFalse);
      await sharer.stopAll();
    });
  });
}

/// Tall enough for the whole sheet.
void tester(WidgetTester t) {
  t.view.physicalSize = const Size(1080, 2400);
  t.view.devicePixelRatio = 2;
  addTearDown(t.view.reset);
}
