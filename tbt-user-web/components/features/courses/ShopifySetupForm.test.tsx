import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ShopifySetupForm, setupFormErrors } from "./ShopifySetupForm";

const svc = vi.hoisted(() => ({ get: vi.fn(), submit: vi.fn() }));
vi.mock("@/lib/api/services/ecommerceSetupForm.service", () => ({ ecommerceSetupFormService: svc }));
vi.mock("@/lib/hooks/useLocationOptions", () => ({
  useLocationOptions: () => ({ states: [], cities: [], stateIsText: true, cityIsText: true }),
}));

afterEach(cleanup);

const blank = { fullName: "", email: "", companyName: "", phone: "", address: "", streetAddress: "", country: "IN", city: "", state: "", postalCode: "" };

describe("setupFormErrors", () => {
  it("needs the four required fields", () => {
    expect(Object.keys(setupFormErrors(blank)).sort()).toEqual(["companyName", "email", "fullName", "phone"]);
    expect(setupFormErrors({ ...blank, fullName: "Priya K", email: "p@x.co", companyName: "P", phone: "+91 98765 43210" })).toEqual({});
  });
});

describe("ShopifySetupForm", () => {
  const renderForm = (onSubmitted = vi.fn()) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><ShopifySetupForm onSubmitted={onSubmitted} /></QueryClientProvider>);
    return onSubmitted;
  };

  it("starts from the member's profile and submits the exact fields", async () => {
    svc.get.mockResolvedValue({ data: { submission: null, prefill: { fullName: "Priya Kumar", email: "priya@x.co", phone: "+919876543210" } } });
    svc.submit.mockResolvedValue({ data: {} });
    renderForm();
    await screen.findByText("Shopify Tech Setup Form");
    await waitFor(() => expect((screen.getByLabelText(/Full Name/) as HTMLInputElement).value).toBe("Priya Kumar"));
    fireEvent.click(screen.getByRole("button", { name: /Submit & start learning/ }));
    expect(await screen.findByText("Please enter your company or website name.")).toBeTruthy();
    expect(svc.submit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Company \/ Website Name/), { target: { value: "Priya Crafts" } });
    fireEvent.click(screen.getByRole("button", { name: /Submit & start learning/ }));
    await waitFor(() => expect(svc.submit).toHaveBeenCalled());
    expect(svc.submit.mock.calls[0][0]).toMatchObject({ fullName: "Priya Kumar", email: "priya@x.co", companyName: "Priya Crafts", phone: "+919876543210", country: "IN" });
    expect(await screen.findByText("You're all set!")).toBeTruthy();
  });
});
