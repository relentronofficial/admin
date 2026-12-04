"use client";

import { useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { Eye, EyeOff, Lock, ArrowRight, Loader2, Phone, User, Mail, Building2, MapPin, MessageSquare, Camera, Globe } from "lucide-react";
import Link from "next/link";
import apiClient from "@/lib/api/client";
import { useLocationOptions } from "@/lib/hooks/useLocationOptions";
import { DEFAULT_PHONE, PhoneInput, useCountryOptions, formatPhoneInternational, phoneStatus, phoneStatusMessage, phoneToE164, type PhoneValue } from "./PhoneInput";

type Step = "form" | "otp";
type FocusedField = "firstName" | "lastName" | "phone" | "email" | "password" | "businessName" | "businessType" | "country" | "city" | "state" | "otp" | null;

const BUSINESS_TYPES = ["Product-based", "Service-based", "Coaching"] as const;

// Profile photo is mandatory at sign-up. Same limits as the server and the
// onboarding wizard: JPG/PNG/WebP/GIF, up to 10 MB.
const PHOTO_REQUIRED_MSG = "Profile photo is required";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const photoFileError = (f: File): string | null =>
  f.size === 0 ? "That file is empty. Please choose a photo."
  : !PHOTO_TYPES.includes(f.type) ? "Please choose a JPG, PNG, WebP or GIF photo."
  : f.size > PHOTO_MAX_BYTES ? "Photo must be 10 MB or smaller."
  : null;

export function SignupScreen() {
  const router = useRouter();

  // Form fields
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState<PhoneValue>(DEFAULT_PHONE);
  // E.164 number the OTP was sent to (from the signup response)
  const [otpPhone, setOtpPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [productServiceType, setProductServiceType] = useState("");
  const [photoUrl, setPhotoUrl] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Every field is required, except what the member says they don't have.
  const [noLastName, setNoLastName] = useState(false);
  const [noBusiness, setNoBusiness] = useState(false);

  // Country follows the phone's country until the member picks one.
  const [country, setCountry] = useState<string>(DEFAULT_PHONE.country);
  const countryPicked = useRef(false);
  const countries = useCountryOptions();
  const { states, cities, stateIsText, cityIsText } = useLocationOptions(country, state);
  const changeCountry = (c: string) => { setCountry(c); setState(""); setCity(""); };
  const changePhone = (v: PhoneValue) => {
    if (!countryPicked.current && v.country !== country) changeCountry(v.country);
    setPhone(v);
    clearError("phone");
  };

  const [showPassword, setShowPassword] = useState(false);

  // OTP step
  const [otp, setOtp] = useState("");
  const [devOtp, setDevOtp] = useState("");

  // UI state
  const [step, setStep] = useState<Step>("form");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement | null>(null);
  const clearError = (...keys: string[]) =>
    setFieldErrors((prev) => (keys.some((k) => prev[k]) ? Object.fromEntries(Object.entries(prev).filter(([k]) => !keys.includes(k))) : prev));
  const [focused, setFocused] = useState<FocusedField>(null);

  const handleSignup = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    if (photoUploading) { setError("Please wait for your photo to finish uploading"); return; }
    // The server applies the same rules (registrationLogic.checkSignupDetails).
    const errs: Record<string, string> = {};
    if (!photoUrl) errs.photo = PHOTO_REQUIRED_MSG;
    if (!firstName.trim()) errs.firstName = "First name is required";
    if (!noLastName && !lastName.trim()) errs.lastName = "Last name is required";
    // Incomplete or invalid numbers never reach the OTP step.
    const e164 = phoneToE164(phone);
    if (!e164) errs.phone = phoneStatusMessage(phoneStatus(phone)) ?? "Enter a valid phone number";
    if (!email.trim()) errs.email = "Email is required";
    else if (!EMAIL_RE.test(email.trim())) errs.email = "Please enter a valid email address";
    if (!noBusiness && !businessName.trim()) errs.businessName = "Business name is required";
    if (!productServiceType) errs.businessType = "Business type is required";
    if (!state.trim()) errs.state = "State is required";
    if (!city.trim()) errs.city = "City is required";
    if (!password) errs.password = "Password is required";
    else if (password.length < 6) errs.password = "Password must be at least 6 characters";
    setFieldErrors(errs);
    if (!e164 || Object.keys(errs).length > 0) {
      setError("");
      setTimeout(() => formRef.current?.querySelector("[data-field-error]")?.scrollIntoView?.({ behavior: "smooth", block: "center" }), 50);
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      // Saves a pending registration and sends the OTP; the account itself is
      // created only once the OTP is verified.
      const res: any = await apiClient.post("/api/user-auth/signup", {
        firstName: firstName.trim(),
        lastName: noLastName ? undefined : lastName.trim(),
        noLastName,
        phone: e164,
        email: email.trim().toLowerCase(),
        password,
        businessName: noBusiness ? undefined : businessName.trim(),
        noBusiness,
        country,
        city: city.trim(),
        state: state.trim(),
        productServiceType,
        profilePhotoUrl: photoUrl,
      });
      // In dev the OTP is returned directly
      if (res?.data?.otp) setDevOtp(res.data.otp);
      setOtpPhone(res?.data?.phone ?? e164);
      setStep("otp");
    } catch (err: any) {
      setError(err.message || "Registration failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }, [firstName, lastName, noLastName, phone, email, password, businessName, noBusiness, country, city, state, productServiceType, photoUrl, photoUploading, submitting]);

  const handlePhotoSelected = useCallback(async (file: File) => {
    // An invalid file never replaces a good photo.
    const invalid = photoFileError(file);
    if (invalid) { setError(invalid); return; }
    setError("");
    setFieldErrors((prev) => { const n = { ...prev }; delete n.photo; return n; });
    setPhotoUploading(true);
    try {
      const res: any = await apiClient.post("/api/user-auth/signup/photo", await file.arrayBuffer(), {
        headers: { "Content-Type": file.type }, maxBodyLength: Infinity,
      });
      if (!res?.data?.publicUrl) throw new Error("Photo upload failed. Please try again.");
      setPhotoUrl(res.data.publicUrl);
    } catch (err: any) {
      setError(err.message || "Photo upload failed. Please try again.");
    } finally {
      setPhotoUploading(false);
    }
  }, []);

  const handleVerifyOtp = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!otp.trim()) { setError("Please enter the OTP"); return; }

    setSubmitting(true);
    setError("");
    try {
      await apiClient.post("/api/user-auth/verify-otp", {
        phone: otpPhone,
        otp: otp.trim(),
      });
      router.replace("/onboarding");
    } catch (err: any) {
      setError(err.message || "OTP verification failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }, [otp, otpPhone, submitting, router]);

  const handleResendOtp = useCallback(async () => {
    setError("");
    try {
      const res: any = await apiClient.post("/api/user-auth/resend-otp", { phone: otpPhone });
      if (res.data?.otp) setDevOtp(res.data.otp);
    } catch (err: any) {
      setError(err.message || "Failed to resend OTP");
    }
  }, [otpPhone]);

  return (
    <div className="relative w-full min-h-screen flex items-center justify-center bg-black px-4 py-8">
      <div className="absolute inset-0 z-0"
        style={{ background: "radial-gradient(ellipse at 50% 0%, rgba(220,38,38,0.10) 0%, transparent 55%)" }} />

      <motion.div
        initial={{ opacity: 0, y: 40, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 w-full max-w-[460px]"
      >
        <div
          className="rounded-2xl overflow-hidden"
          style={{
            background: "rgba(8,8,12,0.80)",
            backdropFilter: "blur(48px) saturate(180%)",
            WebkitBackdropFilter: "blur(48px) saturate(180%)",
            border: "1px solid rgba(255,255,255,0.07)",
            boxShadow: "0 40px 80px rgba(0,0,0,0.7), inset 0 1px 0 rgba(255,255,255,0.09)",
          }}
        >
          <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-red-500/60 to-transparent" />

          <div className="px-5 pt-7 pb-6 sm:px-8 sm:pt-9 sm:pb-8">
            {/* Header */}
            <div className="flex flex-col items-center mb-7">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/tbt_logo.png" alt="Tamil Business Tribe" className="h-12 w-auto object-contain mb-4" />
              <h1 className="text-[24px] font-bold text-white tracking-tight">
                {step === "form" ? "Create Account" : "Verify Your Phone"}
              </h1>
              <p className="text-white/65 text-[13px] mt-1">
                {step === "form"
                  ? "Join Tamil Business Tribe"
                  : `Enter the OTP sent to ${formatPhoneInternational(phone)}`}
              </p>
            </div>

            {/* Error */}
            <AnimatePresence>
              {error && (
                <motion.div
                  initial={{ opacity: 0, height: 0, marginBottom: 0 }}
                  animate={{ opacity: 1, height: "auto", marginBottom: 16 }}
                  exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                  transition={{ duration: 0.25 }}
                  className="overflow-hidden"
                >
                  <div className="px-4 py-3 rounded-xl text-sm text-red-300"
                    style={{ background: "rgba(220,38,38,0.1)", border: "1px solid rgba(220,38,38,0.25)" }}>
                    {error}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* ── Step: form ── */}
            {step === "form" && (
              <form ref={formRef} onSubmit={handleSignup} noValidate className="space-y-3">
                {/* Profile photo (required) */}
                <div className="flex flex-col items-center gap-2 pb-1" data-field-error={fieldErrors.photo ? true : undefined}>
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    disabled={photoUploading}
                    aria-label={photoUrl ? "Change profile photo" : "Upload profile photo"}
                    className="relative w-20 h-20 rounded-full overflow-hidden flex items-center justify-center transition-all disabled:cursor-wait"
                    style={{
                      background: "rgba(255,255,255,0.04)",
                      border: photoUrl ? "2px solid #dc2626" : "2px dashed rgba(255,255,255,0.18)",
                    }}
                  >
                    {photoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={photoUrl} alt="Your profile photo" className="w-full h-full object-cover" />
                    ) : (
                      <Camera className="w-6 h-6" style={{ color: "rgba(255,255,255,0.35)" }} />
                    )}
                    {photoUploading && (
                      <span className="absolute inset-0 flex items-center justify-center" style={{ background: "rgba(0,0,0,0.55)" }}>
                        <Loader2 className="w-5 h-5 animate-spin text-white" />
                      </span>
                    )}
                  </button>
                  <button type="button" onClick={() => photoInputRef.current?.click()} disabled={photoUploading}
                    className="px-3 py-2 -my-1 text-[12px] transition-colors hover:opacity-80 disabled:opacity-50" style={{ color: "#dc2626" }}>
                    {photoUploading ? "Uploading…" : photoUrl ? "Change photo" : "Upload profile photo *"}
                  </button>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="hidden"
                    data-testid="signup-photo-input"
                    onChange={e => { const f = e.target.files?.[0]; if (f) handlePhotoSelected(f); e.target.value = ""; }}
                  />
                  <ErrorText error={fieldErrors.photo} />
                </div>

                {/* Name row */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                  <Field error={fieldErrors.firstName} label="First Name *" focused={focused === "firstName"}>
                    <input type="text" value={firstName} onChange={e => { setFirstName(e.target.value); clearError("firstName"); }}
                      onFocus={() => setFocused("firstName")} onBlur={() => setFocused(null)}
                      placeholder="First name *" autoComplete="given-name" required
                      className="w-full bg-transparent pl-10 pr-4 py-[12px] text-white text-base sm:text-[13px] placeholder-white/20 outline-none"
                      style={{ caretColor: "#dc2626" }} />
                    <FieldIcon focused={focused === "firstName"}><User className="w-[14px] h-[14px]" /></FieldIcon>
                  </Field>
                  <Field error={fieldErrors.lastName} label="Last Name *" focused={focused === "lastName"}>
                    <input type="text" value={lastName} disabled={noLastName} onChange={e => { setLastName(e.target.value); clearError("lastName"); }}
                      onFocus={() => setFocused("lastName")} onBlur={() => setFocused(null)}
                      placeholder={noLastName ? "Not applicable" : "Last name *"} autoComplete="family-name"
                      className="w-full bg-transparent pl-10 pr-4 py-[12px] text-white text-base sm:text-[13px] placeholder-white/20 outline-none disabled:opacity-40"
                      style={{ caretColor: "#dc2626" }} />
                    <FieldIcon focused={focused === "lastName"}><User className="w-[14px] h-[14px]" /></FieldIcon>
                  </Field>
                </div>
                <NotApplicable label="I don't use a last name" checked={noLastName}
                  onChange={v => { setNoLastName(v); if (v) setLastName(""); clearError("lastName"); }} />

                {/* Phone */}
                <Field error={fieldErrors.phone} label="Phone *" focused={focused === "phone"}>
                  <PhoneInput compact value={phone} onChange={changePhone} placeholder="Mobile number *"
                    onFocus={() => setFocused("phone")} onBlur={() => setFocused(null)} />
                </Field>

                {/* Email */}
                <Field error={fieldErrors.email} label="Email *" focused={focused === "email"}>
                  <input type="email" value={email} onChange={e => { setEmail(e.target.value); clearError("email"); }}
                    onFocus={() => setFocused("email")} onBlur={() => setFocused(null)}
                    placeholder="your@email.com *" autoComplete="email" required
                    className="w-full bg-transparent pl-10 pr-4 py-[12px] text-white text-base sm:text-[13px] placeholder-white/20 outline-none"
                    style={{ caretColor: "#dc2626" }} />
                  <FieldIcon focused={focused === "email"}><Mail className="w-[14px] h-[14px]" /></FieldIcon>
                </Field>

                {/* Business Name */}
                <Field error={fieldErrors.businessName} label="Business Name *" focused={focused === "businessName"}>
                  <input type="text" value={businessName} disabled={noBusiness} onChange={e => { setBusinessName(e.target.value); clearError("businessName"); }}
                    onFocus={() => setFocused("businessName")} onBlur={() => setFocused(null)}
                    placeholder={noBusiness ? "Not applicable" : "Your business name *"}
                    className="w-full bg-transparent pl-10 pr-4 py-[12px] text-white text-base sm:text-[13px] placeholder-white/20 outline-none disabled:opacity-40"
                    style={{ caretColor: "#dc2626" }} />
                  <FieldIcon focused={focused === "businessName"}><Building2 className="w-[14px] h-[14px]" /></FieldIcon>
                </Field>

                <NotApplicable label="I haven't started a business yet" checked={noBusiness}
                  onChange={v => { setNoBusiness(v); if (v) setBusinessName(""); clearError("businessName"); }} />

                {/* Business Type — asked either way: it decides which courses the member sees */}
                <Field error={fieldErrors.businessType} label="Business Type *" focused={focused === "businessType"}>
                  <FieldIcon focused={focused === "businessType"}><MessageSquare className="w-[14px] h-[14px]" /></FieldIcon>
                  <select
                    aria-label="Business type"
                    value={productServiceType}
                    onChange={e => { setProductServiceType(e.target.value); clearError("businessType"); }}
                    onFocus={() => setFocused("businessType")} onBlur={() => setFocused(null)}
                    className="w-full bg-transparent pl-10 pr-4 py-[12px] text-base sm:text-[13px] outline-none appearance-none cursor-pointer"
                    style={{ color: productServiceType ? "white" : "rgba(255,255,255,0.2)" }}
                  >
                    <option value="" disabled style={{ color: "#888", background: "#111" }}>{noBusiness ? "Business you plan to start *" : "Business Type *"}</option>
                    {BUSINESS_TYPES.map(t => (
                      <option key={t} value={t} style={{ color: "white", background: "#111" }}>{t}</option>
                    ))}
                  </select>
                </Field>

                {/* Country, State, City — a text box replaces a list that has no choices */}
                <Field label="Country *" focused={focused === "country"}>
                  <FieldIcon focused={focused === "country"}><Globe className="w-[14px] h-[14px]" /></FieldIcon>
                  <select
                    aria-label="Country"
                    value={country}
                    onChange={e => { countryPicked.current = true; changeCountry(e.target.value); clearError("state", "city"); }}
                    onFocus={() => setFocused("country")} onBlur={() => setFocused(null)}
                    className="w-full bg-transparent pl-10 pr-4 py-[12px] text-white text-base sm:text-[13px] outline-none appearance-none cursor-pointer"
                    style={{ colorScheme: "dark" }}
                  >
                    {countries.map(c => (
                      <option key={c.code} value={c.code} style={{ color: "#f0f0f0", background: "#1a1a1a" }}>{c.name}</option>
                    ))}
                  </select>
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                  <Field error={fieldErrors.state} label="State *" focused={focused === "state"}>
                    <FieldIcon focused={focused === "state"}><MapPin className="w-[14px] h-[14px]" /></FieldIcon>
                    {stateIsText ? (
                      <input type="text" aria-label="State" value={state}
                        onChange={e => { setState(e.target.value); clearError("state"); }}
                        onFocus={() => setFocused("state")} onBlur={() => setFocused(null)}
                        placeholder="State / region *" autoComplete="address-level1"
                        className="w-full bg-transparent pl-10 pr-4 py-[12px] text-white text-base sm:text-[13px] placeholder-white/20 outline-none" />
                    ) : (
                      <select
                        aria-label="State"
                        value={state}
                        onChange={e => { setState(e.target.value); setCity(""); clearError("state", "city"); }}
                        onFocus={() => setFocused("state")} onBlur={() => setFocused(null)}
                        className="w-full bg-transparent pl-10 pr-4 py-[12px] text-base sm:text-[13px] outline-none appearance-none cursor-pointer"
                        style={{ color: state ? "white" : "rgba(255,255,255,0.2)", colorScheme: "dark" }}
                      >
                        <option value="" style={{ color: "#888", background: "#1a1a1a" }}>State *</option>
                        {states.map(s => (
                          <option key={s.isoCode} value={s.name} style={{ color: "#f0f0f0", background: "#1a1a1a" }}>{s.name}</option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <Field error={fieldErrors.city} label="City *" focused={focused === "city"}>
                    <FieldIcon focused={focused === "city"}><MapPin className="w-[14px] h-[14px]" /></FieldIcon>
                    {cityIsText ? (
                      <input type="text" aria-label="City" value={city}
                        onChange={e => { setCity(e.target.value); clearError("city"); }}
                        onFocus={() => setFocused("city")} onBlur={() => setFocused(null)}
                        placeholder="City *" autoComplete="address-level2"
                        className="w-full bg-transparent pl-10 pr-4 py-[12px] text-white text-base sm:text-[13px] placeholder-white/20 outline-none" />
                    ) : (
                      <select
                        aria-label="City"
                        value={city}
                        onChange={e => { setCity(e.target.value); clearError("city"); }}
                        onFocus={() => setFocused("city")} onBlur={() => setFocused(null)}
                        disabled={!state}
                        className="w-full bg-transparent pl-10 pr-4 py-[12px] text-base sm:text-[13px] outline-none appearance-none cursor-pointer disabled:opacity-40"
                        style={{ color: city ? "white" : "rgba(255,255,255,0.2)", colorScheme: "dark" }}
                      >
                        <option value="" style={{ color: "#888", background: "#1a1a1a" }}>
                          {state ? "City *" : "Select state first"}
                        </option>
                        {cities.map(c => (
                          <option key={c} value={c} style={{ color: "#f0f0f0", background: "#1a1a1a" }}>{c}</option>
                        ))}
                      </select>
                    )}
                  </Field>
                </div>

                {/* Password */}
                <Field error={fieldErrors.password} label="Password *" focused={focused === "password"}>
                  <input type={showPassword ? "text" : "password"} value={password}
                    onChange={e => { setPassword(e.target.value); clearError("password"); }}
                    onFocus={() => setFocused("password")} onBlur={() => setFocused(null)}
                    placeholder="Password *" aria-describedby="signup-password-hint" autoComplete="new-password" required
                    className="w-full bg-transparent pl-10 pr-12 py-[12px] text-white text-base sm:text-[13px] placeholder-white/20 outline-none"
                    style={{ caretColor: "#dc2626" }} />
                  <FieldIcon focused={focused === "password"}><Lock className="w-[14px] h-[14px]" /></FieldIcon>
                  <button type="button" onClick={() => setShowPassword(v => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword}
                    className="absolute right-0 top-0 h-full w-11 grid place-items-center rounded-r-xl text-white/60 hover:text-white/80 transition-colors">
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </Field>
                {!fieldErrors.password && (
                  <p id="signup-password-hint" className="-mt-1.5 pl-1 text-[11px] text-white/45">Minimum 6 characters</p>
                )}

                {/* Submit */}
                <div className="pt-1">
                  <motion.button type="submit" disabled={submitting || photoUploading}
                    whileHover={!submitting ? { scale: 1.015, y: -1 } : undefined}
                    whileTap={!submitting ? { scale: 0.975 } : undefined}
                    transition={{ type: "spring", stiffness: 400, damping: 20 }}
                    className="relative w-full py-[13px] rounded-xl font-semibold text-white text-[14px] tracking-wide overflow-hidden disabled:opacity-50 disabled:cursor-not-allowed"
                    style={{
                      background: "linear-gradient(135deg, #ef4444 0%, #dc2626 40%, #b91c1c 100%)",
                      boxShadow: "0 4px 24px rgba(220,38,38,0.45), inset 0 1px 0 rgba(255,255,255,0.2)",
                    }}
                  >
                    <span className="relative flex items-center justify-center gap-2">
                      {submitting
                        ? <><Loader2 className="w-4 h-4 animate-spin" />Please wait...</>
                        : <>Create Account<ArrowRight className="w-4 h-4" /></>}
                    </span>
                  </motion.button>
                </div>
              </form>
            )}

            {/* ── Step: otp ── */}
            {step === "otp" && (
              <form onSubmit={handleVerifyOtp} className="space-y-3">
                <Field label="OTP *" focused={focused === "otp"}>
                  <input
                    type="text" inputMode="numeric" value={otp}
                    onChange={e => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    onFocus={() => setFocused("otp")} onBlur={() => setFocused(null)}
                    placeholder="Enter 6-digit OTP" autoComplete="one-time-code"
                    className="w-full bg-transparent pl-10 pr-4 py-[12px] text-white text-base sm:text-[13px] placeholder-white/20 outline-none tracking-[0.2em]"
                    style={{ caretColor: "#dc2626" }}
                    autoFocus
                  />
                  <FieldIcon focused={focused === "otp"}><Phone className="w-[14px] h-[14px]" /></FieldIcon>
                </Field>

                {devOtp && (
                  <p className="text-[11px] text-center" style={{ color: "rgba(220,38,38,0.7)" }}>
                    Dev OTP: {devOtp}
                  </p>
                )}

                <div className="pt-1">
                  <motion.button type="submit" disabled={submitting}
                    whileHover={!submitting ? { scale: 1.015, y: -1 } : undefined}
                    whileTap={!submitting ? { scale: 0.975 } : undefined}
                    transition={{ type: "spring", stiffness: 400, damping: 20 }}
                    className="relative w-full py-[13px] rounded-xl font-semibold text-white text-[14px] tracking-wide overflow-hidden disabled:opacity-50 disabled:cursor-not-allowed"
                    style={{
                      background: "linear-gradient(135deg, #ef4444 0%, #dc2626 40%, #b91c1c 100%)",
                      boxShadow: "0 4px 24px rgba(220,38,38,0.45), inset 0 1px 0 rgba(255,255,255,0.2)",
                    }}
                  >
                    <span className="relative flex items-center justify-center gap-2">
                      {submitting
                        ? <><Loader2 className="w-4 h-4 animate-spin" />Verifying...</>
                        : <>Verify & Continue<ArrowRight className="w-4 h-4" /></>}
                    </span>
                  </motion.button>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <button type="button" onClick={() => { setStep("form"); setOtp(""); setError(""); }}
                    className="text-[12px] text-white/50 hover:text-white/80 transition-colors">
                    ← Back
                  </button>
                  <button type="button" onClick={handleResendOtp}
                    className="text-[12px] transition-colors hover:opacity-80" style={{ color: "#dc2626" }}>
                    Resend OTP
                  </button>
                </div>
              </form>
            )}

            <p className="text-center text-[12px] text-white/60 mt-5">
              Already have an account?{" "}
              <Link href="/login" className="transition-colors hover:opacity-80" style={{ color: "#dc2626" }}>
                Sign In
              </Link>
            </p>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function Field({ children, focused, error }: { label: string; focused: boolean; error?: string; children: React.ReactNode }) {
  return (
    <div data-field-error={error ? true : undefined}>
      <div className="relative flex items-center rounded-xl transition-all duration-200"
        style={{
          background: focused ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.04)",
          border: error ? "1px solid rgba(248,113,113,0.8)" : focused ? "1px solid rgba(220,38,38,0.5)" : "1px solid rgba(255,255,255,0.07)",
          boxShadow: focused ? "0 0 0 3px rgba(220,38,38,0.1)" : undefined,
        }}>
        {children}
      </div>
      <ErrorText error={error} />
    </div>
  );
}

function ErrorText({ error }: { error?: string }) {
  return error ? <p role="alert" className="mt-1 text-[11px] text-red-300">{error}</p> : null;
}

/** The alternative for a required field not everyone can fill in. */
function NotApplicable({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="inline-flex min-h-[44px] items-center gap-2.5 pr-2 text-[13px] sm:text-[12px] text-white/65 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="w-[18px] h-[18px] shrink-0 cursor-pointer" style={{ accentColor: "#dc2626" }} />
      {label}
    </label>
  );
}

function FieldIcon({ focused, children }: { focused: boolean; children: React.ReactNode }) {
  return (
    <span className="absolute left-3.5 flex-shrink-0 transition-colors duration-200"
      style={{ color: focused ? "#dc2626" : "rgba(255,255,255,0.28)" }}>
      {children}
    </span>
  );
}
