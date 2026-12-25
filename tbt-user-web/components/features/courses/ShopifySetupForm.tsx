"use client";

/**
 * Shopify Tech Setup Form — shown in place of the e-commerce course player until
 * the member submits it (the server sends no video URL before that:
 * course.setupFormRequired). Same fields as the old "Shopify Tech Setup Form - TBT":
 * Full Name*, Email for Shopify Management*, Company / Website Name*, Phone*,
 * Address, Street Address, Country, City, State, Postal code.
 *
 * It opens with "Do you have an existing e-commerce website?". Yes → only the
 * website URL and domain name, then submit. No → the fields above.
 */
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight, Building2, Check, Globe2, Link2, Loader2, Mail, MapPin, Phone, ShoppingBag, Store, User, type LucideIcon,
} from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCountryOptions } from "@/components/auth/PhoneInput";
import { useLocationOptions } from "@/lib/hooks/useLocationOptions";
import { ecommerceSetupFormService, type SetupFormBody, type SetupFormFields } from "@/lib/api/services/ecommerceSetupForm.service";

const COPY = {
  eyebrow: "Before you start",
  title: "Shopify Tech Setup Form",
  intro: "Our tech team uses these details to set up your Shopify store. It takes about a minute — then your e-commerce videos unlock.",
  aboutYou: "About you",
  address: "Business address",
  optional: "optional",
  submit: "Submit & start learning",
  submitting: "Submitting…",
  required: (done: number, total: number) => `${done} of ${total} required fields done`,
  question: "Do you have an existing e-commerce website?",
  questionHint: "If you already sell online, just tell us where — we'll take it from there.",
  yes: "Yes, I have one",
  yesSub: "Share the website link",
  no: "No, not yet",
  noSub: "We'll set up Shopify for you",
  answerFirst: "Please choose Yes or No to continue.",
  yourWebsite: "Your website",
  submitSite: "Submit",
  websiteUrl: "Website URL",
  domainName: "Domain name",
  doneTitle: "You're all set!",
  doneText: "Thanks — our team has your details. Your videos are unlocking now.",
  loadError: "We couldn't load the form. Please check your connection and try again.",
  retry: "Try again",
};

