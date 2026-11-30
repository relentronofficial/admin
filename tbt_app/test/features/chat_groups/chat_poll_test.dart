// Group chat polls: model, voting in the bubble and the create-poll sheet.
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:tbt_app/features/chat_groups/domain/chat_group_models.dart';
import 'package:tbt_app/features/chat_groups/presentation/chat_poll.dart';

Map<String, dynamic> pollJson({bool allowMultiple = false}) => {
      'question': 'Call time?',
      'allowMultiple': allowMultiple,
      'totalVoters': 2,
      'options': [
        {
          'id': '1',
          'text': 'Morning',
          'voters': [
            {'memberId': 'me', 'name': 'Asha', 'profilePhotoUrl': null}
          ],
        },
        {
          'id': '2',
          'text': 'Evening',
          'voters': [
            {'memberId': 'b', 'name': 'Bala', 'profilePhotoUrl': null}
          ],
        },
      ],
    };

Widget host(Widget child) => MaterialApp(
      theme: ThemeData.dark(),
      home: Scaffold(body: child),
    );

void main() {
  group('ChatGroupPoll', () {
    Map<String, dynamic> message(Object? poll) => {
          'id': 'm',
          'groupId': 'g',
          'body': '📊 Call time?',
          'createdAt': '2026-11-30T10:00:00.000Z',
          'poll': poll,
        };

    test('is read with its message, kept by copyWith and replaceable', () {
      final m = ChatGroupMessage.fromJson(message(pollJson()));
      expect(m.poll!.options.map((o) => o.text), ['Morning', 'Evening']);
      expect(m.poll!.votesOf('me'), ['1']);
      expect(m.poll!.votesOf(null), isEmpty);
      expect(m.copyWith(readByCount: 3).poll, same(m.poll));
      final next = ChatGroupPoll.fromJson(pollJson(allowMultiple: true));
      expect(m.copyWith(poll: next).poll!.allowMultiple, isTrue);
    });

    test('plain messages have none', () {
      expect(ChatGroupMessage.fromJson(message(null)).poll, isNull);
    });
  });

  group('ChatPollView', () {
    testWidgets('one answer: replaces the choice and shows it while saving',
        (tester) async {
      final votes = <List<String>>[];
      final done = Completer<void>();
      await tester.pumpWidget(host(ChatPollView(
        poll: ChatGroupPoll.fromJson(pollJson()),
        meId: 'me',
        onVote: (ids) {
          votes.add(ids);
          return done.future;
        },
      )));
      expect(find.text('2 people voted'), findsOneWidget);
      await tester.tap(find.text('Evening'));
      await tester.pump();
      expect(votes, [
        ['2']
      ]);
      expect(find.text('0'), findsOneWidget);
      expect(find.text('2'), findsOneWidget);
      // A second tap waits for the first vote.
      await tester.tap(find.text('Morning'));
      expect(votes, hasLength(1));
      done.complete();
      await tester.pumpAndSettle();
    });

    testWidgets('tapping the chosen answer withdraws it', (tester) async {
      List<String>? vote;
      await tester.pumpWidget(host(ChatPollView(
        poll: ChatGroupPoll.fromJson(pollJson()),
        meId: 'me',
        onVote: (ids) async => vote = ids,
      )));
      await tester.tap(find.text('Morning'));
      await tester.pumpAndSettle();
      expect(vote, isEmpty);
    });

    testWidgets('several answers add up; a failed vote is undone and said',
        (tester) async {
      List<String>? vote;
      await tester.pumpWidget(host(ChatPollView(
        poll: ChatGroupPoll.fromJson(pollJson(allowMultiple: true)),
        meId: 'me',
        onVote: (ids) async {
          vote = ids;
          throw Exception('offline');
        },
      )));
      await tester.tap(find.text('Evening'));
      await tester.pumpAndSettle();
      expect(vote, ['1', '2']);
      expect(find.text('Could not save your vote.'), findsOneWidget);
      expect(find.byIcon(Icons.check_circle_rounded), findsOneWidget);
    });

    testWidgets('shows who voted on request', (tester) async {
      await tester.pumpWidget(host(ChatPollView(
        poll: ChatGroupPoll.fromJson(pollJson()),
        meId: 'me',
        onVote: (_) async {},
      )));
      expect(find.text('Bala'), findsNothing);
      await tester.tap(find.text('View votes'));
      await tester.pump();
      expect(find.text('Bala'), findsOneWidget);
      expect(find.text('You'), findsOneWidget);
    });
  });

  group('create poll sheet', () {
    Future<void> open(
      WidgetTester tester,
      Future<void> Function(String, List<String>, bool) onSend,
    ) async {
      await tester.pumpWidget(host(Builder(
        builder: (context) => TextButton(
          onPressed: () => showCreatePollSheet(context, onSend: onSend),
          child: const Text('open'),
        ),
      )));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
    }

    Future<void> type(WidgetTester tester, String key, String value) async {
      await tester.enterText(find.byKey(ValueKey(key)), value);
      await tester.pump();
    }

    bool canSend(WidgetTester tester) =>
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed !=
        null;

    testWidgets('needs a question and two different options', (tester) async {
      Object? sent;
      await open(tester, (q, o, m) async => sent = [q, o, m]);
      await type(tester, 'poll-question', ' Call time? ');
      await type(tester, 'poll-option-0', 'Morning');
      expect(canSend(tester), isFalse);
      await type(tester, 'poll-option-1', 'morning');
      expect(canSend(tester), isFalse);
      expect(find.text('Each option must be different.'), findsOneWidget);
      await type(tester, 'poll-option-1', 'Evening');
      expect(find.byKey(const ValueKey('poll-option-2')), findsOneWidget);
      await tester.tap(find.byType(Switch));
      await tester.pump();
      await tester.ensureVisible(find.byType(FilledButton));
      await tester.tap(find.byType(FilledButton));
      await tester.pumpAndSettle();
      expect(sent, [
        'Call time?',
        ['Morning', 'Evening'],
        false
      ]);
      expect(find.text('Create poll'), findsNothing);
    });

    testWidgets('stays open when sending fails', (tester) async {
      await open(tester, (_, __, ___) async => throw Exception('x'));
      await type(tester, 'poll-question', 'Q');
      await type(tester, 'poll-option-0', 'a');
      await type(tester, 'poll-option-1', 'b');
      await tester.ensureVisible(find.byType(FilledButton));
      await tester.tap(find.byType(FilledButton));
      await tester.pumpAndSettle();
      expect(find.text('Could not send the poll.'), findsOneWidget);
      expect(canSend(tester), isTrue);
    });
  });
}
