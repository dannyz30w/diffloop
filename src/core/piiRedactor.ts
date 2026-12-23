import type { PiiRedactionReport, PiiToggles } from './types';

type PiiCategory = keyof PiiRedactionReport['counts'];

const PLACEHOLDER_PREFIX: Record<PiiCategory, string> = {
  email: 'EMAIL',
  phone: 'PHONE',
  ssn: 'SSN',
  creditCard: 'CARD',
  orderId: 'ORDER',
  customTerm: 'TERM',
};

const DEFAULT_TOGGLES: PiiToggles = {
  email: true,
  phone: true,
  ssn: true,
  creditCard: true,
  orderId: true,
  customTerm: true,
};

const EXISTING_PLACEHOLDER_RE = /\[(EMAIL|PHONE|SSN|CARD|ORDER|TERM|NAME|ADDRESS|ID)_(\d+)\]/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const ORDER_RE =
  /(?<![A-Za-z0-9])#?(?!ISO-|RFC-|UTF-|SHA-|AES-|CVE-|TLS-)(?:ORD-\d+|[A-Z]{2,5}-\d{4,10})\b/g;
const CARD_CANDIDATE_RE = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;
const SSN_RE = /(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/g;
const INTL_PHONE_RE = /(?<![\w+])\+\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){2,4}(?![\d-])/g;
const US_PHONE_RE =
  /(?<!\d[ .-])(?<![\d+-])(?:1[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ .-])\d{3}[ .-]\d{4}(?![\d-])(?![ .-]\d)/g;
