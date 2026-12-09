import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/features/onboarding/domain/onboarding_video_rules.dart';

void main() {
  test('Bunny embeds are recognised; plain files are not', () {
    const embed = 'https://iframe.mediadelivery.net/embed/111/aaa-bbb';
    expect(bunnyEmbedUrl(embed), embed);
    expect(bunnyEmbedUrl(' $embed '), embed);
    expect(bunnyEmbedUrl('https://player.mediadelivery.net/play/111/aaa-bbb'),
        embed);
    expect(bunnyEmbedUrl('https://cdn.b-cdn.net/x/playlist.m3u8'), isNull);
    expect(bunnyEmbedUrl('https://evilmediadelivery.net/embed/1/a'), isNull);
    expect(bunnyEmbedUrl('https://x.com/?u=mediadelivery.net'), isNull);
    expect(bunnyEmbedUrl(''), isNull);
  });

  test('a message counts as watched at 80 % or when the video ends', () {
    String time(Object s, Object d) =>
        '{"event":"timeupdate","value":{"seconds":$s,"duration":$d}}';
    expect(isWatchedMessage(time(79, 100)), false);
    expect(isWatchedMessage(time(80, 100)), true);
    expect(isWatchedMessage(time(10, 0)), false);
    expect(isWatchedMessage('{"event":"ended"}'), true);
    expect(isWatchedMessage('{"event":"ready"}'), false);
    expect(isWatchedMessage('{"event":"timeupdate","value":12}'), false);
    expect(isWatchedMessage('not json'), false);
    expect(isWatchedMessage('[]'), false);
  });
}
