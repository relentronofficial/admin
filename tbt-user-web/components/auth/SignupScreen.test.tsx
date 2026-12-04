import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ default: api }));
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { SignupScreen } from "./SignupScreen";

const PHOTO_URL = "https://cdn.example.net/signup-photos/1-abc.png";

beforeEach(() => {
  api.post.mockReset();
  api.get.mockReset().mockImplementation(async (url: string) => ({
    data: url.includes("/states?countryCode=IN") ? [{ name: "Tamil Nadu", isoCode: "TN" }]
      : url.includes("/states?countryCode=GB") ? [{ name: "England", isoCode: "ENG" }]
      : url.includes("stateCode=TN") ? ["Chennai"] : url.includes("stateCode=ENG") ? ["London"] : [],
  }));
  router.replace.mockReset();
});
afterEach(cleanup);

function pngFile(name = "me.png", type = "image/png", bytes = 16) {
  const f = new File([new Uint8Array(bytes)], name, { type });
  // jsdom's File lacks arrayBuffer in some versions.
  if (!(f as any).arrayBuffer) (f as any).arrayBuffer = async () => new ArrayBuffer(bytes);
  return f;
}

/** Picks a photo; the upload endpoint answers with PHOTO_URL. */
async function addPhoto() {
  api.post.mockResolvedValueOnce({ success: true, data: { publicUrl: PHOTO_URL } });
  fireEvent.change(screen.getByTestId("signup-photo-input"), { target: { files: [pngFile()] } });
  await waitFor(() => expect(screen.getByAltText("Your profile photo")).toBeTruthy());
}

const set = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
const submit = () => fireEvent.submit(screen.getByLabelText("Phone number").closest("form")!);

/** Fills every field except the photo and business type (defaulted), then submits. */
async function fill(phone: string, { type = "Product-based", send = true } = {}) {
  set(screen.getByPlaceholderText(/first name/i), "Priya");
  set(screen.getByPlaceholderText(/last name/i), "Kumar");
  set(screen.getByLabelText("Phone number"), phone);
  fireEvent.change(screen.getByPlaceholderText("your@email.com *"), { target: { value: "Priya@Example.com" } });
  fireEvent.change(screen.getByPlaceholderText("Password *"), { target: { value: "secret123" } });
  set(screen.getByPlaceholderText(/business name/i), "Kolam Co");
  set(screen.getByLabelText("Business type"), type);
  await pickLocation();
  if (send) submit();
}

/** The first listed state and city (or typed ones where there is no list). */
async function pickLocation() {
  await waitFor(() => {
    const el = screen.getByLabelText("State");
    expect(el.tagName === "INPUT" || (el as HTMLSelectElement).options.length > 1).toBe(true);
  });
  const s = screen.getByLabelText("State") as HTMLSelectElement;
  set(s, s.tagName === "INPUT" ? "Some region" : s.options[1].value);
  await waitFor(() => {
    const el = screen.getByLabelText("City");
    expect(el.tagName === "INPUT" || (el as HTMLSelectElement).options.length > 1).toBe(true);
  });
  const c = screen.getByLabelText("City") as HTMLSelectElement;
  set(c, c.tagName === "INPUT" ? "Some city" : c.options[1].value);
}

const signupCalls = () => api.post.mock.calls.filter((c) => c[0] === "/api/user-auth/signup");

