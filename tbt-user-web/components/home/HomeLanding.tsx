"use client";

import { useState } from "react";
import { ArrowDown, Check } from "lucide-react";
import { homeService, type HomeProfile } from "@/lib/api/services/home.service";
import { MemberCard } from "./MemberCard";
import { aboutLine, PLANNING } from "./homeProfile";

const PATHS = [
  {
    name: "E-commerce",
    line: "Sell products online",
    text: "For businesses that make or stock products and want steady orders from their own store.",
  },
  {
    name: "Service",
    line: "Win better clients",
    text: "For businesses that sell skill and time, and want qualified enquiries beyond referrals.",
  },
  {
    name: "CoachX",
    line: "Teach what you know",
    text: "For coaches and trainers who want to turn what they know into programs people pay for.",
  },
];

const CALLS = ["Sales", "Tech", "Content", "Marketing", "Mentor 1-on-1", "Group Q&A"];

const INSIDE = [
  { title: "Daily program", text: "Small tasks, one day at a time, with a mentor checking your work." },
  { title: "Courses", text: "Lessons in order for the path you choose, to watch at your own pace." },
  { title: "Community", text: "Ask, share and celebrate with other Tamil business owners." },
];

const accent = { background: "var(--color-accent, #c70000)" };
const H2 = "text-[30px] sm:text-[38px] leading-tight font-extrabold text-balance";
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

interface Props {
  profile: HomeProfile;
  isMember: boolean;
  onSignOut: () => void;
}

