// Pure rules for group-chat polls (WhatsApp-style). A poll is stored on its
// message (chat_group_messages.poll); votes are in chat_group_poll_votes.
// No Prisma/config imports, so it is unit-tested without a database. DB work
// lives in modules/chat-groups/controller.ts.

export const POLL_QUESTION_MAX = 255;
export const POLL_OPTION_MAX = 100;
export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 12;

export interface ChatPoll {
  question: string;
  allowMultiple: boolean;
  options: Array<{ id: string; text: string }>;
}

export interface PollVoteRow {
  option_id: string;
  member_id: string;
  first_name: string | null;
  last_name: string | null;
  profile_photo_url: string | null;
}

type Result<T> = { ok: true; value: T } | { ok: false; message: string };

/** Validate a new poll sent by a client. Empty options are dropped. */
export function parsePollInput(raw: unknown): Result<ChatPoll> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const question = typeof input.question === 'string' ? input.question.trim() : '';
  if (!question) return { ok: false, message: 'Enter a question for the poll.' };
  if (question.length > POLL_QUESTION_MAX) {
    return { ok: false, message: `The question can be at most ${POLL_QUESTION_MAX} characters.` };
  }
  const texts = (Array.isArray(input.options) ? input.options : [])
    .map((o) => (typeof o === 'string' ? o.trim() : ''))
    .filter(Boolean);
  if (texts.length < POLL_MIN_OPTIONS) return { ok: false, message: `Add at least ${POLL_MIN_OPTIONS} options.` };
  if (texts.length > POLL_MAX_OPTIONS) return { ok: false, message: `A poll can have at most ${POLL_MAX_OPTIONS} options.` };
  if (texts.some((t) => t.length > POLL_OPTION_MAX)) {
    return { ok: false, message: `Each option can be at most ${POLL_OPTION_MAX} characters.` };
  }
  if (new Set(texts.map((t) => t.toLowerCase())).size !== texts.length) {
    return { ok: false, message: 'Each option must be different.' };
  }
  return {
    ok: true,
    value: {
      question,
      // WhatsApp's default: several answers allowed unless switched off.
      allowMultiple: input.allowMultiple !== false,
      options: texts.map((text, i) => ({ id: String(i + 1), text })),
    },
  };
}

/** Validate a vote: the member's full selection. An empty list withdraws it. */
export function parsePollVote(poll: ChatPoll, raw: unknown): Result<string[]> {
  if (!Array.isArray(raw)) return { ok: false, message: 'optionIds required.' };
  const ids = [...new Set(raw)];
  const known = new Set(poll.options.map((o) => o.id));
  if (!ids.every((id) => typeof id === 'string' && known.has(id))) {
    return { ok: false, message: 'That option is not in this poll.' };
  }
  if (!poll.allowMultiple && ids.length > 1) {
    return { ok: false, message: 'Only one answer is allowed in this poll.' };
  }
  return { ok: true, value: ids as string[] };
}

/**
 * The message text stored with a poll. Chat lists, quotes, pins, search,
 * notifications and app versions without polls all show it.
 */
export const pollBody = (poll: ChatPoll): string => `📊 ${poll.question}`;

/** Poll as sent to clients: options with their voters, oldest vote first. */
export function pollJson(poll: ChatPoll, votes: PollVoteRow[]) {
  return {
    question: poll.question,
    allowMultiple: poll.allowMultiple,
    totalVoters: new Set(votes.map((v) => v.member_id)).size,
    options: poll.options.map((o) => ({
      id: o.id,
      text: o.text,
      voters: votes
        .filter((v) => v.option_id === o.id)
        .map((v) => ({
          memberId: v.member_id,
          name: [v.first_name, v.last_name].filter(Boolean).join(' ') || 'Member',
          profilePhotoUrl: v.profile_photo_url,
        })),
    })),
  };
}
