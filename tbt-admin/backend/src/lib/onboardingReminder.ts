/**
 * Reminder pop-up for members who have not finished the onboarding form
 * (the profile, photo, KYC document and videos it requires).
 *
 * Who: anyone signed in whose form is not yet submitted: verification status
 * `awaiting_kyc` (never submitted) or `changes_requested` (sent back to fix).
 * It stops for good once the form is submitted (under_review / verified) or
 * rejected, and never shows to a blocked account.
 *
 * How often: at most REMINDERS_PER_DAY times per IST day, at least
 * MIN_GAP_MINUTES apart, every day they use the app, until it is done. The
 * count is kept on the server, so a second tab or device can't add extra ones.
 */
export const REMINDERS_PER_DAY = 5;
export const MIN_GAP_MINUTES = 150; // 2½ h: five spread over a waking day

const BLOCKED_STATUSES = ['inactive', 'suspended', 'paused'];
const STILL_TO_DO = ['awaiting_kyc', 'changes_requested'];

export function needsOnboardingReminder(m: { status?: string | null; verificationStatus?: string | null } | null | undefined): boolean {
  if (!m || BLOCKED_STATUSES.includes(m.status ?? '')) return false;
  return STILL_TO_DO.includes(m.verificationStatus ?? 'awaiting_kyc');
}

/** Whether a reminder may show now, given today's count and the last one. */
export function reminderDue(input: { shownToday: number; lastShownAt: Date | string | null; now: Date }): boolean {
  if (input.shownToday >= REMINDERS_PER_DAY) return false;
  if (!input.lastShownAt) return true;
  return input.now.getTime() - new Date(input.lastShownAt).getTime() >= MIN_GAP_MINUTES * 60_000;
}

/** IST calendar date, e.g. "2026-12-17": the reminder day. */
export function istDay(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

// What the member sees for each missing item, grouped so the list stays short.
const LABELS: Record<string, string> = {
  profilePhotoUrl: 'Profile photo',
  firstName: 'Your name', lastName: 'Your name', dob: 'Date of birth', gender: 'Gender',
  state: 'Location (state, city, pincode)', city: 'Location (state, city, pincode)', pincode: 'Location (state, city, pincode)',
  businessName: 'Business details', businessStartedFrom: 'Business details', teamSize: 'Business details',
  businessAddress: 'Business details', annualTurnover: 'Business details', productServiceType: 'Business details',
  gstNumber: 'GST number',
  revenueGoalAfterTbt: 'Your goals', goalAfter90Days: 'Your goals', preferredSessionMode: 'Your goals',
  hasWebsite: 'Website & social media', weeklyWebsiteOrders: 'Website & social media',
  instagramLink: 'Website & social media', instagramStats: 'Website & social media', facebookStats: 'Website & social media',
  marketingChannels: 'Marketing details', marketingChannelName: 'Marketing details',
  hasMarketingTeam: 'Marketing details', marketingTeamDetails: 'Marketing details',
  hasVideoEditing: 'Marketing details', videoEditingDetails: 'Marketing details',
  currentChallenges: 'Your top 3 challenges',
};

/** The short list of what is still to do, in form order, without repeats. */
export function reminderItems(check: {
  missingFields: string[]; hasDocument: boolean; unwatchedVideoSteps: string[];
}, verificationStatus?: string | null): string[] {
  const items: string[] = [];
  const add = (s: string) => { if (!items.includes(s)) items.push(s); };
  for (const f of check.missingFields) add(LABELS[f] ?? 'Other required details');
  if (!check.hasDocument) add('ID document (KYC)');
  if (check.unwatchedVideoSteps.length) add('Onboarding videos');
  if (!items.length) add(verificationStatus === 'changes_requested' ? 'Re-submit your form for review' : 'Submit your form for review');
  return items;
}
