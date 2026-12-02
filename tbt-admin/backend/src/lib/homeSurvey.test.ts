import { describe, expect, it } from 'vitest';
import { cleanSurvey, cleanUtm, COACHING_TYPES, PLANNING, SERVICE_TYPES, STAGES } from './homeSurvey.js';

describe('cleanSurvey', () => {
  it('needs a stage, and what they want to start when planning', () => {
    expect(cleanSurvey({})).toBeNull();
    expect(cleanSurvey({ stage: 'Something else' })).toBeNull();
    expect(cleanSurvey({ stage: PLANNING })).toBeNull();
    expect(
      cleanSurvey({ stage: PLANNING, interest: 'Freelancing', idea: '  Logo design  ', describes: 'I sell a product', revenue: '₹3,00,000+' }),
    ).toEqual({ stage: PLANNING, interest: 'Freelancing', idea: 'Logo design' });
  });

  it('needs what describes them once running, and keeps only that branch', () => {
    expect(cleanSurvey({ stage: STAGES[2] })).toBeNull();
    expect(
      cleanSurvey({
        stage: STAGES[2], describes: 'I sell a product', interest: 'Freelancing',
        serviceType: SERVICE_TYPES[0], productType: 'Home & Kitchen', productDetail: 'x',
      }),
    ).toEqual({ stage: STAGES[2], describes: 'I sell a product', productType: 'Home & Kitchen' });
    expect(
      cleanSurvey({ stage: STAGES[3], describes: 'I offer a service', serviceType: SERVICE_TYPES[9], serviceDetail: 'Drone shoots', revenue: '₹3,00,000+' }),
    ).toEqual({ stage: STAGES[3], describes: 'I offer a service', serviceType: SERVICE_TYPES[9], serviceDetail: 'Drone shoots', revenue: '₹3,00,000+' });
    expect(
      cleanSurvey({ stage: STAGES[1], describes: 'I run coaching / training', coachingType: COACHING_TYPES[9], coachingDetail: '' }),
    ).toEqual({ stage: STAGES[1], describes: 'I run coaching / training', coachingType: COACHING_TYPES[9] });
  });

  it('refuses an option that is not on the form, and very long text', () => {
    expect(cleanSurvey({ stage: STAGES[1], describes: 'I sell a product', productType: 'Cars' })).toBeNull();
    expect(cleanSurvey({ stage: STAGES[1], describes: 'I sell a product', revenue: '1 crore' })).toBeNull();
    expect(cleanSurvey({ stage: PLANNING, interest: 'Freelancing', idea: 'x'.repeat(1001) })).toBeNull();
  });
});

describe('cleanUtm', () => {
  it('keeps known keys only', () => {
    expect(cleanUtm({ utm_source: ' fb ', utm_ad_id: '1'.repeat(300), other: 'x', utm_medium: 5 })).toEqual({
      utm_source: 'fb',
      utm_ad_id: '1'.repeat(200),
    });
    expect(cleanUtm({ other: 'x' })).toBeNull();
    expect(cleanUtm('utm_source=fb')).toBeNull();
    expect(cleanUtm(null)).toBeNull();
  });
});