export function HomeLanding({ profile, isMember, onSignOut }: Props) {
  const [path, setPath] = useState(profile.path);
  const [pathError, setPathError] = useState("");
  const [savingPath, setSavingPath] = useState(false);
  const chosen = PATHS.find((p) => p.name === path);
  const choose = async (name: string) => {
    if (savingPath || name === path) return;
    const before = path;
    setPath(name);
    setPathError("");
    setSavingPath(true);
    try {
      await homeService.savePath(name);
    } catch (e) {
      setPath(before);
      setPathError(`Your choice was not saved. ${(e as Error).message}`);
    } finally {
      setSavingPath(false);
    }
  };
  const firstName = profile.fullName.split(" ")[0];
  const next = [
    { title: "You told us about your business", text: `${aboutLine(profile.survey)}, ${profile.city}` },
    { title: "Our team places you in a batch", text: "We check your details and match you with a mentor." },
    { title: "Day 1 begins", text: "Your first task opens here on your home page." },
  ];

  return (
    <>
      <header className="mx-auto max-w-6xl px-4 sm:px-6 h-20 flex items-center justify-between gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/tbt_logo.png" alt="Tamil Business Tribe" className="h-10 w-auto" />
        <button
          type="button"
          onClick={onSignOut}
          className={`min-h-11 px-4 rounded-lg border border-white/25 text-[14px] font-bold hover:bg-white/10 ${FOCUS}`}
        >
          Sign out
        </button>
      </header>

      <main>
        <section className="mx-auto max-w-6xl px-4 sm:px-6 pt-8 pb-20 lg:pt-16 lg:pb-28 grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-12 lg:gap-16 items-center">
          <div className="min-w-0">
            <p className="text-[18px] text-white/80 break-words">{`Vanakkam, ${firstName}`}</p>
            <h1 className="mt-3 text-[38px] sm:text-[52px] lg:text-[60px] leading-[1.05] font-black text-balance break-words">
              {profile.survey.stage === PLANNING ? "Let’s start your business." : "Let’s grow your business."}
            </h1>
            <p className="mt-6 max-w-[46ch] text-[17px] leading-relaxed text-white/75">
              Mentors, daily tasks and a tribe of Tamil business owners, all working on your next step.
            </p>
            <a
              href="#your-path"
              className={`mt-9 inline-flex items-center gap-2 min-h-12 px-6 rounded-lg text-[16px] font-bold hover:brightness-110 ${FOCUS}`}
              style={accent}
            >
              Choose your path <ArrowDown size={18} aria-hidden />
            </a>
          </div>
          <div className="min-w-0 lg:justify-self-end w-full max-w-[420px]">
            <MemberCard name={profile.fullName} line={aboutLine(profile.survey)} place={[profile.city, profile.state].filter(Boolean).join(", ")} path={path ?? undefined} />
          </div>
        </section>

        <section id="your-path" className="scroll-mt-4 border-t border-white/10 bg-white/[0.04]">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 py-16 lg:py-24">
            <h2 className={H2}>What kind of business is it?</h2>
            <div className="mt-9 grid md:grid-cols-3 gap-4" role="group" aria-label="Business path">
              {PATHS.map((p) => {
                const on = p.name === path;
                return (
                  <button
                    key={p.name}
                    type="button"
                    aria-pressed={on}
                    onClick={() => choose(p.name)}
                    className={`text-left rounded-xl border p-5 flex items-start justify-between gap-4 ${FOCUS} ${on ? "border-transparent" : "border-white/20 hover:bg-white/[0.06]"}`}
                    style={on ? accent : undefined}
                  >
                    <span>
                      <span className="block text-[20px] font-extrabold">{p.name}</span>
                      <span className={`block mt-1 text-[15px] ${on ? "text-white" : "text-white/75"}`}>{p.line}</span>
                    </span>
                    <span className="h-6 w-6 shrink-0">{on && <Check size={24} aria-hidden />}</span>
                  </button>
                );
              })}
            </div>
            <p aria-live="polite" className="mt-6 max-w-[58ch] text-[17px] leading-relaxed text-white/85">
              {chosen?.text ?? "Choose the one closest to your business."}
            </p>
            {pathError && (
              <p role="alert" className="mt-3 text-[14px] text-red-300">
                {pathError}
              </p>
            )}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 sm:px-6 py-16 lg:py-24 grid lg:grid-cols-[1fr_1.4fr] gap-10 lg:gap-20">
          <h2 className={H2}>What you get in the mentorship</h2>
          <dl className="divide-y divide-white/15">
            {INSIDE.map((i) => (
              <div key={i.title} className="py-6 first:pt-0">
                <dt className="text-[20px] font-extrabold">{i.title}</dt>
                <dd className="mt-2 text-[16px] leading-relaxed text-white/75">{i.text}</dd>
              </div>
            ))}
            <div className="py-6">
              <dt className="text-[20px] font-extrabold">Expert calls</dt>
              <dd className="mt-2 text-[16px] leading-relaxed text-white/75">
                Book a slot when you need help:
                <ul className="mt-4 flex flex-wrap gap-2">
                  {CALLS.map((c) => (
                    <li key={c} className="rounded-full border border-white/25 px-4 py-1.5 text-[14px] text-white">
                      {c}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>
        </section>

        {/* Existing members already have a batch. */}
        {!isMember && (
          <section className="border-t border-white/10 bg-white/[0.04]">
            <div className="mx-auto max-w-6xl px-4 sm:px-6 py-16 lg:py-24">
              <h2 className={H2}>What happens next</h2>
              <ol className="mt-9 grid md:grid-cols-3 gap-8">
                {next.map((n, i) => (
                  <li key={n.title} className="min-w-0">
                    <span
                      className={`h-10 w-10 rounded-full flex items-center justify-center font-bold ${i === 0 ? "" : "border border-white/35"}`}
                      style={i === 0 ? accent : undefined}
                    >
                      {i === 0 ? (
                        <>
                          <Check size={20} aria-hidden />
                          <span className="sr-only">Done</span>
                        </>
                      ) : (
                        i + 1
                      )}
                    </span>
                    <h3 className="mt-4 text-[19px] font-extrabold text-balance">{n.title}</h3>
                    <p className="mt-2 text-[16px] leading-relaxed text-white/75 break-words">{n.text}</p>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        )}
      </main>

      <footer className="mx-auto max-w-6xl px-4 sm:px-6 py-10 text-[14px] text-white/65">
        © {new Date().getFullYear()} Tamil Business Tribe
      </footer>
    </>
  );
}
