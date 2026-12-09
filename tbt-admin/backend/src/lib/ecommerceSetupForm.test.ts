import { describe, expect, it, vi } from 'vitest';
import { courseSetupFormBlocks, requiresSetupForm, setupFormBlocks, validateSetupForm } from './ecommerceSetupForm.js';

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
