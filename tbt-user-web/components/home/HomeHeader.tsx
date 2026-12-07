"use client";

import Link from "next/link";
import { FOCUS } from "./zrmUi";
import css from "./homeLogin.module.css";

// The /home (login page) header: the logo, then Login when signed out or
// Sign out while signed in (the person is on their way to /courses then).

interface Props {
  signedIn: boolean;
  onLogin: () => void;
  onSignOut: () => void;
}

export function HomeHeader({ signedIn, onLogin, onSignOut }: Props) {
  const button = `min-h-11 px-5 rounded-full text-[14px] font-bold ${FOCUS}`;
  return (
    <div className="sticky top-0 z-20 px-3 sm:px-6 pt-3">
      <header
        className={`mx-auto max-w-6xl rounded-full pl-4 pr-2 sm:pl-5 py-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 ${css.header}`}
      >
      <Link href="/home" className={`shrink-0 ${FOCUS}`} aria-label="Tamil Business Tribe home">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/tbt_logo.png" alt="Tamil Business Tribe" className="h-9 w-auto" />
      </Link>
      {signedIn ? (
        <button type="button" onClick={onSignOut} className={`${button} border border-white/20 bg-white/5 hover:bg-white/10 transition-colors`}>
          Sign out
        </button>
      ) : (
        <button type="button" onClick={onLogin} className={`${button} text-white ${css.primary}`}>
          Login
        </button>
      )}
      </header>
    </div>
  );
}
