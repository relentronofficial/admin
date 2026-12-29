import apiClient from "../client";
import { uploadVoiceNote, type VoiceNoteRequest } from "@/lib/voiceNotes";

const request: VoiceNoteRequest = ({ method, url, params, data, contentType, timeoutMs }) =>
  apiClient.request<never, { data?: { publicUrl?: string } }>({
    method, url, params, data, timeout: timeoutMs,
    headers: { "Content-Type": contentType },
    // Raw bytes must go out as they are.
    ...(data instanceof ArrayBuffer ? { transformRequest: [(d: unknown) => d] } : {}),
  });

/** Stores a chat voice note of any length and returns its public URL. */
export const uploadChatVoiceNote = (blob: Blob, seconds: number, onProgress: (percent: number) => void) =>
  uploadVoiceNote(request, blob, seconds, "chat-audio", onProgress);