describe("SignupScreen", () => {
  it("an incomplete number shows an error and never requests an OTP", async () => {
    render(<SignupScreen />);
    await addPhoto();
    await fill("+44 7400");
    expect(await screen.findByText(/incomplete/i)).toBeTruthy();
    expect(signupCalls()).toHaveLength(0);
  });

  it("an autofilled UK number is sent as E.164 to /signup only, and the OTP step shows it", async () => {
    render(<SignupScreen />);
    await addPhoto();
    api.post.mockResolvedValueOnce({ success: true, data: { step: "otp_required", phone: "+447400123456" } });
    await fill("+447400123456");
    await waitFor(() => expect(signupCalls()).toHaveLength(1));
    expect(api.post).toHaveBeenCalledWith("/api/user-auth/signup", expect.objectContaining({ phone: "+447400123456", email: "priya@example.com" }));
    expect(await screen.findByText(/OTP sent to \+44 7400 123456/)).toBeTruthy();

    api.post.mockResolvedValueOnce({ success: true, data: { step: "done" } });
    fireEvent.change(screen.getByPlaceholderText(/otp/i), { target: { value: "123456" } });
    fireEvent.submit(screen.getByPlaceholderText(/otp/i).closest("form")!);
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith("/api/user-auth/verify-otp", { phone: "+447400123456", otp: "123456" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/onboarding"));
  });

  it("the Business Type dropdown offers exactly Product-based, Service-based, Coaching", () => {
    render(<SignupScreen />);
    const select = screen.getByLabelText("Business type") as HTMLSelectElement;
    const choices = Array.from(select.options).filter(o => !o.disabled).map(o => o.value);
    expect(choices).toEqual(["Product-based", "Service-based", "Coaching"]);
  });

  it.each(["Product-based", "Service-based", "Coaching"])("selecting %s sends it with the signup", async (type) => {
    render(<SignupScreen />);
    await addPhoto();
    api.post.mockResolvedValueOnce({ success: true, data: { step: "otp_required", phone: "+919812345678" } });
    await fill("+919812345678", { type });
    await waitFor(() => expect(signupCalls()).toHaveLength(1));
    expect(api.post).toHaveBeenCalledWith("/api/user-auth/signup", expect.objectContaining({ productServiceType: type }));
  });
});

describe("SignupScreen — small screens", () => {
  it("shows the password rule below the field and a labelled show/hide button", () => {
    render(<SignupScreen />);
    const pw = screen.getByPlaceholderText("Password *") as HTMLInputElement;
    expect(document.getElementById(pw.getAttribute("aria-describedby")!)?.textContent).toBe("Minimum 6 characters");
    expect(pw.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(pw.type).toBe("text");
    expect(screen.getByRole("button", { name: "Hide password" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows the chosen country code as a short label, and the picker still changes it", () => {
    render(<SignupScreen />);
    const code = screen.getByLabelText("Country code") as HTMLSelectElement;
    expect(code.parentElement!.textContent).toContain("IN +91");
    fireEvent.change(code, { target: { value: "GB" } });
    expect(code.parentElement!.textContent).toContain("GB +44");
  });
});

describe("SignupScreen — profile photo is mandatory", () => {
  it("without a photo the form is refused and no OTP is requested", async () => {
    render(<SignupScreen />);
    await fill("+919812345678");
    expect(await screen.findByText("Profile photo is required")).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("the photo is uploaded on pick and its URL is sent with the signup", async () => {
    render(<SignupScreen />);
    await addPhoto();
    expect(api.post).toHaveBeenCalledWith("/api/user-auth/signup/photo", expect.anything(), expect.objectContaining({ headers: { "Content-Type": "image/png" } }));
    api.post.mockResolvedValueOnce({ success: true, data: { step: "otp_required", phone: "+919812345678" } });
    await fill("+919812345678");
    await waitFor(() => expect(signupCalls()).toHaveLength(1));
    expect(signupCalls()[0][1]).toEqual(expect.objectContaining({ profilePhotoUrl: PHOTO_URL }));
    expect(screen.queryByText("Profile photo is required")).toBeNull();
  });

  it("a non-image or too-large file is refused before any upload", async () => {
    render(<SignupScreen />);
    const input = screen.getByTestId("signup-photo-input");
    fireEvent.change(input, { target: { files: [pngFile("doc.pdf", "application/pdf")] } });
    expect(await screen.findByText(/JPG, PNG, WebP or GIF/)).toBeTruthy();
    fireEvent.change(input, { target: { files: [pngFile("big.png", "image/png", 10 * 1024 * 1024 + 1)] } });
    expect(await screen.findByText(/10 MB or smaller/)).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("a failed upload shows the reason and still blocks the signup", async () => {
    render(<SignupScreen />);
    api.post.mockRejectedValueOnce(new Error("Too many photo uploads. Please try again later."));
    fireEvent.change(screen.getByTestId("signup-photo-input"), { target: { files: [pngFile()] } });
    expect(await screen.findByText(/Too many photo uploads/)).toBeTruthy();
    await fill("+919812345678");
    expect(await screen.findByText("Profile photo is required")).toBeTruthy();
    expect(signupCalls()).toHaveLength(0);
  });
});

describe("SignupScreen — every field is mandatory", () => {
  it("an empty form shows an error on each field and sends nothing", async () => {
    render(<SignupScreen />);
    submit();
    for (const msg of ["Profile photo is required", "First name is required", "Last name is required", "Phone number is required",
      "Email is required", "Business name is required", "Business type is required", "State is required", "City is required", "Password is required"])
      expect(await screen.findByText(msg)).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
    expect(screen.queryByText(/optional/i)).toBeNull();
  });

  it("every field is sent to the server", async () => {
    render(<SignupScreen />);
    await addPhoto();
    api.post.mockResolvedValueOnce({ success: true, data: { step: "otp_required", phone: "+919812345678" } });
    await fill("+919812345678");
    await waitFor(() => expect(signupCalls()).toHaveLength(1));
    expect(signupCalls()[0][1]).toEqual({
      firstName: "Priya", lastName: "Kumar", noLastName: false, phone: "+919812345678", email: "priya@example.com", password: "secret123",
      businessName: "Kolam Co", noBusiness: false, productServiceType: "Product-based",
      country: "IN", state: "Tamil Nadu", city: "Chennai", profilePhotoUrl: PHOTO_URL,
    });
  });

  it("no last name / no business yet: the field is cleared, disabled and no longer required", async () => {
    render(<SignupScreen />);
    await addPhoto();
    await fill("+919812345678", { send: false });
    fireEvent.click(screen.getByLabelText("I don't use a last name"));
    fireEvent.click(screen.getByLabelText("I haven't started a business yet"));
    for (const el of screen.getAllByPlaceholderText("Not applicable") as HTMLInputElement[]) {
      expect(el.disabled).toBe(true);
      expect(el.value).toBe("");
    }
    api.post.mockResolvedValueOnce({ success: true, data: { step: "otp_required", phone: "+919812345678" } });
    submit();
    await waitFor(() => expect(signupCalls()).toHaveLength(1));
    expect(signupCalls()[0][1]).toMatchObject({ noLastName: true, noBusiness: true, lastName: undefined, businessName: undefined, productServiceType: "Product-based" });
  });

  it("the country follows the phone and loads that country's states", async () => {
    render(<SignupScreen />);
    await addPhoto();
    api.post.mockResolvedValueOnce({ success: true, data: { step: "otp_required", phone: "+447400123456" } });
    await fill("+447400123456");
    await waitFor(() => expect(signupCalls()).toHaveLength(1));
    expect(signupCalls()[0][1]).toMatchObject({ country: "GB", state: "England", city: "London" });
  });

  it("a country picked by hand is kept when the phone changes; no state list → text boxes", async () => {
    render(<SignupScreen />);
    set(screen.getByLabelText("Country"), "SG");
    set(screen.getByLabelText("Phone number"), "+447400123456");
    expect((screen.getByLabelText("Country") as HTMLSelectElement).value).toBe("SG");
    await waitFor(() => expect(screen.getByLabelText("State").tagName).toBe("INPUT"));
    expect(screen.getByLabelText("City").tagName).toBe("INPUT");
  });

  it("when the state list can't be loaded the member can still type it", async () => {
    api.get.mockReset().mockRejectedValue(new Error("offline"));
    render(<SignupScreen />);
    await waitFor(() => expect(screen.getByLabelText("State").tagName).toBe("INPUT"));
  });

  it("an invalid email is refused, and fixing a field clears its error", async () => {
    render(<SignupScreen />);
    set(screen.getByPlaceholderText("your@email.com *"), "nope");
    submit();
    expect(await screen.findByText("Please enter a valid email address")).toBeTruthy();
    set(screen.getByPlaceholderText("your@email.com *"), "a@b.co");
    expect(screen.queryByText("Please enter a valid email address")).toBeNull();
  });
});
