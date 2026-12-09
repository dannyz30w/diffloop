import { describe, expect, it } from 'vitest';
import { computeDiff, normalizeText, shouldCapture } from '../src/core/diffEngine';

describe('diffEngine', () => {
  it('normalizes CRLF and LF identically so line ending differences do not trigger noise', () => {
    const crlf = 'Line one\r\nLine two\r\nLine three';
    const lf = 'Line one\nLine two\nLine three';

    expect(normalizeText(crlf)).toBe(lf);
    const result = computeDiff(crlf, lf);
    expect(result.changeRatio).toBe(0);
    expect(shouldCapture(crlf, lf)).toBe(false);
  });

  it('filters <5% noise edits unless forcePin is true', () => {
    const base =
      'Thank you for reaching out to our customer support team regarding your recent order. We are reviewing your account details right now and will get back to you shortly.';
    const tinyEdit =
      'Thank you for reaching out to our customer support team regarding your recent order. We are reviewing your account details right now and will get back to you shortly!';

    const diff = computeDiff(base, tinyEdit);
    expect(diff.changeRatio).toBeGreaterThan(0);
    expect(diff.changeRatio).toBeLessThan(0.05);
    expect(shouldCapture(base, tinyEdit, 0.05, false)).toBe(false);
    expect(shouldCapture(base, tinyEdit, 0.05, true)).toBe(true);
  });

  it('handles unicode and emojis cleanly', () => {
    const ai = 'Sorry, all sales are final after 14 days.';
    const human = 'Per our 30-day return policy, we processed your full refund 🎉 — café team';

    const diff = computeDiff(ai, human);
    expect(diff.changeRatio).toBeGreaterThan(0.5);
    expect(diff.diffHunks.some((h) => h.added && h.value.includes('🎉'))).toBe(true);
    expect(shouldCapture(ai, human)).toBe(true);
  });

  it('handles empty strings and 100% rewrites', () => {
    expect(shouldCapture('', '')).toBe(false);
    expect(computeDiff('', '').changeRatio).toBe(0);

    const ai = 'Alpha beta gamma';
    const human = 'Completely different response text';
    const fullRewrite = computeDiff(ai, human);
    expect(fullRewrite.changeRatio).toBe(1);
    expect(shouldCapture('', 'Brand new reply')).toBe(true);
  });
});
