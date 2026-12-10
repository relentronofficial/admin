// Episode links inside chat / scheduled messages.
//
// A message is plain text everywhere it goes (user-web chat, the Flutter app, the
// WhatsApp copy of a scheduled message), so an episode is attached as a titled link
// to the member web player's existing deep link: /learning/<courseId>?lesson=<episodeId>.
// The web and the app open that link in their own player; WhatsApp opens it in the browser.

export const USER_WEB_URL = (process.env.NEXT_PUBLIC_USER_WEB_URL || "https://app.tamilbusinesstribe.com").replace(/\/$/, "");

export function episodeUrl(courseId: string, episodeId: string): string {
  return `${USER_WEB_URL}/learning/${encodeURIComponent(courseId)}?lesson=${encodeURIComponent(episodeId)}`;
}

/** "▶️ *Episode title*" on one line and the link on the next. */
export function episodeLinkSnippet(courseId: string, episodeId: string, title: string): string {
  // "*" would end the bold early; line breaks would split the title from its link.
  const clean = title.replace(/[*\r\n]+/g, " ").replace(/\s+/g, " ").trim() || "Watch video";
  return `▶️ *${clean}*\n${episodeUrl(courseId, episodeId)}`;
}

/**
 * Puts `snippet` into `text` at `caret` (end of text when null), on lines of its own.
 * Returns the new text and the caret position just after the snippet.
 */
export function insertOnOwnLine(text: string, snippet: string, caret: number | null): { text: string; caret: number } {
  const at = caret == null || caret < 0 || caret > text.length ? text.length : caret;
  const before = text.slice(0, at);
  const after = text.slice(at);
  const lead = before && !before.endsWith("\n") ? "\n" : "";
  const tail = after && !after.startsWith("\n") ? "\n" : "";
  const next = `${before}${lead}${snippet}${tail}${after}`;
  return { text: next, caret: before.length + lead.length + snippet.length };
}
