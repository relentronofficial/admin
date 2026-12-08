import apiClient from "../client";
import type { ApiResponse } from "@/types";

/** Mentorship password prompt after a /home (WhatsApp code) sign-in. Backend: lib/mentorshipLock.ts. */
export interface MentorshipLockState {
  /** True until this sign-in enters the password. Never true for a /login session. */
  locked: boolean;
  /** False when the member never set a password: they create one with a WhatsApp code. */
  hasPassword: boolean;
}

export const mentorshipLockService = {
  get: () => apiClient.get<never, ApiResponse<MentorshipLockState>>("/api/user/mentorship/lock"),
  unlock: (password: string) =>
    apiClient.post<never, ApiResponse<{ locked: false }>>("/api/user/mentorship/unlock", { password }),
  sendCode: () =>
    apiClient.post<never, ApiResponse<{ sentTo: string }>>("/api/user/mentorship/password/code", {}),
  setPassword: (code: string, password: string) =>
    apiClient.post<never, ApiResponse<{ locked: false }>>("/api/user/mentorship/password", { code, password }),
};
