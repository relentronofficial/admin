/** How an attachment without text reads in a chat preview or quote. */
export function mediaLabel(mediaType: string | null | undefined): string {
  return mediaType === "audio" ? "🎤 Voice note" : `📎 ${mediaType ?? "attachment"}`;
}
