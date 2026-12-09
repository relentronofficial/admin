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

export interface SetupFormSubmission extends Partial<SetupFormFields> {
  memberId: string;
  submittedAt: string;
  updatedAt: string;
  reviewStatus: "pending" | "verified" | "changes_requested";
  reviewNote: string | null;
}

export interface SetupFormState {
  submission: SetupFormSubmission | null;
  prefill: Partial<Record<keyof SetupFormFields, string | null>>;
}

export const ecommerceSetupFormService = {
  get: () => apiClient.get<never, ApiResponse<SetupFormState>>("/api/user/ecommerce-setup-form"),
  submit: (body: SetupFormFields) =>
    apiClient.post<never, ApiResponse<SetupFormSubmission>>("/api/user/ecommerce-setup-form", body),
};