type Field = keyof SetupFormFields;
const EMPTY: SetupFormFields = {
  fullName: "", email: "", companyName: "", phone: "", address: "", streetAddress: "",
  country: "IN", city: "", state: "", postalCode: "",
};
const REQUIRED: Field[] = ["fullName", "email", "companyName", "phone"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface SiteFields { websiteUrl: string; domainName: string }
type SiteField = keyof SiteFields;
const HOST_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.[a-z]{2,63}$/i;

/** Host name of a website address the member typed ("mystore.com/shop" → "mystore.com"), or null. */
export function websiteHost(v: string): string | null {
  const t = v.trim();
  if (!t || /\s/.test(t)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return HOST_RE.test(u.hostname) ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** "https://www.MyStore.com/x" → "mystore.com", or null. Same rules as the server. */
export function cleanDomain(v: string): string | null {
  const host = v.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split(/[/?#:]/)[0].replace(/^www\./, "").replace(/\.$/, "");
  return HOST_RE.test(host) ? host : null;
}

export function siteErrors(f: SiteFields): Partial<Record<SiteField, string>> {
  const e: Partial<Record<SiteField, string>> = {};
  if (!f.websiteUrl.trim()) e.websiteUrl = "Please enter your website URL.";
  else if (!websiteHost(f.websiteUrl)) e.websiteUrl = "Please enter a valid website URL, like https://yourstore.com.";
  if (!f.domainName.trim()) e.domainName = "Please enter your domain name.";
  else if (!cleanDomain(f.domainName)) e.domainName = "Please enter a valid domain name, like yourstore.com.";
  return e;
}

/** Same rules as the server (lib/ecommerceSetupForm.ts), so most mistakes show before submitting. */
export function setupFormErrors(f: SetupFormFields): Partial<Record<Field, string>> {
  const e: Partial<Record<Field, string>> = {};
  if (f.fullName.trim().length < 2) e.fullName = "Please enter your full name.";
  if (!f.email.trim()) e.email = "Please enter the email for Shopify management.";
  else if (!EMAIL_RE.test(f.email.trim())) e.email = "Please enter a valid email address.";
  if (!f.companyName.trim()) e.companyName = "Please enter your company or website name.";
  const digits = f.phone.replace(/\D/g, "");
  if (!f.phone.trim()) e.phone = "Please enter your phone number.";
  else if (!/^\+?[\d\s()-]+$/.test(f.phone.trim()) || digits.length < 7 || digits.length > 15) e.phone = "Please enter a valid phone number.";
  if (f.postalCode.trim() && !/^[A-Za-z0-9 -]{3,12}$/.test(f.postalCode.trim())) e.postalCode = "Please enter a valid postal code.";
  return e;
}

const inputStyle = (invalid: boolean): React.CSSProperties => ({
  background: "var(--color-surface-overlay-xs, rgba(127,127,127,0.06))",
  border: `1px solid ${invalid ? "var(--color-alert)" : "var(--color-border-subtle, rgba(127,127,127,0.2))"}`,
  color: "var(--color-text-normal)",
});

export function ShopifySetupForm({ onSubmitted }: { onSubmitted: () => void }) {
  const reduce = useReducedMotion();
  const qc = useQueryClient();
  const state = useQuery({ queryKey: ["user", "ecommerce-setup-form"], queryFn: async () => (await ecommerceSetupFormService.get()).data });
  const [form, setForm] = useState<SetupFormFields>(EMPTY);
  const [site, setSite] = useState<SiteFields>({ websiteUrl: "", domainName: "" });
  /** "Do you have an existing e-commerce website?" — null until answered. */
  const [hasStore, setHasStore] = useState<boolean | null>(null);
  const [touched, setTouched] = useState<Partial<Record<Field | SiteField, boolean>>>({});
  const [triedSubmit, setTriedSubmit] = useState(false);
  const [done, setDone] = useState(false);
  const [seeded, setSeeded] = useState(false);

  // Start from what the member already gave us (profile, or an earlier submission).
  useEffect(() => {
    if (seeded || !state.data) return;
    const src = { ...state.data.prefill, ...(state.data.submission ?? {}) } as Record<string, unknown>;
    setForm((f) => {
      const next = { ...f };
      (Object.keys(EMPTY) as Field[]).forEach((k) => { if (typeof src[k] === "string" && src[k]) next[k] = src[k] as string; });
      return next;
    });
    const url = typeof src.websiteUrl === "string" ? src.websiteUrl : "";
    const domain = typeof src.domainName === "string" ? src.domainName : "";
    setSite({ websiteUrl: url, domainName: domain || (url ? cleanDomain(websiteHost(url) ?? "") ?? "" : "") });
    // An earlier submission keeps its answer; one from before the question used the long form.
    const sub = state.data.submission;
    if (sub) setHasStore(sub.hasExistingStore === true);
    setSeeded(true);
  }, [state.data, seeded]);

  const errors = useMemo(() => setupFormErrors(form), [form]);
  const sErrors = useMemo(() => siteErrors(site), [site]);
  const requiredTotal = hasStore ? 2 : 4;
  const requiredDone = hasStore
    ? (["websiteUrl", "domainName"] as SiteField[]).filter((k) => !sErrors[k]).length
    : REQUIRED.filter((k) => !errors[k] && form[k].trim()).length;
  const countries = useCountryOptions();
  const { states, cities, stateIsText, cityIsText } = useLocationOptions(form.country || "IN", form.state);

  const submit = useMutation({
    mutationFn: (body: SetupFormBody) => ecommerceSetupFormService.submit(body),
    onSuccess: () => {
      setDone(true);
      void qc.invalidateQueries({ queryKey: ["user", "ecommerce-setup-form"] });
      // Let the success animation play, then reload the course (videos now included).
      window.setTimeout(onSubmitted, reduce ? 300 : 1400);
    },
  });

  const set = (k: Field, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const showError = (k: Field) => (touched[k] || triedSubmit) ? errors[k] : undefined;
  const showSiteError = (k: SiteField) => (touched[k] || triedSubmit) ? sErrors[k] : undefined;

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasStore === null) {
      setTriedSubmit(true);
      document.getElementById("ssf-store-yes")?.focus();
      return;
    }
    setTriedSubmit(true);
    if (hasStore) {
      if (Object.keys(sErrors).length) {
        document.getElementById(`ssf-${sErrors.websiteUrl ? "websiteUrl" : "domainName"}`)?.focus();
        return;
      }
      submit.mutate({ hasExistingStore: true, websiteUrl: site.websiteUrl.trim(), domainName: cleanDomain(site.domainName) ?? site.domainName.trim() });
      return;
    }
    if (Object.keys(errors).length) {
      const first = (Object.keys(EMPTY) as Field[]).find((k) => errors[k]);
      if (first) document.getElementById(`ssf-${first}`)?.focus();
      return;
    }
    submit.mutate({ ...form, email: form.email.trim().toLowerCase(), hasExistingStore: false });
  };

  const choose = (v: boolean) => {
    setHasStore(v);
    setTriedSubmit(false);
  };

  const container = {
    hidden: {},
    show: { transition: { staggerChildren: reduce ? 0 : 0.045, delayChildren: reduce ? 0 : 0.08 } },
  };
  const item = {
    hidden: reduce ? { opacity: 0 } : { opacity: 0, y: 14 },
    show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.22, 1, 0.36, 1] as const } },
  };

  const renderInput = (k: Field, label: string, Icon: LucideIcon, opts: { type?: string; placeholder?: string; autoComplete?: string; required?: boolean; inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"] } = {}) => {
    const err = showError(k);
    return (
      <motion.div variants={item} className="min-w-0">
        <label htmlFor={`ssf-${k}`} className="block text-[13px] font-semibold mb-1.5" style={{ color: "var(--color-text-normal)" }}>
          {label}
          {opts.required ? <span style={{ color: "var(--color-accent)" }}> *</span>
            : <span className="font-normal" style={{ color: "var(--color-text-subtle)" }}> ({COPY.optional})</span>}
        </label>
        <div className="relative group">
          <Icon size={16} aria-hidden className="absolute left-3.5 top-1/2 -translate-y-1/2 transition-colors pointer-events-none"
            style={{ color: err ? "var(--color-alert)" : "var(--color-text-subtle)" }} />
          <input
            id={`ssf-${k}`}
            type={opts.type ?? "text"}
            inputMode={opts.inputMode}
            autoComplete={opts.autoComplete}
            placeholder={opts.placeholder}
            value={form[k]}
            onChange={(e) => set(k, e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, [k]: true }))}
            aria-invalid={!!err}
            aria-required={opts.required}
            aria-describedby={err ? `ssf-${k}-err` : undefined}
            className="w-full h-12 rounded-xl pl-10 pr-4 text-[15px] outline-none transition-all duration-200 focus:ring-4 focus:ring-[color-mix(in_srgb,var(--color-accent)_18%,transparent)] focus:border-[var(--color-accent)]"
            style={inputStyle(!!err)}
          />
        </div>
        <AnimatePresence initial={false}>
          {err && (
            <motion.p
              id={`ssf-${k}-err`}
              role="alert"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="mt-1.5 text-[12.5px]"
              style={{ color: "var(--color-alert)" }}
            >
              {err}
            </motion.p>
          )}
        </AnimatePresence>
      </motion.div>
    );
  };

  const renderSiteInput = (k: SiteField, label: string, Icon: LucideIcon, opts: { type?: string; placeholder?: string; autoComplete?: string; inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"] } = {}) => {
    const err = showSiteError(k);
    return (
      <motion.div variants={item} className="min-w-0">
        <label htmlFor={`ssf-${k}`} className="block text-[13px] font-semibold mb-1.5" style={{ color: "var(--color-text-normal)" }}>
          {label}<span style={{ color: "var(--color-accent)" }}> *</span>
        </label>
        <div className="relative">
          <Icon size={16} aria-hidden className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: err ? "var(--color-alert)" : "var(--color-text-subtle)" }} />
          <input
            id={`ssf-${k}`}
            type={opts.type ?? "text"}
            inputMode={opts.inputMode}
            autoComplete={opts.autoComplete}
            autoCapitalize="none"
            spellCheck={false}
            placeholder={opts.placeholder}
            value={site[k]}
            onChange={(e) => setSite((s) => ({ ...s, [k]: e.target.value }))}
            onBlur={() => {
              setTouched((t) => ({ ...t, [k]: true }));
              // Fill the domain from the website address if it is still empty.
              if (k === "websiteUrl" && !site.domainName.trim()) {
                const d = cleanDomain(websiteHost(site.websiteUrl) ?? "");
                if (d) setSite((s) => ({ ...s, domainName: d }));
              }
            }}
            aria-invalid={!!err}
            aria-required
            aria-describedby={err ? `ssf-${k}-err` : undefined}
            className="w-full h-12 rounded-xl pl-10 pr-4 text-[15px] outline-none transition-all duration-200 focus:ring-4 focus:ring-[color-mix(in_srgb,var(--color-accent)_18%,transparent)] focus:border-[var(--color-accent)]"
            style={inputStyle(!!err)}
          />
        </div>
        {err && <p id={`ssf-${k}-err`} role="alert" className="mt-1.5 text-[12.5px]" style={{ color: "var(--color-alert)" }}>{err}</p>}
      </motion.div>
    );
  };

  const selectCls = "w-full h-12 rounded-xl pl-10 pr-4 text-[15px] outline-none appearance-none transition-all duration-200 focus:ring-4 focus:ring-[color-mix(in_srgb,var(--color-accent)_18%,transparent)] focus:border-[var(--color-accent)]";

  const renderChoice = (k: "state" | "city", label: string, options: string[], asText: boolean) => (
    <motion.div variants={item} className="min-w-0">
      <label htmlFor={`ssf-${k}`} className="block text-[13px] font-semibold mb-1.5" style={{ color: "var(--color-text-normal)" }}>
        {label}<span className="font-normal" style={{ color: "var(--color-text-subtle)" }}> ({COPY.optional})</span>
      </label>
      <div className="relative">
        <MapPin size={16} aria-hidden className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: "var(--color-text-subtle)" }} />
        {asText || options.length === 0 ? (
          <input id={`ssf-${k}`} value={form[k]} onChange={(e) => set(k, e.target.value)} placeholder={label}
            autoComplete={k === "state" ? "address-level1" : "address-level2"} className={selectCls} style={inputStyle(false)} />
        ) : (
          <select id={`ssf-${k}`} value={form[k]} className={selectCls} style={inputStyle(false)}
            onChange={(e) => { set(k, e.target.value); if (k === "state") set("city", ""); }}>
            <option value="">{`Select ${label.toLowerCase()}`}</option>
            {form[k] && !options.includes(form[k]) && <option value={form[k]}>{form[k]}</option>}
            {options.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        )}
      </div>
    </motion.div>
  );

  if (state.isLoading) {
    return (
      <div className="w-full max-w-2xl mx-auto py-16 flex justify-center">
        <Loader2 className="animate-spin" size={22} style={{ color: "var(--color-accent)" }} />
      </div>
    );
  }
  if (state.isError) {
    return (
      <div className="w-full max-w-2xl mx-auto py-16 text-center space-y-3">
        <p className="text-sm" style={{ color: "var(--color-text-secondary)" }}>{COPY.loadError}</p>
        <button type="button" onClick={() => state.refetch()} className="px-4 h-10 rounded-xl text-sm font-semibold text-white" style={{ background: "var(--color-accent)" }}>{COPY.retry}</button>
      </div>
    );
  }

  return (
    <div className="w-full max-w-2xl mx-auto px-1 py-6 sm:py-10">
      <AnimatePresence mode="wait">
        {done ? (
          <motion.div
            key="done"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="rounded-3xl p-10 text-center"
            style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle, rgba(127,127,127,0.2))" }}
            role="status"
          >
            <motion.div
              initial={reduce ? false : { scale: 0, rotate: -30 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: "spring", stiffness: 260, damping: 16, delay: 0.1 }}
              className="mx-auto w-16 h-16 rounded-full flex items-center justify-center"
              style={{ background: "color-mix(in srgb, var(--color-success) 16%, transparent)" }}
            >
              <Check size={30} strokeWidth={3} style={{ color: "var(--color-success)" }} />
            </motion.div>
            <h2 className="mt-5 text-2xl font-extrabold" style={{ color: "var(--color-text-normal)" }}>{COPY.doneTitle}</h2>
            <p className="mt-2 text-sm" style={{ color: "var(--color-text-secondary)" }}>{COPY.doneText}</p>
          </motion.div>
        ) : (
          <motion.form
            key="form"
            noValidate
            onSubmit={onSubmit}
            variants={container}
            initial="hidden"
            animate="show"
            exit={{ opacity: 0, y: reduce ? 0 : -8 }}
            className="rounded-3xl overflow-hidden"
            style={{ background: "var(--color-bg-surface)", border: "1px solid var(--color-border-subtle, rgba(127,127,127,0.2))", boxShadow: "0 20px 60px -30px rgba(0,0,0,0.45)" }}
            aria-labelledby="ssf-title"
          >
            {/* Header */}
            <div className="relative px-6 sm:px-8 pt-7 pb-6 overflow-hidden"
              style={{ background: "linear-gradient(135deg, color-mix(in srgb, var(--color-accent) 16%, transparent), transparent 70%)" }}>
              <motion.div aria-hidden className="absolute -right-10 -top-10 w-40 h-40 rounded-full blur-2xl"
                style={{ background: "color-mix(in srgb, var(--color-accent) 22%, transparent)" }}
                animate={reduce ? undefined : { scale: [1, 1.12, 1], opacity: [0.7, 1, 0.7] }}
                transition={{ duration: 6, repeat: Infinity, ease: "easeInOut" }} />
              <motion.div variants={item} className="relative flex items-center gap-3">
                <span className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--color-accent)" }}>
                  <ShoppingBag size={20} className="text-white" aria-hidden />
                </span>
                <span className="text-[11px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--color-accent)" }}>{COPY.eyebrow}</span>
              </motion.div>
              <motion.h1 variants={item} id="ssf-title" className="relative mt-4 text-[26px] sm:text-[30px] leading-tight font-extrabold" style={{ color: "var(--color-text-normal)" }}>
                {COPY.title}
              </motion.h1>
              <motion.p variants={item} className="relative mt-2 text-[14.5px] leading-relaxed max-w-[52ch]" style={{ color: "var(--color-text-secondary)" }}>
                {COPY.intro}
              </motion.p>
              {/* Required-fields progress (once the first question is answered) */}
              {hasStore !== null && <motion.div variants={item} initial="hidden" animate="show" className="relative mt-5">
                <div className="flex items-center justify-between text-[12px] font-semibold mb-1.5" style={{ color: "var(--color-text-subtle)" }}>
                  <span aria-live="polite">{COPY.required(requiredDone, requiredTotal)}</span>
                  <span>{Math.round((requiredDone / requiredTotal) * 100)}%</span>
                </div>
                <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "color-mix(in srgb, var(--color-text-subtle) 18%, transparent)" }}>
                  <motion.div className="h-full rounded-full" style={{ background: "var(--color-accent)" }}
                    initial={false} animate={{ width: `${(requiredDone / requiredTotal) * 100}%` }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
                </div>
              </motion.div>}
            </div>

            <div className="px-6 sm:px-8 py-7 space-y-8">
              {/* First question: an existing website skips the Shopify setup fields. */}
              <fieldset className="space-y-3">
                <motion.legend variants={item} className="text-[17px] font-bold mb-1" style={{ color: "var(--color-text-normal)" }}>
                  {COPY.question}<span style={{ color: "var(--color-accent)" }}> *</span>
                </motion.legend>
                <motion.p variants={item} className="text-[13.5px]" style={{ color: "var(--color-text-secondary)" }}>{COPY.questionHint}</motion.p>
                <motion.div variants={item} role="radiogroup" aria-label={COPY.question} className="grid sm:grid-cols-2 gap-3">
                  {([
                    { v: true, id: "ssf-store-yes", label: COPY.yes, sub: COPY.yesSub, Icon: Store },
                    { v: false, id: "ssf-store-no", label: COPY.no, sub: COPY.noSub, Icon: ShoppingBag },
                  ] as const).map(({ v, id, label, sub, Icon }) => {
                    const selected = hasStore === v;
                    return (
                      <button
                        key={id}
                        id={id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => choose(v)}
                        className="flex items-center gap-3 rounded-2xl px-4 py-3.5 text-left transition-all duration-200 focus:outline-none focus-visible:ring-4 focus-visible:ring-[color-mix(in_srgb,var(--color-accent)_25%,transparent)]"
                        style={{
                          background: selected ? "color-mix(in srgb, var(--color-accent) 12%, transparent)" : "var(--color-surface-overlay-xs, rgba(127,127,127,0.06))",
                          border: `1.5px solid ${selected ? "var(--color-accent)" : "var(--color-border-subtle, rgba(127,127,127,0.2))"}`,
                        }}
                      >
                        <span className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                          style={{ background: selected ? "var(--color-accent)" : "color-mix(in srgb, var(--color-text-subtle) 14%, transparent)" }}>
                          <Icon size={18} aria-hidden style={{ color: selected ? "#ffffff" : "var(--color-text-secondary)" }} />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[15px] font-semibold" style={{ color: "var(--color-text-normal)" }}>{label}</span>
                          <span className="block text-[12.5px]" style={{ color: "var(--color-text-subtle)" }}>{sub}</span>
                        </span>
                        {selected && <Check size={18} className="ml-auto shrink-0" aria-hidden style={{ color: "var(--color-accent)" }} />}
                      </button>
                    );
                  })}
                </motion.div>
                {triedSubmit && hasStore === null && (
                  <p role="alert" className="text-[12.5px]" style={{ color: "var(--color-alert)" }}>{COPY.answerFirst}</p>
                )}
              </fieldset>

              {hasStore === true && (
              <motion.fieldset key="site" variants={container} initial="hidden" animate="show" className="space-y-4">
                <motion.legend variants={item} className="text-[12px] font-bold uppercase tracking-[0.16em] mb-1" style={{ color: "var(--color-text-subtle)" }}>{COPY.yourWebsite}</motion.legend>
                {renderSiteInput("websiteUrl", COPY.websiteUrl, Link2, { placeholder: "https://yourstore.com", type: "url", inputMode: "url", autoComplete: "url" })}
                {renderSiteInput("domainName", COPY.domainName, Globe2, { placeholder: "yourstore.com", inputMode: "url" })}
              </motion.fieldset>
              )}

              {hasStore === false && (<>
              <motion.fieldset key="about" variants={container} initial="hidden" animate="show" className="space-y-4">
                <motion.legend variants={item} className="text-[12px] font-bold uppercase tracking-[0.16em] mb-1" style={{ color: "var(--color-text-subtle)" }}>{COPY.aboutYou}</motion.legend>
                {renderInput("fullName", "Full Name", User, { required: true, autoComplete: "name", placeholder: "Your full name" })}
                {renderInput("email", "Email for Shopify Management", Mail, { required: true, type: "email", autoComplete: "email", inputMode: "email", placeholder: "you@yourbusiness.com" })}
                <div className="grid sm:grid-cols-2 gap-4">
                  {renderInput("companyName", "Company / Website Name", Building2, { required: true, autoComplete: "organization", placeholder: "e.g. Priya Crafts" })}
                  {renderInput("phone", "Phone", Phone, { required: true, type: "tel", autoComplete: "tel", inputMode: "tel", placeholder: "+91 98765 43210" })}
                </div>
              </motion.fieldset>

              <motion.fieldset variants={container} initial="hidden" animate="show" className="space-y-4">
                <motion.legend variants={item} className="text-[12px] font-bold uppercase tracking-[0.16em] mb-1" style={{ color: "var(--color-text-subtle)" }}>{COPY.address}</motion.legend>
                {renderInput("address", "Address", MapPin, { autoComplete: "address-line1", placeholder: "Area, landmark" })}
                {renderInput("streetAddress", "Street Address", MapPin, { autoComplete: "street-address", placeholder: "Door no., street" })}
                <div className="grid sm:grid-cols-2 gap-4">
                  <motion.div variants={item} className="min-w-0">
                    <label htmlFor="ssf-country" className="block text-[13px] font-semibold mb-1.5" style={{ color: "var(--color-text-normal)" }}>
                      Country<span className="font-normal" style={{ color: "var(--color-text-subtle)" }}> ({COPY.optional})</span>
                    </label>
                    <div className="relative">
                      <Globe2 size={16} aria-hidden className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: "var(--color-text-subtle)" }} />
                      <select id="ssf-country" value={form.country} autoComplete="country" className={selectCls} style={inputStyle(false)}
                        onChange={(e) => setForm((f) => ({ ...f, country: e.target.value, state: "", city: "" }))}>
                        <option value="">Select country</option>
                        {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                      </select>
                    </div>
                  </motion.div>
                  {renderChoice("state", "State", states.map((s) => s.name), stateIsText || !form.country)}
                  {renderChoice("city", "City", cities, cityIsText || !form.state)}
                  {renderInput("postalCode", "Postal code", MapPin, { autoComplete: "postal-code", inputMode: "numeric", placeholder: "625001" })}
                </div>
              </motion.fieldset>
              </>)}

              <AnimatePresence>
                {submit.isError && (
                  <motion.p role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                    className="text-sm rounded-xl px-4 py-3"
                    style={{ color: "var(--color-alert)", background: "color-mix(in srgb, var(--color-alert) 10%, transparent)" }}>
                    {(submit.error as Error)?.message || "Something went wrong. Please try again."}
                  </motion.p>
                )}
              </AnimatePresence>

              {hasStore !== null && <motion.div variants={item} initial="hidden" animate="show">
                <motion.button
                  type="submit"
                  disabled={submit.isPending}
                  whileHover={reduce || submit.isPending ? undefined : { y: -1 }}
                  whileTap={reduce || submit.isPending ? undefined : { scale: 0.985 }}
                  className="group w-full h-13 min-h-[52px] rounded-2xl text-[15.5px] font-bold text-white flex items-center justify-center gap-2 disabled:opacity-70 transition-shadow focus:outline-none focus-visible:ring-4 focus-visible:ring-[color-mix(in_srgb,var(--color-accent)_30%,transparent)]"
                  style={{ background: "var(--color-accent)", boxShadow: "0 12px 30px -12px color-mix(in srgb, var(--color-accent) 70%, transparent)" }}
                >
                  {submit.isPending
                    ? <><Loader2 size={18} className="animate-spin" /> {COPY.submitting}</>
                    : <>{hasStore ? COPY.submitSite : COPY.submit} <ArrowRight size={18} className="transition-transform group-hover:translate-x-0.5" /></>}
                </motion.button>
              </motion.div>}
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  );
}
