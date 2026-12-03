// The /home sign-in's API. Deliberately not apiClient: that client refreshes the
// member session on a 401, and /home must never touch that session.

export interface HomeDetails {
  fullName: string;
  email: string;
  state: string;
  city: string;
}

/** Answers to the survey questions; only the ones shown are sent. */
export interface HomeSurvey {
  stage: string;
  describes?: string;
  interest?: string;
  idea?: string;
  productType?: string;
  productDetail?: string;
  serviceType?: string;
  serviceDetail?: string;
  coachingType?: string;
  coachingDetail?: string;
  revenue?: string;
}

export interface HomeProfile extends HomeDetails {
  survey: HomeSurvey;
  path: string | null;
}

export interface HomeAnswers extends HomeDetails {
  survey: HomeSurvey;
  utm: Record<string, string> | null;
}

export interface HomePerson {
  phone: string;
  isMember: boolean;
  /** Null until the questions are answered. */
  profile: HomeProfile | null;
  /** What we already know, to start the form with. */
  details: Partial<HomeDetails>;
}

/** What a ZRM workshop day shows this person. Links are only sent when the day allows them. */
export type ZrmDayState = "locked" | "upcoming" | "live" | "ask" | "done" | "recording_pending";

export interface ZrmBonusVideo {
  id: string;
  title: string;
  embedUrl: string;
  thumbnailUrl: string | null;
}

/** A task to do after the session. Only listed; there is nothing to submit. */
export interface ZrmTask {
  title: string;
  detail: string | null;
}

export interface ZrmDay {
  dayNumber: number;
  title: string;
  description: string | null;
  startsAt: string | null;
  endsAt: string | null;
  state: ZrmDayState;
  answer: "yes" | "no" | null;
  verified: boolean;
  zoomJoinUrl: string | null;
  recordingEmbedUrl: string | null;
  zoomRecordingUrl: string | null;
  /** Sent only to people who said Yes (or were marked attended). */
  tasks: ZrmTask[];
  bonusVideos: ZrmBonusVideo[];
}

export interface ZrmView {
  run: { id: string; title: string; subtitle: string | null } | null;
  serverNow: string;
  days: ZrmDay[];
}

/** The /home hero: public, the same for everyone. */
export interface ZrmHero {
  serverNow: string;
  heroImageUrl: string | null;
  /** 'session': the next day of the live workshop. 'batch': Day 1 of the next one. Null: none scheduled yet. */
  next: { kind: "session" | "batch"; runTitle: string; dayNumber: number; title: string; startsAt: string } | null;
  liveNow: { runTitle: string; dayNumber: number; title: string; endsAt: string } | null;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/home${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not connect. Please check your internet and try again.");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw new Error(typeof json?.error === "string" ? json.error : "Something went wrong. Please try again.");
  }
  return json.data as T;
}

export const homeService = {
  me: () => call<HomePerson | null>("GET", "/me"),
  sendCode: (phone: string) => call<{ phone: string }>("POST", "/code", { phone }),
  verify: (phone: string, code: string) => call<HomePerson>("POST", "/verify", { phone, code }),
  saveProfile: (answers: HomeAnswers) => call<HomePerson>("PUT", "/profile", answers),
  savePath: (path: string) => call<{ path: string }>("PUT", "/path", { path }),
  logout: () => call<null>("POST", "/logout", {}),
  zrm: () => call<ZrmView>("GET", "/zrm"),
  hero: () => call<ZrmHero>("GET", "/zrm/hero"),
  answerZrm: (dayNumber: number, attended: boolean) =>
    call<ZrmView>("POST", `/zrm/days/${dayNumber}/answer`, { attended }),
};
