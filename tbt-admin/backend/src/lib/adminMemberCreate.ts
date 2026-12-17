import { isHomeUser, type AudienceFacts } from './memberAudience.js';

/**
 * What "Add member" in the admin panel does when the phone or email already
 * belongs to a live account. One person must never end up as both a /home
 * user and a separate member:
 *  - nobody holds them          → create a new member;
 *  - a /home user holds them    → upgrade that same account to a member;
 *  - a member holds them        → refuse, naming the account;
 *  - two different accounts     → refuse (phone and email belong to different people).
 * Phones are matched in every stored format and emails without case
 * (the caller looks the accounts up that way).
 */
export interface ExistingHolder extends AudienceFacts {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  memberId?: string | null;
}

export type AdminCreateDecision =
  | { action: 'create' }
  | { action: 'upgrade'; id: string }
  | { action: 'conflict'; message: string };

const label = (m: ExistingHolder) => {
  const name = [m.firstName, m.lastName].filter(Boolean).join(' ').trim() || 'another account';
  return m.memberId ? `${name} (${m.memberId})` : name;
};

export function decideAdminMemberCreate(holders: { byPhone: ExistingHolder | null; byEmail: ExistingHolder | null }): AdminCreateDecision {
  const { byPhone, byEmail } = holders;
  if (byPhone && byEmail && byPhone.id !== byEmail.id) {
    return {
      action: 'conflict',
      message: `This phone number belongs to ${label(byPhone)} and this email address to ${label(byEmail)}. Use one person's details.`,
    };
  }
  const holder = byPhone ?? byEmail;
  if (!holder) return { action: 'create' };
  if (isHomeUser(holder)) return { action: 'upgrade', id: holder.id };
  return {
    action: 'conflict',
    message: byPhone
      ? `This phone number is already registered to ${label(holder)}.`
      : `This email address is already registered to ${label(holder)}.`,
  };
}
