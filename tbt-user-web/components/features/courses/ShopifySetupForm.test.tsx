import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ShopifySetupForm, setupFormErrors, siteErrors, cleanDomain, websiteHost } from "./ShopifySetupForm";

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

describe("siteErrors / cleanDomain", () => {
  it("needs a real website URL and domain", () => {
    expect(Object.keys(siteErrors({ websiteUrl: "", domainName: "" })).sort()).toEqual(["domainName", "websiteUrl"]);
    expect(Object.keys(siteErrors({ websiteUrl: "not a site", domainName: "localhost" })).sort()).toEqual(["domainName", "websiteUrl"]);
    expect(siteErrors({ websiteUrl: "mystore.com/shop", domainName: "mystore.com" })).toEqual({});
  });
  it("cleans a domain the way the server does", () => {
    expect(cleanDomain("https://www.MyStore.com/x")).toBe("mystore.com");
    expect(websiteHost("javascript:alert(1)")).toBeNull();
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
    // The first question decides which fields appear.
    expect(screen.queryByLabelText(/Full Name/)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /No, not yet/ }));
    await waitFor(() => expect((screen.getByLabelText(/Full Name/) as HTMLInputElement).value).toBe("Priya Kumar"));
    fireEvent.click(screen.getByRole("button", { name: /Submit & start learning/ }));
    expect(await screen.findByText("Please enter your company or website name.")).toBeTruthy();
    expect(svc.submit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Company \/ Website Name/), { target: { value: "Priya Crafts" } });
    fireEvent.click(screen.getByRole("button", { name: /Submit & start learning/ }));
    await waitFor(() => expect(svc.submit).toHaveBeenCalled());
    expect(svc.submit.mock.calls[0][0]).toMatchObject({ hasExistingStore: false, fullName: "Priya Kumar", email: "priya@x.co", companyName: "Priya Crafts", phone: "+919876543210", country: "IN" });
    expect(await screen.findByText("You're all set!")).toBeTruthy();
  });

  it("Yes: asks only for the website URL and domain, then submits", async () => {
    svc.get.mockResolvedValue({ data: { submission: null, prefill: { fullName: "Priya Kumar", websiteUrl: null } } });
    svc.submit.mockReset().mockResolvedValue({ data: {} });
    const onSubmitted = renderForm();
    await screen.findByText("Shopify Tech Setup Form");
    // No submit button until the question is answered.
    expect(screen.queryByRole("button", { name: /^Submit/ })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Yes, I have one/ }));
    expect(screen.queryByLabelText(/Full Name/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Submit/ }));
    expect(await screen.findByText("Please enter your website URL.")).toBeTruthy();
    const url = screen.getByLabelText(/Website URL/);
    fireEvent.change(url, { target: { value: "www.PriyaCrafts.in/shop" } });
    fireEvent.blur(url);
    await waitFor(() => expect((screen.getByLabelText(/Domain name/) as HTMLInputElement).value).toBe("priyacrafts.in"));
    fireEvent.click(screen.getByRole("button", { name: /^Submit/ }));
    await waitFor(() => expect(svc.submit).toHaveBeenCalled());
    expect(svc.submit.mock.calls[0][0]).toEqual({ hasExistingStore: true, websiteUrl: "www.PriyaCrafts.in/shop", domainName: "priyacrafts.in" });
    expect(await screen.findByText("You're all set!")).toBeTruthy();
    await waitFor(() => expect(onSubmitted).toHaveBeenCalled(), { timeout: 3000 });
  });

  it("an earlier long-form submission opens on No with its fields", async () => {
    svc.get.mockResolvedValue({ data: { submission: { hasExistingStore: null, fullName: "Old Name", companyName: "Old Co" }, prefill: {} } });
    renderForm();
    await waitFor(() => expect((screen.getByLabelText(/Full Name/) as HTMLInputElement).value).toBe("Old Name"));
    expect(screen.getByRole("radio", { name: /No, not yet/ }).getAttribute("aria-checked")).toBe("true");
  });
});
