import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/features/voice_calls/data/voice_call_controller.dart';
import 'package:tbt_app/features/voice_calls/data/voice_call_service.dart';
import 'package:tbt_app/features/voice_calls/presentation/voice_call_host.dart';
import 'package:tbt_app/shared/media/interruptible_media.dart';
import 'package:tbt_app/shared/media/media_interruption_coordinator.dart';

class FakeApi implements VoiceCallApi {
  VoiceCallCheck reply = (call: null, checkInSeconds: 240);
  bool answerOk = true;
  final log = <String>[];

  @override
  Future<VoiceCallCheck> incoming() async {
    log.add('incoming');
    return reply;
  }

  @override
  Future<void> ringing(String id) async => log.add('ringing $id');
  @override
  Future<bool> answer(String id) async {
    log.add('answer $id');
    return answerOk;
  }

  @override
  Future<void> decline(String id) async => log.add('decline $id');
  @override
  Future<void> end(String id, int seconds) async => log.add('end $id $seconds');
}

class FakeAudio implements VoiceCallAudio {
  bool ringing = false;
  Completer<void>? recording;
  @override
  int heardSeconds = 0;

  @override
  Future<void> startRingtone() async => ringing = true;
  @override
  Future<void> stopRingtone() async => ringing = false;
  @override
  Future<void> playRecording(String url) => (recording = Completer()).future;
  @override
  Future<void> stopRecording() async => recording = null;
  @override
  Future<void> dispose() async {}
}

const call = IncomingVoiceCall(
  id: 'c1',
  title: 'Week 3 kick-off',
  audioUrl: 'https://cdn/x.mp3',
  audioSeconds: 40,
  secondsLeft: 60,
);

void main() {
  late FakeApi api;
  late FakeAudio audio;
  late VoiceCallController calls;

  setUp(() {
    MediaInterruptionCoordinator.instance.resetForTest();
    api = FakeApi();
    audio = FakeAudio();
    calls = VoiceCallController(api, audio);
  });

  testWidgets('asks again when told to, then rings', (t) async {
    api.reply = (call: null, checkInSeconds: 90);
    calls.setActive(true);
    await t.pump();
    api.reply = (call: call, checkInSeconds: 240);
    await t.pump(const Duration(seconds: 89));
    expect(calls.call, isNull);
    await t.pump(const Duration(seconds: 1));
    expect(calls.call?.id, 'c1');
    expect(audio.ringing, isTrue);
    expect(api.log, contains('ringing c1'));
    calls.dispose();
  });

  testWidgets('answer plays the recording and the call ends with it',
      (t) async {
    var podcast = true;
    MediaInterruptionCoordinator.instance.register(CallbackInterruptibleMedia(
      id: 'podcast',
      kind: InterruptibleMediaKind.audio,
      isPlayingFn: () => podcast,
      getPositionFn: () => 0,
      pauseFn: () => podcast = false,
      resumeFn: () => podcast = true,
    ));
    api.reply = (call: call, checkInSeconds: 240);
    calls.setActive(true);
    await t.pump();
    expect(podcast, isFalse);
    unawaited(calls.answer());
    await t.pump();
    expect(calls.answered, isTrue);
    expect(audio.ringing, isFalse);
    audio.heardSeconds = 40;
    audio.recording!.complete();
    await t.pump();
    await t.pump();
    expect(calls.call, isNull);
    expect(api.log, containsAllInOrder(['answer c1', 'end c1 40']));
    expect(podcast, isTrue);
    calls.dispose();
  });

  testWidgets('closes when it was answered on another device', (t) async {
    api
      ..reply = (call: call, checkInSeconds: 240)
      ..answerOk = false;
    calls.setActive(true);
    await t.pump();
    unawaited(calls.answer());
    await t.pump();
    expect(calls.call, isNull);
    expect(audio.recording, isNull);
    calls.dispose();
  });

  testWidgets('decline, rang out, stopped elsewhere, app in background',
      (t) async {
    api.reply = (call: call, checkInSeconds: 240);
    calls.setActive(true);
    await t.pump();
    // Background stops the ring; coming back in time rings again.
    calls.setActive(false);
    expect(audio.ringing, isFalse);
    calls.setActive(true);
    await t.pump();
    expect(audio.ringing, isTrue);
    calls.decline();
    await t.pump();
    expect(api.log, contains('decline c1'));
    expect(calls.call, isNull); // the same call does not ring again

    IncomingVoiceCall other(String id) => IncomingVoiceCall(
        id: id, title: '', audioUrl: 'u', audioSeconds: 1, secondsLeft: 60);
    api.reply = (call: other('c2'), checkInSeconds: 240);
    await calls.check();
    expect(calls.call?.id, 'c2');
    api.reply = (call: null, checkInSeconds: 240);
    await t.pump(const Duration(seconds: 5));
    expect(calls.call, isNull);

    api.reply = (call: other('c3'), checkInSeconds: 240);
    await calls.check();
    expect(calls.call?.id, 'c3');
    await t.pump(const Duration(seconds: 60));
    expect(calls.call, isNull);
    expect(audio.ringing, isFalse);
    calls.dispose();
  });

  testWidgets('screen shows Answer/Decline, then only End call', (t) async {
    var tapped = '';
    Widget screen(bool answered) => MaterialApp(
          home: VoiceCallScreen(
            call: call,
            answered: answered,
            heardSeconds: () => 65,
            onAnswer: () => tapped = 'answer',
            onDecline: () => tapped = 'decline',
            onHangUp: () => tapped = 'end',
          ),
        );
    await t.pumpWidget(screen(false));
    expect(find.text('Week 3 kick-off'), findsOneWidget);
    await t.tap(find.byIcon(Icons.call));
    expect(tapped, 'answer');
    await t.pumpWidget(screen(true));
    expect(find.text('Answer'), findsNothing);
    expect(find.text('On call · 1:05 / 0:40'), findsOneWidget);
    await t.tap(find.byIcon(Icons.call_end));
    expect(tapped, 'end');
    await t.pumpWidget(const SizedBox());
  });
}
