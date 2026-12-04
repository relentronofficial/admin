"use client";

import Link from "next/link";
import { FOCUS } from "./zrmUi";

// The /home (login page) header: the logo, then Login when signed out or
// Sign out while signed in (the person is on their way to /courses then).

interface Props {
  signedIn: boolean;
  onLogin: () => void;
  onSignOut: () => void;
}

export function HomeHeader({ signedIn, onLogin, onSignOut }: Props) {
  const button = `min-h-11 px-4 rounded-lg text-[14px] font-bold ${FOCUS}`;
  return (
    <header className="mx-auto max-w-6xl px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <Link href="/home" className={`shrink-0 ${FOCUS}`} aria-label="Tamil Business Tribe home">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/tbt_logo.png" alt="Tamil Business Tribe" className="h-10 w-auto" />
      </Link>
      {signedIn ? (
        <button type="button" onClick={onSignOut} className={`${button} border border-white/25 hover:bg-white/10`}>
          Sign out
        </button>
      ) : (
        <button type="button" onClick={onLogin} className={`${button} text-white hover:brightness-110`} style={{ background: "var(--color-accent, #c70000)" }}>
          Login
        </button>
      )}
    </header>
  );
}
