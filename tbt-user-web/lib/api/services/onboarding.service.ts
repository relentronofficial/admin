import apiClient from "../client";
import type { ApiResponse } from "@/types";

export interface OnboardingDocument {
  id: string;
  documentType: string;
  documentUrl: string;
  status: string;
}

export interface OnboardingState {
  status: string;
  verificationStatus: "awaiting_kyc" | "under_review" | "verified" | "rejected" | "changes_requested";
  onboardingCompleted: boolean;
  onboardingSubmittedAt: string | null;
  onboardingReviewNote: string | null;
  /** False until the member has a password (the "Create your password" step). */
  hasPassword?: boolean;
  profile: Record<string, unknown>;
  documents: OnboardingDocument[];
}

export interface OnboardingContentStep {
  id: string;
  stepKey: string;
  title: string;
  textBody: string | null;
  videoUrl: string | null;
  audioUrl: string | null;
  ctaLabel: string | null;
  sortOrder: number;
}

export interface OnboardingButton {
  id: string;
  name: string;
  isActive: boolean;
}

/** POST /api/onboarding/reminder/claim: whether the "finish your form" pop-up shows now. */
export interface OnboardingReminderClaim {
  show: boolean;
  items?: string[];
  changesRequested?: boolean;
  reviewNote?: string | null;
  shownToday?: number;
  perDay?: number;
}

export const onboardingService = {
  claimReminder: () =>
    apiClient.post<never, ApiResponse<OnboardingReminderClaim>>("/api/onboarding/reminder/claim", {}),

  getState: () => apiClient.get<never, ApiResponse<OnboardingState>>("/api/onboarding"),

  saveProgress: (data: Record<string, unknown>) =>
    apiClient.patch<never, ApiResponse<Record<string, unknown>>>("/api/onboarding", data),

  getContent: () => apiClient.get<never, ApiResponse<OnboardingContentStep[]>>("/api/onboarding/content"),

  getButtons: () => apiClient.get<never, ApiResponse<OnboardingButton[]>>("/api/onboarding/buttons"),

  presignDocument: (data: { filename: string; contentType: string; documentType?: string }) =>
    apiClient.post<never, ApiResponse<{ uploadUrl: string; publicUrl: string }>>("/api/onboarding/documents/presign", data),

  registerDocument: (data: { documentType: string; documentUrl: string }) =>
    apiClient.post<never, ApiResponse<OnboardingDocument>>("/api/onboarding/documents", data),

  uploadDocument: async (file: File, documentType: string): Promise<ApiResponse<OnboardingDocument>> => {
    const params = new URLSearchParams({ documentType, filename: file.name });
    const buffer = await file.arrayBuffer();
    return apiClient.post<never, ApiResponse<OnboardingDocument>>(
      `/api/onboarding/documents/upload?${params}`,
      buffer,
      { headers: { "Content-Type": file.type }, maxBodyLength: Infinity },
    );
  },

  deleteDocument: (id: string) => apiClient.delete<never, ApiResponse<null>>(`/api/onboarding/documents/${id}`),

  /** "Create your password" step: the password Mentorship asks for after a /home sign-in. */
  setPassword: (password: string) =>
    apiClient.post<never, ApiResponse<{ hasPassword: true }>>("/api/onboarding/password", { password }),
  submit: () => apiClient.post<never, ApiResponse<{ verificationStatus: string; onboardingSubmittedAt: string }>>("/api/onboarding/submit", {}),

  presignProfilePhoto: (data: { filename: string; contentType: string }) =>
    apiClient.post<never, ApiResponse<{ uploadUrl: string; publicUrl: string }>>("/api/onboarding/photo/presign", data),

  // Uploads through the backend (like uploadDocument): a direct browser PUT to R2 is blocked by CORS.
  uploadProfilePhoto: async (file: File): Promise<ApiResponse<{ publicUrl: string }>> => {
    const params = new URLSearchParams({ filename: file.name });
    const buffer = await file.arrayBuffer();
    return apiClient.post<never, ApiResponse<{ publicUrl: string }>>(
      `/api/onboarding/photo/upload?${params}`,
      buffer,
      { headers: { "Content-Type": file.type }, maxBodyLength: Infinity },
    );
  },
};
