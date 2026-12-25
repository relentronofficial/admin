import apiClient from "../client";
import type { ApiResponse } from "@/types";

/** Shopify Tech Setup Form — filled before the e-commerce course videos. Backend: /api/user/ecommerce-setup-form. */
export interface SetupFormFields {
  fullName: string;
  email: string;
  companyName: string;
  phone: string;
  address: string;
  streetAddress: string;
  country: string;
  city: string;
  state: string;
  postalCode: string;
}

/** "Yes, I have an existing e-commerce website": only these are sent. */
export interface ExistingStoreFields {
  hasExistingStore: true;
  websiteUrl: string;
  domainName: string;
}

export type SetupFormBody = ExistingStoreFields | (SetupFormFields & { hasExistingStore: false });

export interface SetupFormSubmission {
  memberId: string;
  /** null = submitted before the "existing website" question was added (long form). */
  hasExistingStore: boolean | null;
  websiteUrl: string | null;
  domainName: string | null;
  fullName?: string | null;
  email?: string | null;
  companyName?: string | null;
  phone?: string | null;
  address?: string | null;
  streetAddress?: string | null;
  country?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  submittedAt: string;
  updatedAt: string;
  reviewStatus: "pending" | "verified" | "changes_requested";
  reviewNote: string | null;
}

export interface SetupFormState {
  submission: SetupFormSubmission | null;
  prefill: Partial<Record<keyof SetupFormFields | "websiteUrl", string | null>>;
}

export const ecommerceSetupFormService = {
  get: () => apiClient.get<never, ApiResponse<SetupFormState>>("/api/user/ecommerce-setup-form"),
  submit: (body: SetupFormBody) =>
    apiClient.post<never, ApiResponse<SetupFormSubmission>>("/api/user/ecommerce-setup-form", body),
};
