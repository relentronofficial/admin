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
import { detailErrors, trimDetails, type HomeDetails, type HomeProfile } from "./homeProfile";
import { MemberCard } from "./MemberCard";

type Step = "phone" | "code" | "details";
const OTHER_CITY = "__other__";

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

export function HomeSignIn({ initial, onDone }: { initial: HomeDetails; onDone: (p: HomeProfile) => void }) {
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState<PhoneValue>(DEFAULT_PHONE);
  const [code, setCode] = useState("");
  const [details, setDetails] = useState<HomeDetails>(initial);
  const [typedCity, setTypedCity] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const formRef = useRef<HTMLFormElement | null>(null);
  const { states, cities, stateIsText, cityIsText } = useLocationOptions("IN", details.state);

  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>("input:not([disabled])")?.focus();
  }, [step]);

  const set = (patch: Partial<HomeDetails>) => {
    setDetails((d) => ({ ...d, ...patch }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) delete next[k];
      return next;
    });
  };
  const go = (s: Step) => {
    setErrors({});
    setStep(s);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (step === "phone") {
      const message = phoneStatusMessage(phoneStatus(phone));
      if (message) return setErrors({ phone: message });
      setCode("");
      return go("code");
    }
    if (step === "code") {
      if (!/^\d{6}$/.test(code)) return setErrors({ code: "Enter all 6 digits" });
      return go("details");
    }
    const found = detailErrors(details);
    if (Object.keys(found).length) {
      setErrors(found);
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    const e164 = phoneToE164(phone);
    if (!e164) return go("phone");
    onDone({ phone: e164, ...trimDetails(details) });
  };

  const heading = { phone: "Enter your mobile number", code: "Enter your code", details: "Tell us about you" }[step];
  const intro = {
    phone: "One number signs you in or creates your account.",
    code: `We would send a 6-digit code to ${formatPhoneInternational(phone)}. In this preview, any 6 digits work.`,
    details: "Four details, and your tribe card is ready.",
  }[step];
  const label = { phone: "Get code", code: "Continue", details: "Enter TBT" }[step];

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

          <button
            type="submit"
            className="mt-8 w-full min-h-12 rounded-lg px-5 text-[16px] font-bold text-white hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            style={{ background: "var(--color-accent, #c70000)" }}
          >
            {label}
          </button>
          {step !== "phone" && (
            <button
              type="button"
              onClick={() => go("phone")}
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
