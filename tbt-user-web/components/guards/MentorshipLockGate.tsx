"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { Lock, Loader2 } from "lucide-react";
import { useSiteConfig } from "@/lib/context/SiteConfigContext";
import { HomeBackground } from "@/components/home/HomeBackground";
import {
  useMentorshipLock,
  useSendMentorshipPasswordCode,
  useSetMentorshipPassword,
  useUnlockMentorship,
} from "@/lib/hooks/useMentorshipLock";
import { isMentorshipPath, MENTORSHIP_PASSWORD_MIN } from "@/lib/utils/mentorshipLock";

/**
 * Mentorship asks for the member's password once per /home sign-in (WhatsApp code
 * only). Sessions from /login already gave the password and are never asked. The
 * server decides (GET /api/user/mentorship/lock); this only shows the prompt on
 * Mentorship pages. A member with no password, or who forgot it, sets one with a
 * WhatsApp code to their own number.
 */
export function MentorshipLockGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const onMentorship = isMentorshipPath(pathname);
  const lock = useMentorshipLock(onMentorship);
  if (!onMentorship) return <>{children}</>;
  if (lock.isLoading) return <Centered><Loader2 className="w-6 h-6 animate-spin" style={{ color: "var(--color-accent)" }} /></Centered>;
  if (lock.isError || !lock.data) return <LockError onRetry={() => lock.refetch()} />;
  if (!lock.data.locked) return <>{children}</>;
  return <LockPrompt hasPassword={lock.data.hasPassword} />;
}

function useT() {
  const { uiStrings } = useSiteConfig();
  return (key: string, fallback: string) => ((uiStrings as any)?.[key] as string | undefined) || fallback;
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="min-h-[60vh] flex items-center justify-center px-4">{children}</div>;
}

const CARD_STYLE: React.CSSProperties = {
  background: "var(--color-bg-surface, var(--color-modal-bg))",
  border: "1px solid var(--color-border-subtle)",
  boxShadow: "0 24px 64px rgba(0,0,0,0.35)",
};
const INPUT =
  "w-full h-12 rounded-xl px-4 text-[16px] outline-none border bg-transparent text-foreground focus:border-[var(--color-accent)]";
const INPUT_STYLE: React.CSSProperties = { borderColor: "var(--color-border-subtle)" };

function LockError({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <Centered>
      <div className="text-center">
        <p role="alert" className="text-sm" style={{ color: "var(--color-text-secondary)" }}>
          {t("mentorshipLockLoadError", "We couldn't check your Mentorship access.")}
        </p>
        <button type="button" onClick={onRetry} className="mt-3 text-sm font-semibold" style={{ color: "var(--color-accent)" }}>
          {t("mentorshipLockRetry", "Try again")}
        </button>
      </div>
    </Centered>
  );
}

