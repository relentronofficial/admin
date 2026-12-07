"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { homeService, type HomePerson } from "@/lib/api/services/home.service";
import { HomeHeader } from "./HomeHeader";
import { HomeSignIn } from "./HomeSignIn";
import css from "./homeLogin.module.css";

/** Where everyone goes once signed in: the course list (the ZRM workshop is one of the courses). */
export const AFTER_SIGN_IN = "/courses";

/**
 * /home is the login page: mobile number, code, then the questions. Once they
 * are answered the person also has a member session (a new person gets an
 * account that sees Courses and Community only) and is sent to /courses.
 */
export function HomeGate() {
  const router = useRouter();
  const [state, setState] = useState<"loading" | "failed" | "ready" | "leaving">("loading");
  const [person, setPerson] = useState<HomePerson | null>(null);
  const [error, setError] = useState("");

  const leave = useCallback(() => {
    setState("leaving");
    router.replace(AFTER_SIGN_IN);
  }, [router]);

  /** Signed in with the questions answered: start the member session if needed, then go. */
  const enter = useCallback(
    async (p: HomePerson) => {
      setPerson(p);
      setError("");
      if (!p.profile) {
        setState("ready");
        return;
      }
      try {
        const started = p.memberSession ?? (await homeService.enter()).memberSession;
        if (started) return leave();
        setError("We could not open your account. Please contact support.");
      } catch (e) {
        setError((e as Error).message);
      }
      setState("ready");
    },
    [leave],
  );

  const load = useCallback(() => {
    setState("loading");
    homeService.me().then(
      (p) => (p ? enter(p) : (setPerson(null), setState("ready"))),
      () => setState("failed"),
    );
  }, [enter]);
  useEffect(load, [load]);

  const signOut = async () => {
    setError("");
    try {
      await homeService.logout();
      setPerson(null);
      setState("ready");
      window.scrollTo(0, 0);
    } catch (e) {
      setError(`You are still signed in. ${(e as Error).message}`);
    }
  };

  const goToSignIn = () => {
    const box = document.getElementById("sign-in");
    box?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    box?.querySelector<HTMLElement>("input, select, textarea")?.focus({ preventScroll: true });
  };

  return (
    // Always dark: the logo and the shared phone field are drawn for dark only.
    <div className={`dark min-h-screen text-white [color-scheme:dark] ${css.page}`}>
      <div aria-hidden className={css.backdrop}>
        <div className={css.glowA} />
        <div className={css.glowB} />
        <div className={css.glowC} />
        <div className={css.grid} />
        <div className={css.grain} />
        <div className={css.vignette} />
      </div>
      <HomeHeader signedIn={!!person} onLogin={goToSignIn} onSignOut={signOut} />
      {error && (
        <p role="alert" className="mx-auto mt-2 max-w-6xl px-4 py-2.5 text-center text-[14px] rounded-xl border border-red-500/30 bg-red-950/70 text-red-100 backdrop-blur">
          {error}
        </p>
      )}
      <main>
        {state === "loading" || state === "leaving" ? (
          <p role="status" className="pt-[40vh] flex items-center justify-center gap-3 text-[15px] text-white/70">
            <span aria-hidden className={css.spinner} />
            {state === "leaving" ? "Opening your courses…" : "Loading…"}
          </p>
        ) : state === "failed" ? (
          <div className="pt-[36vh] px-4 text-center">
            <p role="alert" className="text-[16px]">
              This page could not load.
            </p>
            <button
              type="button"
              onClick={load}
              className={`mt-4 min-h-12 px-6 rounded-xl text-[16px] font-bold ${css.primary}`}
            >
              Try again
            </button>
          </div>
        ) : person?.profile ? (
          <div className="pt-[30vh] px-4 text-center">
            <button
              type="button"
              onClick={() => enter(person)}
              className={`min-h-12 px-6 rounded-xl text-[16px] font-bold ${css.primary}`}
            >
              Go to my courses
            </button>
          </div>
        ) : (
          <section id="sign-in" aria-label="Login" className="scroll-mt-4">
            <HomeSignIn known={person} onPerson={enter} onSignOut={signOut} />
          </section>
        )}
      </main>
    </div>
  );
}
