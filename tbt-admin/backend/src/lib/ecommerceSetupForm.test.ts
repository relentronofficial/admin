import { describe, expect, it, vi } from 'vitest';
import { courseSetupFormBlocks, requiresSetupForm, setupFormBlocks, validateSetupForm, normalizeWebsiteUrl, normalizeDomainName } from './ecommerceSetupForm.js';

const valid = {
  fullName: '  Priya  Kumar ', email: 'Shop@Example.com ', companyName: 'Priya Crafts', phone: '+91 98765 43210',
  address: '', streetAddress: '12 Gandhi St', country: 'in', city: 'Madurai', state: 'Tamil Nadu', postalCode: '625001',
};

describe('Shopify Tech Setup Form — which course needs it', () => {
  it('is the E-commerce (Product) mentorship course only', () => {
    expect(requiresSetupForm({ courseType: 'mentorship', module: 'Product' })).toBe(true);
    expect(requiresSetupForm({ courseType: null, module: 'product' })).toBe(true);
    expect(requiresSetupForm({ courseType: 'mentorship', module: 'Service' })).toBe(false);
    expect(requiresSetupForm({ courseType: 'mentorship', module: 'Coaching' })).toBe(false);
    expect(requiresSetupForm({ courseType: 'mini_course', module: 'Product' })).toBe(false);
    expect(requiresSetupForm(null)).toBe(false);
  });
});

describe('Shopify Tech Setup Form — fields', () => {
  it('accepts the four required fields and cleans the rest', () => {
    const v = validateSetupForm(valid);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.data).toMatchObject({
        fullName: 'Priya Kumar', email: 'shop@example.com', country: 'IN', address: null, postalCode: '625001',
      });
    }
  });

  it('only the four required fields must be filled', () => {
    const v = validateSetupForm({ fullName: 'Priya', email: 'a@b.co', companyName: 'X', phone: '9876543210' });
    expect(v.ok).toBe(true);
  });

  it('names each missing or wrong field', () => {
    const v = validateSetupForm({ fullName: '', email: 'nope', companyName: ' ', phone: '12', country: 'India', postalCode: '#' });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(Object.keys(v.errors).sort()).toEqual(['companyName', 'country', 'email', 'fullName', 'phone', 'postalCode']);
  });
});

describe('Shopify Tech Setup Form — "Do you have an existing e-commerce website?"', () => {
  it('Yes: needs only the website URL and domain name', () => {
    const v = validateSetupForm({ hasExistingStore: true, websiteUrl: 'mystore.com/shop', domainName: 'https://www.MyStore.com/' });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.data).toMatchObject({
        hasExistingStore: true, websiteUrl: 'https://mystore.com/shop', domainName: 'mystore.com',
        fullName: null, email: null, companyName: null, phone: null, country: null,
      });
    }
  });

  it('Yes: ignores the long-form fields even if they are sent', () => {
    const v = validateSetupForm({ hasExistingStore: true, websiteUrl: 'https://a.in', domainName: 'a.in', fullName: '', email: 'nope' });
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.data.email).toBeNull();
  });

  it('Yes: names a missing or wrong URL / domain', () => {
    const missing = validateSetupForm({ hasExistingStore: true });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(Object.keys(missing.errors).sort()).toEqual(['domainName', 'websiteUrl']);
    const wrong = validateSetupForm({ hasExistingStore: true, websiteUrl: 'not a site', domainName: 'localhost' });
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.errors.websiteUrl).toMatch(/valid/);
  });

  it('No: needs the full form, and records the answer', () => {
    expect(validateSetupForm({ hasExistingStore: false }).ok).toBe(false);
    const v = validateSetupForm({ hasExistingStore: false, fullName: 'Priya', email: 'a@b.co', companyName: 'X', phone: '9876543210' });
    expect(v.ok && v.data.hasExistingStore).toBe(false);
    if (v.ok) expect(v.data.websiteUrl).toBeNull();
  });

  it('an older page that does not send the answer still uses the full form', () => {
    const v = validateSetupForm({ fullName: 'Priya', email: 'a@b.co', companyName: 'X', phone: '9876543210' });
    expect(v.ok && v.data.hasExistingStore).toBeNull();
    expect(validateSetupForm({ websiteUrl: 'a.in', domainName: 'a.in' }).ok).toBe(false);
  });

  it('refuses an answer that is not yes or no', () => {
    const v = validateSetupForm({ hasExistingStore: 'yes' });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(Object.keys(v.errors)).toEqual(['hasExistingStore']);
  });

  it('cleans website addresses and domains', () => {
    expect(normalizeWebsiteUrl('shop.example.co.in')).toBe('https://shop.example.co.in');
    expect(normalizeWebsiteUrl('http://example.com/')).toBe('http://example.com');
    expect(normalizeWebsiteUrl('ftp://example.com')).toBeNull();
    expect(normalizeWebsiteUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeWebsiteUrl('example')).toBeNull();
    expect(normalizeDomainName('WWW.Example.com')).toBe('example.com');
    expect(normalizeDomainName('https://example.com:8080/x')).toBe('example.com');
    expect(normalizeDomainName('example')).toBeNull();
    expect(normalizeDomainName('-bad-.com')).toBeNull();
  });
});

describe('Shopify Tech Setup Form — the video gate', () => {
  it('blocks the e-commerce course until a submission is on file', async () => {
    const none = { $queryRawUnsafe: vi.fn(async () => []) };
    expect(await setupFormBlocks(none, 'm', { courseType: 'mentorship', module: 'Product' })).toBe(true);
    const done = { $queryRawUnsafe: vi.fn(async () => [{ '?column?': 1 }]) };
    expect(await setupFormBlocks(done, 'm', { courseType: 'mentorship', module: 'Product' })).toBe(false);
  });

  it('never queries for other courses', async () => {
    const db = { $queryRawUnsafe: vi.fn(async () => []) };
    expect(await setupFormBlocks(db, 'm', { courseType: 'mentorship', module: 'Service' })).toBe(false);
    expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
  });

  it('looks the course up by id for progress and playback', async () => {
    const db = { $queryRawUnsafe: vi.fn().mockResolvedValueOnce([{ course_type: 'mentorship', module: 'Product' }]).mockResolvedValueOnce([]) };
    expect(await courseSetupFormBlocks(db, 'm', 'c')).toBe(true);
  });
});
