import { describe, expect, it } from 'vitest';
import { parsePollInput, parsePollVote, pollBody, pollJson, type ChatPoll } from './chatPollLogic.js';

const POLL: ChatPoll = {
  question: 'Call time?',
  allowMultiple: true,
  options: [{ id: '1', text: 'Morning' }, { id: '2', text: 'Evening' }],
};

describe('parsePollInput', () => {
  it('trims, drops empty options and numbers the rest', () => {
    expect(parsePollInput({ question: ' Call time? ', options: [' Morning', '', 'Evening ', '  '] })).toEqual({ ok: true, value: POLL });
    const single = parsePollInput({ question: 'Q', options: ['a', 'b'], allowMultiple: false });
    expect(single.ok && single.value.allowMultiple).toBe(false);
  });

  it.each([
    [null, 'Enter a question'],
    [{ question: '  ', options: ['a', 'b'] }, 'Enter a question'],
    [{ question: 'x'.repeat(256), options: ['a', 'b'] }, 'at most 255'],
    [{ question: 'Q', options: ['a', ' '] }, 'at least 2'],
    [{ question: 'Q', options: 'ab' }, 'at least 2'],
    [{ question: 'Q', options: Array.from({ length: 13 }, (_, i) => `o${i}`) }, 'at most 12'],
    [{ question: 'Q', options: ['a', 'x'.repeat(101)] }, 'at most 100'],
    [{ question: 'Q', options: ['Yes', ' yes'] }, 'different'],
    [{ question: 'Q', options: [1, 2] }, 'at least 2'],
  ])('rejects %#', (input, message) => {
    const r = parsePollInput(input);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toContain(message);
  });
});

describe('parsePollVote', () => {
  it('accepts known options once each, and an empty list', () => {
    expect(parsePollVote(POLL, ['2', '1', '2'])).toEqual({ ok: true, value: ['2', '1'] });
    expect(parsePollVote(POLL, [])).toEqual({ ok: true, value: [] });
  });
  it('rejects unknown options, non-lists and several answers in a one-answer poll', () => {
    expect(parsePollVote(POLL, ['9']).ok).toBe(false);
    expect(parsePollVote(POLL, [1]).ok).toBe(false);
    expect(parsePollVote(POLL, undefined).ok).toBe(false);
    expect(parsePollVote({ ...POLL, allowMultiple: false }, ['1', '2']).ok).toBe(false);
    expect(parsePollVote({ ...POLL, allowMultiple: false }, ['2']).ok).toBe(true);
  });
});

it('pollJson lists voters per option and counts people, not answers', () => {
  const v = (option_id: string, member_id: string, first_name: string | null) =>
    ({ option_id, member_id, first_name, last_name: null, profile_photo_url: null });
  const json = pollJson(POLL, [v('1', 'a', 'Asha'), v('2', 'a', 'Asha'), v('2', 'b', null)]);
  expect(json.totalVoters).toBe(2);
  expect(json.options.map((o) => o.voters.map((x) => x.name))).toEqual([['Asha'], ['Asha', 'Member']]);
  expect(pollBody(POLL)).toBe('📊 Call time?');
});
