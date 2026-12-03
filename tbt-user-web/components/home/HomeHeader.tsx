"use client";

import Link from "next/link";
import { FOCUS } from "./zrmUi";

// The /home header. Signed out: Login (mobile number + OTP). Signed in as a
// member: Home, Mentorship and Courses (the member session was started at sign-in).
// Signed in as a regular /home user: Home only; they have no other pages.

const NAV_MEMBER = [
  { href: "/home", label: "Home" },
  { href: "/mentorship", label: "Mentorship" },
  { href: "/courses", label: "Courses" },
];
const NAV_USER = [{ href: "/home", label: "Home" }];

interface Props {
  /** null: not signed in. */
  signedInAs: "member" | "user" | null;
  onLogin: () => void;
  onSignOut: () => void;
}

export function HomeHeader({ signedInAs, onLogin, onSignOut }: Props) {
  const nav = signedInAs === "member" ? NAV_MEMBER : signedInAs === "user" ? NAV_USER : [];
  const button = `min-h-11 px-4 rounded-lg text-[14px] font-bold ${FOCUS}`;
  return (
    <header className="mx-auto max-w-6xl px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <Link href="/home" className={`shrink-0 ${FOCUS}`} aria-label="Tamil Business Tribe home">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/tbt_logo.png" alt="Tamil Business Tribe" className="h-10 w-auto" />
      </Link>
      <div className="flex flex-wrap items-center gap-2 sm:gap-4">
        {nav.length > 0 && (
          <nav aria-label="Main">
            <ul className="flex items-center gap-1 sm:gap-2">
              {nav.map((n) => (
                <li key={n.href}>
                  <Link
                    href={n.href}
                    aria-current={n.href === "/home" ? "page" : undefined}
                    className={`inline-flex items-center min-h-11 px-3 rounded-lg text-[15px] font-bold hover:bg-white/10 aria-[current=page]:underline aria-[current=page]:underline-offset-8 ${FOCUS}`}
                  >
                    {n.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {signedInAs ? (
          <button type="button" onClick={onSignOut} className={`${button} border border-white/25 hover:bg-white/10`}>
            Sign out
          </button>
        ) : (
          <button type="button" onClick={onLogin} className={`${button} text-white hover:brightness-110`} style={{ background: "var(--color-accent, #c70000)" }}>
            Login
          </button>
        )}
      </div>
    </header>
  );
}
