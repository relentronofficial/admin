import 'package:flutter_test/flutter_test.dart';
import 'package:tbt_app/shared/utils/chat_links.dart';

void main() {
  group('inAppLessonPath', () {
    test('episode link opens the lesson player', () {
      expect(
        inAppLessonPath('https://app.tamilbusinesstribe.com/learning/c1?lesson=e9'),
        '/learning/c1/e9',
      );
    });
    test('course link without lesson opens the course', () {
      expect(inAppLessonPath('https://app.tamilbusinesstribe.com/learning/c1'), '/learning/c1');
    });
    test('other sites and other pages stay in the browser', () {
      expect(inAppLessonPath('https://example.com/learning/c1?lesson=e9'), isNull);
      expect(inAppLessonPath('https://app.tamilbusinesstribe.com/courses/c1'), isNull);
      expect(inAppLessonPath('https://app.tamilbusinesstribe.com/learning/badges'), isNull);
      expect(inAppLessonPath('not a url'), isNull);
    });
  });
}
