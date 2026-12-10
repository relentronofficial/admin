import 'package:flutter/widgets.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/constants/routes.dart';

/// Hosts of the member web app. A chat link to one of its lesson pages opens the
/// in-app player instead of the browser.
const _webHosts = {'app.tamilbusinesstribe.com', 'v0-tbt-ott-user-web.vercel.app'};

/// In-app route for a web lesson link
/// (`https://app.tamilbusinesstribe.com/learning/<courseId>?lesson=<episodeId>`,
/// what an admin's "Insert episode" puts in a message), else null.
/// A course link without `lesson` opens the course page.
String? inAppLessonPath(String url) {
  final uri = Uri.tryParse(url.trim());
  if (uri == null || !_webHosts.contains(uri.host.toLowerCase())) return null;
  final segs = uri.pathSegments.where((s) => s.isNotEmpty).toList();
  if (segs.length != 2 || segs[0] != 'learning' || segs[1] == 'badges') return null;
  final courseId = segs[1];
  final lessonId = uri.queryParameters['lesson'];
  if (lessonId == null || lessonId.isEmpty) return '${AppRoutes.learning}/$courseId';
  return '${AppRoutes.learning}/$courseId/$lessonId';
}

/// Opens a link tapped in a chat message: our own lesson links in the app's
/// player, everything else in the browser.
Future<void> openChatLink(BuildContext context, String url) async {
  final local = inAppLessonPath(url);
  if (local != null) {
    context.push(local);
    return;
  }
  final uri = Uri.tryParse(url);
  if (uri != null) await launchUrl(uri, mode: LaunchMode.externalApplication);
}
