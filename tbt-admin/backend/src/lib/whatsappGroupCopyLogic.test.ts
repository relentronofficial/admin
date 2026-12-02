import { describe, expect, it } from 'vitest';
import { BODY_LIMIT, decideQueued, nameValue, templateBodyFor, templateNameFor } from './whatsappGroupCopyLogic.js';

describe('templateBodyFor', () => {
  it('greets by name and keeps the message, with WhatsApp formatting', () => {
    expect(templateBodyFor('*Day 17*\r\nToday: post your reel.')).toEqual({
      ok: true,
      text: 'Vanakkam {{1}},\n\n*Day 17*\nToday: post your reel.',
    });
  });

  it('removes text WhatsApp would read as a variable, and extra blank lines and spaces', () => {
    const r = templateBodyFor('  Use {{code}}\n\n\n\nnext\tline      here ');
    expect(r).toEqual({ ok: true, text: 'Vanakkam {{1}},\n\nUse code\n\nnext line   here' });
  });

  it('refuses an empty or too long message', () => {
    expect(templateBodyFor(' \n ').ok).toBe(false);
    const long = templateBodyFor('x'.repeat(BODY_LIMIT));
    expect(long.ok).toBe(false);
    expect(!long.ok && long.reason).toMatch(/Too long/);
    expect(templateBodyFor('x'.repeat(BODY_LIMIT - 'Vanakkam {{1}},\n\n'.length)).ok).toBe(true);
  });
});

describe('templateNameFor', () => {
  const id = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
  it('is a valid WhatsApp name that changes when the wording changes', () => {
    const a = templateNameFor(id, 'one');
    expect(a).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(a.startsWith('tbt_day_1b2c3d4e5f60_')).toBe(true);
    expect(templateNameFor(id, 'one')).toBe(a);
    expect(templateNameFor(id, 'two')).not.toBe(a);
  });
});

describe('nameValue', () => {
  it('uses the first name on one line, never empty', () => {
    expect(nameValue(' Priya \n K ')).toBe('Priya K');
    expect(nameValue('')).toBe('Friend');
    expect(nameValue(null)).toBe('Friend');
  });
});

describe('decideQueued', () => {
  const today = '2026-12-02';
  it('sends once approved, waits for approval during the day, then misses', () => {
    expect(decideQueued({ status: 'APPROVED', reason: null }, today, today)).toEqual({ action: 'send' });
    expect(decideQueued({ status: 'PENDING', reason: null }, today, today)).toEqual({ action: 'wait' });
    expect(decideQueued(null, today, today)).toEqual({ action: 'wait' });
    expect(decideQueued({ status: 'PENDING', reason: null }, '2026-12-01', today).action).toBe('miss');
  });
  it('fails at once when the template cannot be sent', () => {
    expect(decideQueued({ status: 'REJECTED', reason: 'INVALID_FORMAT' }, today, today)).toEqual({ action: 'fail', reason: 'INVALID_FORMAT' });
    expect(decideQueued({ status: 'TOO_LONG', reason: 'Too long' }, today, today).action).toBe('fail');
  });
});
