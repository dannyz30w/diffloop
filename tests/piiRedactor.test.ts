import { describe, expect, it } from 'vitest';
import { createPiiRedactorSession, isValidLuhn, redactPii } from '../src/core/piiRedactor';

describe('piiRedactor', () => {
  it('redacts emails, US/intl phones, SSNs, order IDs, and custom org terms deterministically', () => {
    const input =
      'Customer sarah.chen@example.com called from 555-019-2834 or +44 20 7946 0958 about #ORD-88421 (ticket ZEND-12345). SSN 123-45-6789. Org: AcmeSecretCorp.';

    const { redactedText, report } = redactPii(input, ['AcmeSecretCorp']);

    expect(redactedText).toContain('[EMAIL_1]');
    expect(redactedText).toContain('[PHONE_1]');
    expect(redactedText).toContain('[PHONE_2]');
    expect(redactedText).toContain('[ORDER_1]');
    expect(redactedText).toContain('[ORDER_2]');
    expect(redactedText).toContain('[SSN_1]');
    expect(redactedText).toContain('[TERM_1]');
    expect(redactedText).not.toContain('sarah.chen@example.com');
    expect(redactedText).not.toContain('555-019-2834');
    expect(redactedText).not.toContain('123-45-6789');
    expect(redactedText).not.toContain('ORD-88421');
    expect(redactedText).not.toContain('AcmeSecretCorp');

    expect(report.totalRedacted).toBe(7);
    expect(report.counts).toEqual({
      email: 1,
      phone: 2,
      ssn: 1,
      creditCard: 0,
      orderId: 2,
      customTerm: 1,
    });
  });

  it('redacts Luhn-valid credit cards ONLY and leaves Luhn-invalid 16-digit numbers untouched', () => {
    // 4111-1111-1111-1111 passes Luhn; 4111-1111-1111-1112 fails Luhn
    expect(isValidLuhn('4111111111111111')).toBe(true);
    expect(isValidLuhn('4111111111111112')).toBe(false);

    const input =
      'Valid card: 4111 1111 1111 1111. Random tracking ref: 4111-1111-1111-1112 and 9876543210123456.';
    const { redactedText, report } = redactPii(input);

    expect(redactedText).toContain('Valid card: [CARD_1].');
    expect(redactedText).toContain('4111-1111-1111-1112');
    expect(redactedText).toContain('9876543210123456');
    expect(report.counts.creditCard).toBe(1);
    expect(report.counts.phone).toBe(0);
    expect(report.totalRedacted).toBe(1);
  });

  it('is strictly idempotent on repeated invocations and handles colliding custom terms', () => {
    const raw =
      'Email sarah.chen@example.com for ORD-88421. Manual tokens [NAME_1] at [ADDRESS_1] for [ID_1]. Also note EMAIL and ORDER internal words.';
    const pass1 = redactPii(raw, ['EMAIL', 'ORDER', 'NAME', 'ADDRESS', 'ID', 'ProjectApollo']);
    const pass2 = redactPii(pass1.redactedText, [
      'EMAIL',
      'ORDER',
      'NAME',
      'ADDRESS',
      'ID',
      'ProjectApollo',
    ]);

    expect(pass2.redactedText).toBe(pass1.redactedText);
    expect(pass2.report.totalRedacted).toBe(0);
    expect(pass1.redactedText).toContain('[EMAIL_1]');
    expect(pass1.redactedText).toContain('[ORDER_1]');
    expect(pass1.redactedText).toContain('[NAME_1]');
    expect(pass1.redactedText).toContain('[ADDRESS_1]');
    expect(pass1.redactedText).toContain('[ID_1]');
    expect(pass1.redactedText).toContain('[TERM_1]');
  });

  it('shares consistent placeholder numbering across fields in a redactor session', () => {
    const session = createPiiRedactorSession(['InternalCodename']);
    const ctx = session.redact('Ticket ORD-88421 from sarah.chen@example.com');
    const reply = session.redact('Hi sarah.chen@example.com, refund for ORD-88421 is ready.');

    expect(ctx.redactedText).toBe('Ticket [ORDER_1] from [EMAIL_1]');
    expect(reply.redactedText).toBe('Hi [EMAIL_1], refund for [ORDER_1] is ready.');
  });

  it('avoids false positives on technical standards (ISO-9001, UTF-8) while redacting contextual bare 10-digit phones', () => {
    const input =
      'Compliant with ISO-9001 and RFC-4180 (timestamp 1700000000). Callback phone: 5550192834 for ticket ZEND-12345.';
    const { redactedText, report } = redactPii(input);

    expect(redactedText).toContain('ISO-9001');
    expect(redactedText).toContain('RFC-4180');
    expect(redactedText).toContain('1700000000');
    expect(redactedText).toContain('[PHONE_1]');
    expect(redactedText).toContain('[ORDER_1]');
    expect(redactedText).not.toContain('5550192834');
    expect(redactedText).not.toContain('ZEND-12345');
    expect(report.counts.phone).toBe(1);
    expect(report.counts.orderId).toBe(1);
  });

  it('processes 50KB input quickly (< 150ms)', () => {
    const chunk =
      'Customer sarah.chen@example.com asked about ORD-88421 and called 555-019-2834. ';
    const largeInput = chunk.repeat(700); // ~53KB
    expect(largeInput.length).toBeGreaterThan(50000);

    const start = performance.now();
    const { redactedText, report } = redactPii(largeInput, ['InternalOrg']);
    const elapsed = performance.now() - start;

    expect(report.counts.email).toBe(700);
    expect(report.counts.orderId).toBe(700);
    expect(report.counts.phone).toBe(700);
    expect(redactedText).not.toContain('sarah.chen@example.com');
    expect(elapsed).toBeLessThan(150);
  });
});
