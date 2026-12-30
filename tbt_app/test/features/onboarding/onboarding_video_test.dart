import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/features/onboarding/domain/onboarding_state.dart';
import 'package:tbt_app/features/onboarding/presentation/onboarding_video.dart';

void main() {
  test('watched means 80% of the video or its end', () {
    expect(isWatched(79, 100), isFalse);
    expect(isWatched(80, 100), isTrue);
    expect(isWatched(5, 0), isFalse);
    expect(isWatchedMessage('{"event":"ended"}'), isTrue);
    expect(isWatchedMessage('{"event":"timeupdate","value":{"seconds":90,"duration":100}}'), isTrue);
    expect(isWatchedMessage('{"event":"timeupdate","value":{"seconds":9,"duration":100}}'), isFalse);
    expect(isWatchedMessage('{"event":"ready"}'), isFalse);
    expect(isWatchedMessage('{"event":"timeupdate","value":90}'), isFalse);
    expect(isWatchedMessage('not json'), isFalse);
  });

  test('Bunny pages are embedded; plain files use the normal player', () {
    expect(bunnyEmbedUrl('https://iframe.mediadelivery.net/embed/1/ab-c'), 'https://iframe.mediadelivery.net/embed/1/ab-c');
    expect(bunnyEmbedUrl('https://player.mediadelivery.net/play/1/ab-c'), 'https://iframe.mediadelivery.net/embed/1/ab-c');
    expect(bunnyEmbedUrl('https://cdn.b-cdn.net/x/playlist.m3u8'), isNull);
  });

  test('only steps with a video that is not watched yet are left', () {
    OnboardingContentStep step(String key, String? url) =>
        OnboardingContentStep(id: key, stepKey: key, title: key, videoUrl: url);
    final steps = [step('a', 'https://x/a.m3u8'), step('b', null), step('c', ''), step('d', 'https://x/d.m3u8')];
    expect(unwatchedVideoSteps(steps, {'a'}).map((s) => s.stepKey), ['d']);
    expect(unwatchedVideoSteps(steps, {'a', 'd'}), isEmpty);
  });
}
