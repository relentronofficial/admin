import apiClient from "../client";
import type { ApiResponse } from "@/types";

/** A recorded call from the team (admin Support → Voice Broadcasts) ringing for this member. */
export interface IncomingVoiceCall {
  id: string;
  title: string;
  audioUrl: string;
  audioSeconds: number;
  /** How long it keeps ringing. */
  secondsLeft: number;
}

export interface VoiceCallCheck {
  call: IncomingVoiceCall | null;
  /** When to ask again; the server times this to the member's next scheduled call. */
  checkInSeconds: number;
}

export const voiceCallsService = {
  incoming: () => apiClient.get<never, ApiResponse<VoiceCallCheck>>("/api/user/voice-calls/incoming"),
  ringing: (id: string) => apiClient.post(`/api/user/voice-calls/${id}/ringing`, {}),
  answer: (id: string) => apiClient.post(`/api/user/voice-calls/${id}/answer`, {}),
  decline: (id: string) => apiClient.post(`/api/user/voice-calls/${id}/decline`, {}),
  end: (id: string, seconds: number) => apiClient.post(`/api/user/voice-calls/${id}/end`, { seconds }),
};
