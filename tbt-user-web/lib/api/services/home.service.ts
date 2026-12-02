// The /home sign-in's API. Deliberately not apiClient: that client refreshes the
// member session on a 401, and /home must never touch that session.

export interface HomeDetails {
  fullName: string;
  email: string;
  state: string;
  city: string;
  currentLocation: string;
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
};
