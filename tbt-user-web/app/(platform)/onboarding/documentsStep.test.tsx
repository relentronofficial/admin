import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import toast from "react-hot-toast";
import OnboardingPage from "./page";
import { DOC_MAX_BYTES, documentFileError, documentFileName } from "@/lib/onboarding/documentUpload";

// Documents step: several files can be chosen at once. They upload one after
// another, and a file that fails is named without stopping the others.

vi.mock("react-hot-toast", () => ({ default: { error: vi.fn(), success: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const stable = vi.hoisted(() => ({
  mentorship: { data: { selection: [], effective: [], selectionRequired: false, options: [] }, isLoading: false, isError: false, refetch: () => {} },
  idle: { mutateAsync: () => Promise.resolve({}), isPending: false },
  empty: { data: [] },
  questions: { data: [], isLoading: false },
  result: { data: null, isLoading: false },
  content: { data: [], isLoading: false },
}));
const hooks: { onboarding: any; upload: ReturnType<typeof vi.fn> } = { onboarding: null, upload: vi.fn() };
vi.mock("@/lib/hooks/useOnboarding", () => ({
  useOnboardingState: () => hooks.onboarding,
  useOnboardingContent: () => stable.content,
  useOnboardingButtons: () => stable.empty,
  useSaveOnboardingProgress: () => stable.idle,
  useUploadOnboardingDocument: () => ({ mutateAsync: hooks.upload, isPending: false }),
  useDeleteOnboardingDocument: () => stable.idle,
  useSubmitOnboarding: () => stable.idle,
  useSetOnboardingPassword: () => stable.idle,
  usePresignProfilePhoto: () => stable.idle,
  useUploadProfilePhoto: () => stable.idle,
}));
vi.mock("@/lib/hooks/useMentorship", () => ({
  useMentorshipModules: () => stable.mentorship,
  useUpdateMentorshipModules: () => stable.idle,
}));
vi.mock("@/lib/hooks/useOnboardingMeetings", () => ({ useMyOnboardingMeetings: () => stable.empty }));
vi.mock("@/lib/hooks/useUser", () => ({
  usePsychometricQuestions: () => stable.questions,
  useMyPsychometricResult: () => stable.result,
  useSubmitPsychometric: () => stable.idle,
}));
vi.mock("@/lib/api/client", () => {
  const empty = () => Promise.resolve({ data: [] });
  return { default: { get: vi.fn(empty), post: vi.fn(empty), put: vi.fn(empty) }, getServerNow: () => Date.now() };
});

const PROFILE = {
  firstName: "Asha", lastName: "Kumar", dob: "1990-01-01", gender: "female", city: "Chennai", state: "Tamil Nadu", pincode: "600001",
  businessName: "Asha Foods", productServiceType: "Product-based", businessStartedFrom: "2020", teamSize: "5", businessAddress: "1 Main Road",
  annualTurnover: "Under 10L", revenueGoalAfterTbt: "50L", goalAfter90Days: "Grow", preferredSessionMode: "online",
  websiteUrl: "https://ashafoods.in", domainHostingDetails: "GoDaddy", instagramLink: "@asha", instagramStats: "1k", facebookStats: "500",
  marketingChannels: ["None"], hasMarketingTeam: false, hasVideoEditing: false, gstNumber: "33ABCDE1234F1Z5",
  profilePhotoUrl: "https://cdn.example.com/asha.webp", currentChallenges: ["a", "b", "c"], hasWebsite: true, weeklyWebsiteOrders: 5,
};

const pdf = (name: string) => new File(["x"], name, { type: "application/pdf" });
const continueBtn = () => screen.getByRole("button", { name: /^Continue$/ }) as HTMLButtonElement;
const input = () => screen.getByLabelText("Upload documents") as HTMLInputElement;
const choose = (...files: File[]) => fireEvent.change(input(), { target: { files } });

async function openDocumentsStep(documents: unknown[] = []) {
  hooks.onboarding = { data: { verificationStatus: "awaiting_kyc", profile: PROFILE, documents, onboardingReviewNote: null }, isLoading: false };
  render(<OnboardingPage />);
  fireEvent.click(continueBtn());
  fireEvent.click(continueBtn());
  await screen.findByText("Rate your skills");
  fireEvent.click(continueBtn());
  await screen.findByText("Upload your documents");
}

beforeEach(() => { vi.clearAllMocks(); hooks.upload = vi.fn().mockResolvedValue({}); });
afterEach(cleanup);

describe("onboarding documents step", () => {
  it("uploads every chosen file, one at a time, with the chosen type", async () => {
    const release: (() => void)[] = [];
    hooks.upload = vi.fn(() => new Promise<void>((r) => release.push(r)));
    await openDocumentsStep();
    expect(input().multiple).toBe(true);
    fireEvent.change(screen.getByDisplayValue("Business Proof"), { target: { value: "id_proof" } });

    choose(pdf("a.pdf"), pdf("b.pdf"), pdf("c.pdf"));
    await screen.findByText("Uploading 1 of 3…");
    expect(hooks.upload).toHaveBeenCalledTimes(1);
    expect(continueBtn().disabled).toBe(true);
    release[0]();
    await screen.findByText("Uploading 2 of 3…");
    release[1]();
    await screen.findByText("Uploading 3 of 3…");
    release[2]();

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("3 documents uploaded"));
    expect(hooks.upload.mock.calls.map(([a]: any) => [a.file.name, a.documentType])).toEqual([
      ["a.pdf", "id_proof"], ["b.pdf", "id_proof"], ["c.pdf", "id_proof"],
    ]);
    expect(toast.error).not.toHaveBeenCalled();
    expect(continueBtn().disabled).toBe(false);
  });

  it("names the files that failed and still uploads the rest", async () => {
    hooks.upload = vi.fn(({ file }: any) => (file.name === "b.pdf" ? Promise.reject(new Error("x")) : Promise.resolve({})));
    await openDocumentsStep();
    choose(pdf("a.pdf"), pdf("b.pdf"), new File(["x"], "notes.txt", { type: "text/plain" }), pdf("c.pdf"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("2 documents uploaded"));
    expect(hooks.upload).toHaveBeenCalledTimes(3);
    expect((toast.error as any).mock.calls[0][0]).toBe("Upload failed: b.pdf, notes.txt (not a PDF or image). Please try again.");
  });

  it("lists every uploaded document by file name", async () => {
    const url = (n: string) => `https://cdn.example.com/members/m1/1764500000000-${n}`;
    await openDocumentsStep([
      { id: "1", documentType: "id_proof", documentUrl: url("front.pdf"), status: "pending" },
      { id: "2", documentType: "id_proof", documentUrl: url("back.pdf"), status: "pending" },
    ]);
    expect(screen.getByText("front.pdf")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove back.pdf" })).toBeTruthy();
  });

  it("checks files before uploading", () => {
    expect(documentFileError({ type: "image/png", size: 1 })).toBeNull();
    expect(documentFileError({ type: "", size: 1 })).toBe("not a PDF or image");
    expect(documentFileError({ type: "application/pdf", size: 0 })).toBe("empty file");
    expect(documentFileError({ type: "application/pdf", size: DOC_MAX_BYTES + 1 })).toBe("larger than 30 MB");
    expect(documentFileName("https://x/y/1764500000000-My%20ID.pdf?z=1")).toBe("My ID.pdf");
    expect(documentFileName("https://x/y/%E0%A4%A")).toBe("%E0%A4%A");
  });
});
