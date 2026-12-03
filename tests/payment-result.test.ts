import { describe, expect, it, afterEach } from '@jest/globals';
import { paymentResultHtml, paymentResultUrl } from '../src/modules/payments/payment-result.js';
import { androidAppAssociation, appleAppAssociation, paymentAppFallbackHtml } from '../src/modules/payments/payment-app-link.js';

const original = process.env.PAYMENT_RETURN_URL;
afterEach(() => {
  if (original === undefined) delete process.env.PAYMENT_RETURN_URL;
  else process.env.PAYMENT_RETURN_URL = original;
});

describe('payment return pages', () => {
  it('preserves configured URL parameters and includes the verified outcome', () => {
    process.env.PAYMENT_RETURN_URL = 'https://example.org/payment-result?source=checkout';
    const result = new URL(paymentResultUrl('failed', 'book', 'ref-123'));
    expect(result.searchParams.get('source')).toBe('checkout');
    expect(result.searchParams.get('status')).toBe('failed');
    expect(result.searchParams.get('reference')).toBe('ref-123');
  });

  it('supports Flutter hash routes', () => {
    process.env.PAYMENT_RETURN_URL = 'https://example.org/#/payment-result';
    const result = new URL(paymentResultUrl('success', 'subscription', 'sub-123'));
    expect(result.hash).toBe('#/payment-result?status=success&type=subscription&reference=sub-123');
  });

  it('renders all outcomes and treats unrecognized input as pending without reflecting it', () => {
    expect(paymentResultHtml('success')).toContain('Payment completed');
    expect(paymentResultHtml('failed')).toContain('Payment not confirmed');
    expect(paymentResultHtml('pending')).toContain('Payment awaiting confirmation');
    expect(paymentResultHtml('<script>alert(1)</script>')).not.toContain('<script>');
    expect(paymentResultHtml(undefined)).toContain('Payment awaiting confirmation');
  });

  it('associates signed apps and restricts iOS to the payment handoff path', () => {
    const fingerprint = Array(32).fill('A3').join(':');
    expect(androidAppAssociation({
      ANDROID_APP_PACKAGE: 'com.example.app',
      ANDROID_APP_SHA256_FINGERPRINTS: fingerprint,
    })?.[0]?.target).toMatchObject({
      package_name: 'com.example.app',
      sha256_cert_fingerprints: [fingerprint],
    });
    expect(androidAppAssociation({ ANDROID_APP_PACKAGE: 'com.example.app', ANDROID_APP_SHA256_FINGERPRINTS: 'invalid' })).toBeNull();
    expect(appleAppAssociation({ IOS_ASSOCIATED_APP_ID: 'A1B2C3D4E5.com.example.app' }))
      .toEqual({ applinks: { details: [{ appIDs: ['A1B2C3D4E5.com.example.app'], components: [{ '/': '/payment-complete' }] }] } });
    expect(appleAppAssociation({})).toBeNull();
  });

  it('offers the appropriate website destination when the app does not open', () => {
    expect(paymentAppFallbackHtml('book')).toContain('Read in the mobile app');
    expect(paymentAppFallbackHtml('book')).toContain('https://mfni.church/portal/#/payment-history');
    expect(paymentAppFallbackHtml('subscription')).toContain('https://mfni.church/portal/#/subscriptions');
    expect(paymentAppFallbackHtml('<script>')).not.toContain('<script>');
  });
});
