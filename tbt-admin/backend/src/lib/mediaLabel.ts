/** How an attachment without text reads in a notification or chat preview. */
export function mediaLabel(mediaType: string | null | undefined): string {
  return mediaType === 'audio' ? '🎤 Voice note' : `📎 ${mediaType ?? 'attachment'}`;
}
