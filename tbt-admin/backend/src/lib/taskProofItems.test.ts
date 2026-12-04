import { describe, expect, it } from 'vitest';
import { MAX_PROOF_ITEMS, normalizeProofItems, safeHttpUrl, storedProofItems } from './taskProofItems.js';

describe('safeHttpUrl', () => {
  it('accepts http(s), adds https to bare domains, refuses other schemes', () => {
    expect(safeHttpUrl('https://a.com/x')).toBe('https://a.com/x');
    expect(safeHttpUrl('drive.google.com/file/1')).toBe('https://drive.google.com/file/1');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('mailto:a@b.c')).toBeNull();
    expect(safeHttpUrl('  ')).toBeNull();
    expect(safeHttpUrl(42)).toBeNull();
  });
});

describe('normalizeProofItems', () => {
  it('keeps several files and links in order, with their details', () => {
    const r = normalizeProofItems([
      { kind: 'file', url: 'https://cdn.x/a.webp', name: 'shop.png', mimeType: 'image/webp', size: 1234 },
      { kind: 'link', url: 'youtu.be/abc', name: 'My video' },
      { kind: 'file', url: 'https://cdn.x/b.mp4', name: 'demo.mp4', mimeType: 'video/mp4', size: 99_000_000 },
      { kind: 'file', url: 'https://cdn.x/c.pdf', name: 'plan.pdf', mimeType: 'application/pdf' },
    ]);
    expect(r).toEqual({
      ok: true,
      items: [
        { kind: 'file', url: 'https://cdn.x/a.webp', name: 'shop.png', mimeType: 'image/webp', size: 1234 },
        { kind: 'link', url: 'https://youtu.be/abc', name: 'My video', mimeType: null, size: null },
        { kind: 'file', url: 'https://cdn.x/b.mp4', name: 'demo.mp4', mimeType: 'video/mp4', size: 99_000_000 },
        { kind: 'file', url: 'https://cdn.x/c.pdf', name: 'plan.pdf', mimeType: 'application/pdf', size: null },
      ],
    });
  });

  it('treats nothing as an empty list and merges duplicate links', () => {
    expect(normalizeProofItems(undefined)).toEqual({ ok: true, items: [] });
    const r = normalizeProofItems([{ kind: 'link', url: 'https://a.com' }, { kind: 'link', url: 'https://a.com' }]);
    expect(r.ok && r.items).toHaveLength(1);
  });

  it('refuses bad input instead of dropping it silently', () => {
    expect(normalizeProofItems('x')).toMatchObject({ ok: false });
    expect(normalizeProofItems([{ kind: 'file', url: 'javascript:alert(1)' }])).toMatchObject({ ok: false, message: expect.stringMatching(/Item 1/) });
    expect(normalizeProofItems([{ kind: 'photo', url: 'https://a.com' }])).toMatchObject({ ok: false });
    const many = Array.from({ length: MAX_PROOF_ITEMS + 1 }, (_, i) => ({ kind: 'link', url: `https://a.com/${i}` }));
    expect(normalizeProofItems(many)).toMatchObject({ ok: false, message: expect.stringMatching(/at most/) });
  });

  it('strips control characters and trims long names', () => {
    const r = normalizeProofItems([{ kind: 'file', url: 'https://a.com/f', name: `a\u0000b${'x'.repeat(300)}` }]);
    expect(r.ok && r.items[0].name).toMatch(/^ab/);
    expect(r.ok && r.items[0].name!.length).toBe(200);
  });
});

describe('storedProofItems', () => {
  it('returns the saved list', () => {
    expect(storedProofItems([{ kind: 'link', url: 'https://a.com' }], 'https://a.com', 'link')).toHaveLength(1);
  });
  it('turns an older single proof_url into one item', () => {
    expect(storedProofItems(null, 'https://cdn.x/a.pdf', 'file')).toEqual([{ kind: 'file', url: 'https://cdn.x/a.pdf', name: null, mimeType: null, size: null }]);
    expect(storedProofItems(null, 'https://youtu.be/a', 'video')[0].kind).toBe('link');
    expect(storedProofItems(null, null, 'text')).toEqual([]);
  });
});
