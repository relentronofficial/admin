import apiClient from "./apiClient";
import { uploadVoiceNote, type VoiceNoteRequest } from "@/lib/voiceNotes";

const request: VoiceNoteRequest = ({ method, url, params, data, contentType, timeoutMs }) =>
  apiClient.request({
    method, url, params, data, timeout: timeoutMs,
    headers: { "Content-Type": contentType },
    // Raw bytes must go out as they are.
    ...(data instanceof ArrayBuffer ? { transformRequest: [(d: unknown) => d] } : {}),
  }) as Promise<{ data?: { publicUrl?: string } }>;

export interface RecordedVoice { blob: Blob; seconds: number }

/** Stores a voice note of any length and returns its public URL. */
export const uploadReviewVoiceNote = (v: RecordedVoice, onProgress?: (percent: number) => void) =>
  uploadVoiceNote(request, v.blob, v.seconds, "task-feedback/voice", onProgress);

export const uploadChatVoiceNote = (blob: Blob, seconds: number, onProgress: (percent: number) => void) =>
  uploadVoiceNote(request, blob, seconds, "chat-audio", onProgress);
