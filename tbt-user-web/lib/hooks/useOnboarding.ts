"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { onboardingService } from "@/lib/api/services/onboarding.service";

export const useOnboardingState = () =>
  useQuery({
    queryKey: ["onboarding", "state"],
    queryFn: async () => {
      const res = await onboardingService.getState();
      return res.data;
    },
  });

export const useOnboardingContent = () =>
  useQuery({
    queryKey: ["onboarding", "content"],
    queryFn: async () => {
      const res = await onboardingService.getContent();
      return res.data;
    },
    staleTime: 5 * 60 * 1000,
  });

export const useOnboardingButtons = () =>
  useQuery({
    queryKey: ["onboarding", "buttons"],
    queryFn: async () => {
      const res = await onboardingService.getButtons();
      return res.data;
    },
    staleTime: 5 * 60 * 1000,
  });

export const useSaveOnboardingProgress = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: onboardingService.saveProgress,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["onboarding", "state"] }),
  });
};

export const usePresignOnboardingDocument = () =>
  useMutation({ mutationFn: onboardingService.presignDocument });

export const useRegisterOnboardingDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: onboardingService.registerDocument,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["onboarding", "state"] }),
  });
};

export const useUploadOnboardingDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ file, documentType }: { file: File; documentType: string }) =>
      onboardingService.uploadDocument(file, documentType),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["onboarding", "state"] }),
  });
};

export const useDeleteOnboardingDocument = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: onboardingService.deleteDocument,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["onboarding", "state"] }),
  });
};

export const usePresignProfilePhoto = () =>
  useMutation({ mutationFn: onboardingService.presignProfilePhoto });

export const useUploadProfilePhoto = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: onboardingService.uploadProfilePhoto,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["onboarding", "state"] }),
  });
};

export const useSubmitOnboarding = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: onboardingService.submit,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["onboarding", "state"] });
      queryClient.invalidateQueries({ queryKey: ["user", "me"] });
    },
  });
};

/** "Create your password" step in the onboarding form. */
export const useSetOnboardingPassword = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => onboardingService.setPassword(password),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["onboarding", "state"] });
      queryClient.invalidateQueries({ queryKey: ["user", "mentorship-lock"] });
    },
  });
};