function LockPrompt({ hasPassword }: { hasPassword: boolean }) {
  const t = useT();
  // "enter": type the password. "create": WhatsApp code + new password (no password yet, or forgot it).
  const [mode, setMode] = useState<"enter" | "create">(hasPassword ? "enter" : "create");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState("");
  const unlock = useUnlockMentorship();
  const sendCode = useSendMentorshipPasswordCode();
  const setNew = useSetMentorshipPassword();
  const busy = unlock.isPending || sendCode.isPending || setNew.isPending;

  const switchTo = (m: "enter" | "create") => {
    setMode(m);
    setError("");
    setPassword("");
    setConfirm("");
    setCode("");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      if (mode === "enter") {
        if (!password) return setError(t("mentorshipLockEnterPassword", "Enter your password."));
        await unlock.mutateAsync(password);
        return;
      }
      if (!sentTo) {
        const r = await sendCode.mutateAsync();
        setSentTo(r?.sentTo ?? "");
        return;
      }
      if (!/^\d{6}$/.test(code)) return setError(t("mentorshipLockCodeDigits", "Enter all 6 digits of the code."));
      if (password.length < MENTORSHIP_PASSWORD_MIN) {
        return setError(t("mentorshipLockPasswordMin", `Password must be at least ${MENTORSHIP_PASSWORD_MIN} characters.`));
      }
      if (password !== confirm) return setError(t("mentorshipLockPasswordMatch", "The two passwords do not match."));
      await setNew.mutateAsync({ code, password });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const creating = mode === "create";
  const title = !creating
    ? t("mentorshipLockTitle", "Enter your password")
    : hasPassword
      ? t("mentorshipLockResetTitle", "Reset your password")
      : t("mentorshipLockCreateTitle", "Create your password");
  const intro = !creating
    ? t("mentorshipLockIntro", "Mentorship needs your TBT password. You only enter it once each time you sign in.")
    : sentTo === null
      ? t("mentorshipLockCreateIntro", "We will send a 6-digit code to your WhatsApp. Then choose a password for Mentorship.")
      : `${t("mentorshipLockCodeSent", "We sent a 6-digit code to your WhatsApp")} ${sentTo}.`;
  const label = busy
    ? t("mentorshipLockBusy", "Please wait…")
    : !creating
      ? t("mentorshipLockUnlock", "Open Mentorship")
      : sentTo === null
        ? t("mentorshipLockSendCode", "Send code on WhatsApp")
        : t("mentorshipLockSave", "Save password");

  // Same background photo(s) as the /login page, fixed behind the card, instead of a plain page.
  return (
    <div className="relative isolate">
      <HomeBackground />
      <Centered>
        <form onSubmit={submit} noValidate className="w-full max-w-[420px] rounded-2xl p-6 sm:p-8" style={CARD_STYLE}>
          <div
            className="w-12 h-12 rounded-full flex items-center justify-center mb-5"
            style={{ background: "color-mix(in srgb, var(--color-accent) 12%, transparent)" }}
          >
            <Lock size={20} style={{ color: "var(--color-accent)" }} aria-hidden />
          </div>
          <h1 className="text-[22px] font-bold text-foreground leading-tight">{title}</h1>
          <p className="mt-2 mb-6 text-sm leading-relaxed" style={{ color: "var(--color-text-secondary)" }}>{intro}</p>

          {creating && sentTo !== null && (
            <label className="block mb-4">
              <span className="block text-[13px] font-semibold mb-1.5 text-foreground">{t("mentorshipLockCodeLabel", "6-digit code")}</span>
              <input
                className={`${INPUT} font-mono tracking-[0.4em]`}
                style={INPUT_STYLE}
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              />
            </label>
          )}
          {(!creating || sentTo !== null) && (
            <label className="block mb-4">
              <span className="block text-[13px] font-semibold mb-1.5 text-foreground">
                {creating ? t("mentorshipLockNewPasswordLabel", "New password") : t("mentorshipLockPasswordLabel", "Password")}
              </span>
              <input
                type="password"
                className={INPUT}
                style={INPUT_STYLE}
                autoComplete={creating ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoFocus={!creating}
              />
            </label>
          )}
          {creating && sentTo !== null && (
            <label className="block mb-4">
              <span className="block text-[13px] font-semibold mb-1.5 text-foreground">{t("mentorshipLockConfirmLabel", "Type the password again")}</span>
              <input
                type="password"
                className={INPUT}
                style={INPUT_STYLE}
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </label>
          )}

          {error && (
            <p role="alert" className="mb-4 text-[13px]" style={{ color: "var(--color-alert, #ef4444)" }}>{error}</p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full h-12 rounded-xl text-[15px] font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-60"
            style={{ background: "var(--color-accent)" }}
          >
            {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}
            {label}
          </button>

          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
            {!creating && (
              <button type="button" onClick={() => { switchTo("create"); setSentTo(null); }} style={{ color: "var(--color-accent)" }}>
                {t("mentorshipLockForgot", "Forgot password?")}
              </button>
            )}
            {creating && hasPassword && (
              <button type="button" onClick={() => switchTo("enter")} style={{ color: "var(--color-text-secondary)" }}>
                {t("mentorshipLockBack", "Back to password")}
              </button>
            )}
            {creating && sentTo !== null && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setError("");
                  try {
                    const r = await sendCode.mutateAsync();
                    setSentTo(r?.sentTo ?? "");
                  } catch (err) {
                    setError((err as Error).message);
                  }
                }}
                style={{ color: "var(--color-text-secondary)" }}
              >
                {t("mentorshipLockResend", "Send a new code")}
              </button>
            )}
          </div>
        </form>
      </Centered>
    </div>
  );
}
