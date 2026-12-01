"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  DEFAULT_PHONE,
  formatPhoneInternational,
  PhoneInput,
  phoneStatus,
  phoneStatusMessage,
  phoneToE164,
  type PhoneValue,
} from "@/components/auth/PhoneInput";
import { useLocationOptions } from "@/lib/hooks/useLocationOptions";
import { homeService, type HomePerson } from "@/lib/api/services/home.service";
import { detailErrors, EMPTY_DETAILS, trimDetails, type HomeDetails } from "./homeProfile";
import { MemberCard } from "./MemberCard";

type Step = "phone" | "code" | "details";
const OTHER_CITY = "__other__";
const RESEND_SECONDS = 60;

const FIELD =
  "w-full h-12 rounded-lg border bg-white/[0.06] px-4 text-[16px] text-white placeholder-white/50 outline-none focus:border-white/70 disabled:opacity-50";

interface FieldA11y {
  id: string;
  "aria-invalid": boolean;
  "aria-describedby"?: string;
  className: string;
}

function Field({ label, error, children }: { label: string; error?: string; children: (a: FieldA11y) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-[14px] font-bold mb-2">
        {label}
      </label>
      {children({
        id,
        "aria-invalid": !!error,
        "aria-describedby": error ? `${id}-e` : undefined,
        className: `${FIELD} ${error ? "border-red-400" : "border-white/20"}`,
      })}
      {error && (
        <p id={`${id}-e`} className="mt-1.5 text-[13px] text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

interface Props {
  /** Signed in already, with some details still missing. */
  known: HomePerson | null;
  onPerson: (p: HomePerson) => void;
  onSignOut: () => Promise<void>;
}

const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function HomeSignIn({ known, onPerson, onSignOut }: Props) {
  const [beforeSignIn, setStep] = useState<"phone" | "code">("phone");
  const step: Step = known ? "details" : beforeSignIn;
  const [phone, setPhone] = useState<PhoneValue>(DEFAULT_PHONE);
  const [code, setCode] = useState("");
  const [details, setDetails] = useState<HomeDetails>({ ...EMPTY_DETAILS, ...known?.details });
  const [typedCity, setTypedCity] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ phone: string; at: number } | null>(null);
  const [now, setNow] = useState(0);
  const formRef = useRef<HTMLFormElement | null>(null);
  const { states, cities, stateIsText, cityIsText } = useLocationOptions("IN", details.state);

  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("input:not([disabled])")?.focus();
  }, [step]);

  // Details we already had may hold a place our lists spell differently.
  useEffect(() => {
    if (!states.length || !details.state || states.some((s) => s.name === details.state)) return;
    const match = states.find((s) => sameText(s.name, details.state));
    setDetails((d) => (match ? { ...d, state: match.name } : { ...d, state: "", city: "" }));
  }, [states, details.state]);
  useEffect(() => {
    if (typedCity || !cities.length || !details.city || cities.includes(details.city)) return;
    const match = cities.find((c) => sameText(c, details.city));
    if (match) setDetails((d) => ({ ...d, city: match }));
    else setTypedCity(true);
  }, [cities, details.city, typedCity]);

  const wait = sent ? Math.max(0, Math.ceil((sent.at + RESEND_SECONDS * 1000 - now) / 1000)) : 0;
  useEffect(() => {
    if (step !== "code" || wait === 0) return;
    const id = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(id);
  }, [step, wait, now]);

  const set = (patch: Partial<HomeDetails>) => {
    setDetails((d) => ({ ...d, ...patch }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) delete next[k];
      return next;
    });
  };
  const go = (s: "phone" | "code") => {
    setErrors({});
    setStep(s);
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setErrors({});
    try {
      await action();
    } catch (err) {
      setErrors({ form: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const sendCode = (e164: string) =>
    run(async () => {
      await homeService.sendCode(e164);
      const at = Date.now();
      setSent({ phone: e164, at });
      setNow(at);
      setCode("");
      setStep("code");
    });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const e164 = phoneToE164(phone);
    if (step === "phone") {
      const message = phoneStatusMessage(phoneStatus(phone));
      if (message) return setErrors({ phone: message });
      if (!e164) return setErrors({ phone: "Please enter a valid phone number." });
      // The code just sent to this number is still good: no need for another.
      if (sent?.phone === e164 && Date.now() < sent.at + RESEND_SECONDS * 1000) {
        setNow(Date.now());
        return go("code");
      }
      return void sendCode(e164);
    }
    if (step === "code") {
      if (!/^\d{6}$/.test(code)) return setErrors({ code: "Enter all 6 digits" });
      if (!sent) return go("phone");
      return void run(async () => {
        const person = await homeService.verify(sent.phone, code);
        setSent(null);
        setStep("phone"); // where a sign-out from the details step lands
        setTypedCity(false);
        setDetails({ ...EMPTY_DETAILS, ...person.details });
        onPerson(person);
      });
    }
    const found = detailErrors(details);
    if (Object.keys(found).length) {
      setErrors(found);
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    void run(async () => onPerson(await homeService.saveProfile(trimDetails(details))));
  };

  const heading = { phone: "Enter your mobile number", code: "Enter your code", details: "Tell us about you" }[step];
  const intro = {
    phone: "We will send you a 6-digit code on WhatsApp or SMS.",
    code: `We sent a 6-digit code to ${formatPhoneInternational(phone)}.`,
    details: "Fill in these four, and your tribe card is ready.",
  }[step];
  const label = busy
    ? { phone: "Sending…", code: "Checking…", details: "Saving…" }[step]
    : { phone: "Get code", code: "Continue", details: "Enter TBT" }[step];

  return (
    <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8 lg:py-14">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/tbt_logo.png" alt="Tamil Business Tribe" className="h-11 w-auto" />
      <div className="mt-10 lg:mt-20 grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-20 items-center">
        <div className={`flex-col gap-8 lg:flex min-w-0 ${step === "details" ? "flex" : "hidden"}`}>
          <p className="hidden lg:block text-[44px] leading-[1.1] font-black text-balance">Your business has a tribe.</p>
          <MemberCard details={details} />
        </div>

        <form ref={formRef} onSubmit={submit} noValidate className="w-full max-w-[440px] lg:justify-self-end">
          <h1 className="text-[28px] sm:text-[32px] leading-tight font-extrabold text-balance">{heading}</h1>
          <p className="mt-3 mb-8 text-[15px] leading-relaxed text-white/75">{intro}</p>

          {step === "phone" && (
            <div>
              <p className="text-[14px] font-bold mb-2" aria-hidden>
                Mobile number
              </p>
              <div
                className={`rounded-lg border bg-white/[0.06] focus-within:border-white/70 [&_input]:!text-[16px] [&_input]:placeholder-white/50 [&_select]:!max-w-[88px] ${errors.phone ? "border-red-400" : "border-white/20"}`}
              >
                <PhoneInput
                  value={phone}
                  onChange={(v) => {
                    setPhone(v);
                    setErrors({});
                  }}
                />
              </div>
              {errors.phone && (
                <p role="alert" className="mt-1.5 text-[13px] text-red-300">
                  {errors.phone}
                </p>
              )}
            </div>
          )}

          {step === "code" && (
            <Field label="6-digit code" error={errors.code}>
              {(a) => (
                <input
                  {...a}
                  value={code}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                    setErrors({});
                  }}
                  className={`${a.className} font-mono !text-[22px] tracking-[0.4em]`}
                />
              )}
            </Field>
          )}

          {step === "details" && (
            <div className="grid gap-5">
              <Field label="Full name" error={errors.fullName}>
                {(a) => (
                  <input {...a} value={details.fullName} maxLength={100} autoComplete="name" onChange={(e) => set({ fullName: e.target.value })} />
                )}
              </Field>
              <Field label="Business name" error={errors.businessName}>
                {(a) => (
                  <input
                    {...a}
                    value={details.businessName}
                    maxLength={100}
                    autoComplete="organization"
                    onChange={(e) => set({ businessName: e.target.value })}
                  />
                )}
              </Field>
              <div className="grid sm:grid-cols-2 gap-5 items-start">
                <Field label="State" error={errors.state}>
                  {(a) =>
                    stateIsText ? (
                      <input {...a} value={details.state} maxLength={100} autoComplete="address-level1" onChange={(e) => set({ state: e.target.value })} />
                    ) : (
                      <select
                        {...a}
                        value={details.state}
                        onChange={(e) => {
                          setTypedCity(false);
                          set({ state: e.target.value, city: "" });
                        }}
                      >
                        <option value="" className="bg-[#111]">
                          Choose state
                        </option>
                        {states.map((s) => (
                          <option key={s.isoCode} value={s.name} className="bg-[#111]">
                            {s.name}
                          </option>
                        ))}
                      </select>
                    )
                  }
                </Field>
                <Field label="City" error={errors.city}>
                  {(a) =>
                    cityIsText || typedCity ? (
                      <input
                        {...a}
                        value={details.city}
                        maxLength={100}
                        autoComplete="address-level2"
                        placeholder="Type your city"
                        onChange={(e) => set({ city: e.target.value })}
                      />
                    ) : (
                      <select
                        {...a}
                        value={details.city}
                        disabled={!details.state}
                        onChange={(e) => {
                          if (e.target.value === OTHER_CITY) {
                            setTypedCity(true);
                            set({ city: "" });
                          } else set({ city: e.target.value });
                        }}
                      >
                        <option value="" className="bg-[#111]">
                          {details.state ? "Choose city" : "Choose state first"}
                        </option>
                        {cities.map((c) => (
                          <option key={c} value={c} className="bg-[#111]">
                            {c}
                          </option>
                        ))}
                        {cities.length > 0 && (
                          <option value={OTHER_CITY} className="bg-[#111]">
                            My city is not listed
                          </option>
                        )}
                      </select>
                    )
                  }
                </Field>
              </div>
            </div>
          )}

          {errors.form && (
            <p role="alert" className="mt-5 text-[14px] text-red-300">
              {errors.form}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="mt-8 w-full min-h-12 rounded-lg px-5 text-[16px] font-bold text-white disabled:opacity-60 hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            style={{ background: "var(--color-accent, #c70000)" }}
          >
            {label}
          </button>
          {step === "code" && (
            <button
              type="button"
              disabled={busy || wait > 0}
              onClick={() => sent && sendCode(sent.phone)}
              className="mt-3 mr-6 min-h-11 text-[14px] text-white/75 underline underline-offset-4 hover:text-white disabled:no-underline disabled:hover:text-white/75"
            >
              {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
            </button>
          )}
          {step !== "phone" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => (known ? void run(onSignOut) : go("phone"))}
              className="mt-3 min-h-11 text-[14px] text-white/75 underline underline-offset-4 hover:text-white"
            >
              Change mobile number
            </button>
          )}
        </form>
      </div>
    </main>
  );
}
