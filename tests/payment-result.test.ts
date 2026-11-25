import { describe, expect, it, afterEach } from '@jest/globals';
import { paymentResultHtml, paymentResultUrl } from '../src/modules/payments/payment-result.js';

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
});