const CONTEXTUAL_BARE_PHONE_RE =
  /(?<=\b(?:phone|tel|call|mobile|cell|sms|callback|fax)(?:\s*(?:number|no|#))?[:\s#-]{1,6})\d{10}\b/gi;

function createEmptyReport(): PiiRedactionReport {
  return {
    totalRedacted: 0,
    counts: {
      email: 0,
      phone: 0,
      ssn: 0,
      creditCard: 0,
      orderId: 0,
      customTerm: 0,
    },
  };
}

export function isValidLuhn(rawDigits: string): boolean {
  const digits = rawDigits.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  if (/^0+$/.test(digits)) return false;

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (Number.isNaN(digit)) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface PiiRedactorSession {
  redact(text: string): { redactedText: string; report: PiiRedactionReport };
}

export function createPiiRedactorSession(
  customTerms: string[] = [],
  toggles?: Partial<PiiToggles>,
): PiiRedactorSession {
  const activeToggles: PiiToggles = { ...DEFAULT_TOGGLES, ...toggles };

  const counters: Record<PiiCategory, number> = {
    email: 0,
    phone: 0,
    ssn: 0,
    creditCard: 0,
    orderId: 0,
    customTerm: 0,
  };

  const valueMaps: Record<PiiCategory, Map<string, string>> = {
    email: new Map(),
    phone: new Map(),
    ssn: new Map(),
    creditCard: new Map(),
    orderId: new Map(),
    customTerm: new Map(),
  };

  const normalizedTerms = Array.from(
    new Set(customTerms.map((t) => t.trim()).filter((t) => t.length > 0)),
  ).sort((a, b) => b.length - a.length);

  function bumpCounterPastExisting(category: PiiCategory, index: number): void {
    if (index > counters[category]) {
      counters[category] = index;
    }
  }

  function getOrCreatePlaceholder(category: PiiCategory, normalizedKey: string): string {
    const existing = valueMaps[category].get(normalizedKey);
    if (existing) return existing;
    counters[category] += 1;
    const placeholder = `[${PLACEHOLDER_PREFIX[category]}_${counters[category]}]`;
    valueMaps[category].set(normalizedKey, placeholder);
    return placeholder;
  }

  return {
    redact(text: string): { redactedText: string; report: PiiRedactionReport } {
      const report = createEmptyReport();
      if (!text) {
        return { redactedText: text, report };
      }

      // 1. Protect any pre-existing DiffLoop placeholders so redaction is strictly idempotent.
      const existingTokens: string[] = [];
      let working = text.replace(EXISTING_PLACEHOLDER_RE, (full, prefix: string, numStr: string) => {
        const idx = Number(numStr);
        const entry = (Object.entries(PLACEHOLDER_PREFIX) as Array<[PiiCategory, string]>).find(
          ([, p]) => p === prefix,
        );
        if (entry) {
          bumpCounterPastExisting(entry[0], idx);
        }
        const token = `\u0000DL_EX_${existingTokens.length}\u0000`;
        existingTokens.push(full);
        return token;
      });

      const newTokens: string[] = [];
      const emitToken = (category: PiiCategory, key: string): string => {
        const placeholder = getOrCreatePlaceholder(category, key);
        report.counts[category] += 1;
        report.totalRedacted += 1;
        const token = `\u0000DL_NEW_${newTokens.length}\u0000`;
        newTokens.push(placeholder);
        return token;
      };

      // 2. Emails
      if (activeToggles.email) {
        working = working.replace(EMAIL_RE, (match) =>
          emitToken('email', match.toLowerCase()),
        );
      }

      // 3. Order / Ticket IDs
      if (activeToggles.orderId) {
        working = working.replace(ORDER_RE, (match) =>
          emitToken('orderId', match.replace(/^#/, '').toUpperCase()),
        );
      }

      // 4. Credit Cards (Luhn-validated). Luhn-invalid 13-19 digit runs are temporarily
      // shielded during SSN/Phone detection so random long IDs are never partially redacted.
      const invalidLongNumberTokens: string[] = [];
      working = working.replace(CARD_CANDIDATE_RE, (match) => {
        const digits = match.replace(/\D/g, '');
        if (activeToggles.creditCard && isValidLuhn(digits)) {
          return emitToken('creditCard', digits);
        }
        const token = `\u0000DL_INV_${invalidLongNumberTokens.length}\u0000`;
        invalidLongNumberTokens.push(match);
        return token;
      });

      // 5. US SSNs
      if (activeToggles.ssn) {
        working = working.replace(SSN_RE, (match) => emitToken('ssn', match));
      }

      // 6. Phone Numbers (International + US/NANP)
      if (activeToggles.phone) {
        working = working.replace(INTL_PHONE_RE, (match) => {
          const digits = match.replace(/\D/g, '');
          if (digits.length < 8 || digits.length > 15) return match;
          return emitToken('phone', digits);
        });
        working = working.replace(US_PHONE_RE, (match) => {
          const digits = match.replace(/\D/g, '');
          if (digits.length < 10 || digits.length > 11) return match;
          return emitToken('phone', digits);
        });
        working = working.replace(CONTEXTUAL_BARE_PHONE_RE, (match) => {
          const digits = match.replace(/\D/g, '');
          if (digits.length !== 10) return match;
          return emitToken('phone', digits);
        });
      }

      // Restore Luhn-invalid long numeric sequences untouched.
      if (invalidLongNumberTokens.length > 0) {
        working = working.replace(/\u0000DL_INV_(\d+)\u0000/g, (_, idxStr: string) => {
          return invalidLongNumberTokens[Number(idxStr)] ?? '';
        });
      }

      // 7. Custom Org Blocklist Terms
      if (activeToggles.customTerm && normalizedTerms.length > 0) {
        for (const term of normalizedTerms) {
          const startsWord = /^\w/.test(term);
          const endsWord = /\w$/.test(term);
          const pattern = `${startsWord ? '(?<![A-Za-z0-9_])' : ''}${escapeRegex(term)}${
            endsWord ? '(?![A-Za-z0-9_])' : ''
          }`;
          const termRe = new RegExp(pattern, 'gi');
          working = working.replace(termRe, () => emitToken('customTerm', term.toLowerCase()));
        }
      }

      // 8. Restore newly created and pre-existing placeholders.
      if (newTokens.length > 0) {
        working = working.replace(/\u0000DL_NEW_(\d+)\u0000/g, (_, idxStr: string) => {
          return newTokens[Number(idxStr)] ?? '';
        });
      }
      if (existingTokens.length > 0) {
        working = working.replace(/\u0000DL_EX_(\d+)\u0000/g, (_, idxStr: string) => {
          return existingTokens[Number(idxStr)] ?? '';
        });
      }

      return { redactedText: working, report };
    },
  };
}

export function redactPii(
  text: string,
  customTerms: string[] = [],
  toggles?: Partial<PiiToggles>,
): { redactedText: string; report: PiiRedactionReport } {
  return createPiiRedactorSession(customTerms, toggles).redact(text);
}

export function mergeRedactionReports(reports: PiiRedactionReport[]): PiiRedactionReport {
  const merged = createEmptyReport();
  for (const r of reports) {
    merged.totalRedacted += r.totalRedacted;
    merged.counts.email += r.counts.email;
    merged.counts.phone += r.counts.phone;
    merged.counts.ssn += r.counts.ssn;
    merged.counts.creditCard += r.counts.creditCard;
    merged.counts.orderId += r.counts.orderId;
    merged.counts.customTerm += r.counts.customTerm;
  }
  return merged;
}
