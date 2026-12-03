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
import { aboutLine, EMPTY_FORM, pageErrors, questions, readUtm, toAnswers, type HomeForm, type Question } from "./homeProfile";
import { MemberCard } from "./MemberCard";

type Step = "phone" | "code" | "about" | "more";
const OTHER_CITY = "__other__";
const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const RESEND_SECONDS = 60;

const FIELD =
  "w-full h-12 rounded-lg border bg-white/[0.06] px-4 text-[16px] text-white placeholder-white/50 outline-none focus:border-white/70 disabled:opacity-50";

const TEXTAREA =
  "w-full min-h-28 rounded-lg border bg-white/[0.06] px-4 py-3 text-[16px] text-white placeholder-white/50 outline-none focus:border-white/70";

interface FieldA11y {
  id: string;
  "aria-invalid": boolean;
  "aria-describedby"?: string;
  className: string;
}

function Field({
  label,
  error,
  required,
  children,
}: {
  label: string;
  error?: string;
  required?: boolean;
  children: (a: FieldA11y) => React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-[14px] font-bold mb-2">
        {label}
        {required && (
          <span aria-hidden className="text-red-300">
            {" *"}
          </span>
        )}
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
  /** Signed in already, with the questions still to answer. */
  known: HomePerson | null;
  onPerson: (p: HomePerson) => void;
  onSignOut: () => Promise<void>;
}

export function HomeSignIn({ known, onPerson, onSignOut }: Props) {
  const [beforeSignIn, setStep] = useState<"phone" | "code">("phone");
  const [page, setPage] = useState<1 | 2>(1);
  const step: Step = known ? (page === 1 ? "about" : "more") : beforeSignIn;
  const [phone, setPhone] = useState<PhoneValue>(DEFAULT_PHONE);
  const [code, setCode] = useState("");
  const [form, setForm] = useState<HomeForm>({ ...EMPTY_FORM, ...known?.details });
  const [typedCity, setTypedCity] = useState(false);
  const { states, cities, stateIsText, cityIsText } = useLocationOptions("IN", form.state);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ phone: string; at: number } | null>(null);
  const [now, setNow] = useState(0);
  const formRef = useRef<HTMLFormElement | null>(null);

  // Focus the first field when the step changes; not on page load, where the
  // form sits below the hero and focusing would scroll past it.
  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    formRef.current?.querySelector<HTMLElement>("input, select, textarea")?.focus();
  }, [step]);

  // A state or city we already had may be spelled differently in the lists.
  useEffect(() => {
    if (!states.length || !form.state || states.some((s) => s.name === form.state)) return;
    const match = states.find((s) => sameText(s.name, form.state));
    setForm((d) => (match ? { ...d, state: match.name } : { ...d, state: "", city: "" }));
  }, [states, form.state]);
  useEffect(() => {
    if (typedCity || !cities.length || !form.city || cities.includes(form.city)) return;
    const match = cities.find((c) => sameText(c, form.city));
    if (match) setForm((d) => ({ ...d, city: match }));
    else setTypedCity(true);
  }, [cities, form.city, typedCity]);

  const wait = sent ? Math.max(0, Math.ceil((sent.at + RESEND_SECONDS * 1000 - now) / 1000)) : 0;
  useEffect(() => {
    if (step !== "code" || wait === 0) return;
    const id = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(id);
  }, [step, wait, now]);

  const set = (patch: Partial<HomeForm>) => {
    setForm((d) => ({ ...d, ...patch }));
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
        setStep("phone"); // where a sign-out from the questions lands
        setPage(1);
        setTypedCity(false);
        setForm({ ...EMPTY_FORM, ...person.details });
        onPerson(person);
      });
    }
    const found = pageErrors(page, form);
    if (Object.keys(found).length) {
      setErrors(found);
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    if (page === 1) {
      setErrors({});
      setPage(2);
      return window.scrollTo(0, 0);
    }
    const { details, survey } = toAnswers(form);
    void run(async () => onPerson(await homeService.saveProfile({ ...details, survey, utm: readUtm() })));
  };

  const locationField = (q: Question, a: FieldA11y) => {
    if (q.location === "state") {
      return stateIsText ? (
        <input {...a} value={form.state} maxLength={100} autoComplete="address-level1" onChange={(e) => set({ state: e.target.value })} />
      ) : (
        <select
          {...a}
          value={form.state}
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
      );
    }
    return cityIsText || typedCity ? (
      <input
        {...a}
        value={form.city}
        maxLength={100}
        autoComplete="address-level2"
        placeholder="Type your city"
        onChange={(e) => set({ city: e.target.value })}
      />
    ) : (
      <select
        {...a}
        value={form.city}
        disabled={!form.state}
        onChange={(e) => {
          if (e.target.value === OTHER_CITY) {
            setTypedCity(true);
            set({ city: "" });
          } else set({ city: e.target.value });
        }}
      >
        <option value="" className="bg-[#111]">
          {form.state ? "Choose city" : "Choose state first"}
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
    );
  };

  const ask = (q: Question) => (
    <Field key={q.key} label={q.label} error={errors[q.key]} required={q.required}>
      {(a) =>
        q.location ? (
          locationField(q, a)
        ) : q.options ? (
          <select {...a} value={form[q.key]} onChange={(e) => set({ [q.key]: e.target.value })}>
            <option value="" className="bg-[#111]">
              Choose one
            </option>
            {q.options.map((o) => (
              <option key={o} value={o} className="bg-[#111]">
                {o}
              </option>
            ))}
          </select>
        ) : q.long ? (
          <textarea
            id={a.id}
            aria-invalid={a["aria-invalid"]}
            aria-describedby={a["aria-describedby"]}
            className={`${TEXTAREA} ${errors[q.key] ? "border-red-400" : "border-white/20"}`}
            value={form[q.key]}
            maxLength={1000}
            onChange={(e) => set({ [q.key]: e.target.value })}
          />
        ) : (
          <input
            {...a}
            type={q.type ?? "text"}
            value={form[q.key]}
            maxLength={q.type === "email" ? 200 : 100}
            autoComplete={q.autoComplete}
            placeholder={q.placeholder}
            onChange={(e) => set({ [q.key]: e.target.value })}
          />
        )
      }
    </Field>
  );

  const heading = {
    phone: "Login with your mobile number",
    code: "Enter your code",
    about: "Help Us To Understand You Better",
    more: "A little more about you",
  }[step];
  const intro = {
    phone: "We will send you a 6-digit code on WhatsApp or SMS. Members get Home, Mentorship and Courses.",
    code: `We sent a 6-digit code to ${formatPhoneInternational(phone)}.`,
    about: "Page 1 of 2. Your WhatsApp number is the one you signed in with.",
    more: "Page 2 of 2.",
  }[step];
  const label = busy
    ? { phone: "Sending…", code: "Checking…", about: "Next", more: "Saving…" }[step]
    : { phone: "Get code", code: "Continue", about: "Next", more: "Enter TBT" }[step];
  const asking = step === "about" || step === "more";

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-10 lg:py-14">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-20 items-center">
        <div className={`flex-col gap-8 lg:flex min-w-0 ${asking ? "flex" : "hidden"}`}>
          <p className="hidden lg:block text-[44px] leading-[1.1] font-black text-balance">Your business has a tribe.</p>
          <MemberCard name={form.fullName} line={aboutLine(form)} place={[form.city, form.state].filter(Boolean).join(", ")} />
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

          {asking && <div className="grid gap-5">{questions(page, form).map(ask)}</div>}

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
          {step === "more" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setErrors({});
                setPage(1);
              }}
              className="mt-3 mr-6 min-h-11 text-[14px] text-white/75 underline underline-offset-4 hover:text-white"
            >
              Back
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
    </div>
  );
}
