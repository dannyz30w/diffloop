import type { EvalCase, EvalDataset } from './types';

export type UngroundedFactKind =
  | 'tracking_number'
  | 'new_id_or_placeholder'
  | 'external_url'
  | 'specific_date'
  | 'unmentioned_amount';

export interface UngroundedFact {
  kind: UngroundedFactKind;
  value: string;
  reason: string;
}

export interface GroundingReport {
  hasUngroundedFacts: boolean;
  facts: UngroundedFact[];
  summary: string;
}

const MONTH_MAP: Record<string, string> = {
  jan: 'january',
  january: 'january',
  feb: 'february',
  february: 'february',
  mar: 'march',
  march: 'march',
  apr: 'april',
  april: 'april',
  may: 'may',
  jun: 'june',
  june: 'june',
  jul: 'july',
  july: 'july',
  aug: 'august',
  august: 'august',
  sep: 'september',
  sept: 'september',
  september: 'september',
  oct: 'october',
  october: 'october',
  nov: 'november',
  november: 'november',
  dec: 'december',
  december: 'december',
};

function normalizeDateToken(raw: string): string[] {
  const clean = raw.trim().toLowerCase().replace(/,/g, '');
  const variants = new Set<string>([clean]);
  const monthDayMatch = clean.match(
    /^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:\s+(\d{4}))?$/,
  );
  if (monthDayMatch) {
    const canonicalMonth = MONTH_MAP[monthDayMatch[1]] ?? monthDayMatch[1];
    const shortMonth = canonicalMonth.slice(0, 3);
    const day = String(Number(monthDayMatch[2]));
    variants.add(`${canonicalMonth} ${day}`);
    variants.add(`${shortMonth} ${day}`);
    if (monthDayMatch[3]) {
      variants.add(`${canonicalMonth} ${day} ${monthDayMatch[3]}`);
      variants.add(`${shortMonth} ${day} ${monthDayMatch[3]}`);
    }
  }
  return Array.from(variants);
}

function sourceContainsAny(normalizedSource: string, variants: string[]): boolean {
  return variants.some((v) => normalizedSource.includes(v));
}

/**
 * Detects concrete external lookup facts introduced in the human final reply that never
 * appeared in either the customer context or the original AI draft (for example, carrier
 * tracking numbers, new RMA/order IDs or new redacted placeholders, URLs, specific dates,
 * or unmentioned dollar amounts). Training a model via DPO on ungrounded additions risks
 * rewarding the model for hallucinating external lookup values.
 */
export function detectUngroundedFacts(
  inputContext: string,
  badAiOutput: string,
  expectedHumanOutput: string,
): GroundingReport {
  const sourceRaw = `${inputContext}\n${badAiOutput}`;
  const sourceLower = sourceRaw.toLowerCase().replace(/,/g, '');
  const facts: UngroundedFact[] = [];
  const seen = new Set<string>();

  const addFact = (kind: UngroundedFactKind, value: string, reason: string) => {
    const key = `${kind}:${value.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    facts.push({ kind, value, reason });
  };

  // 1. Carrier tracking numbers (UPS 1Z..., 12-22 digit USPS/FedEx numbers, or labeled tracking codes)
  for (const m of expectedHumanOutput.matchAll(/\b1Z[0-9A-Z]{16}\b/gi)) {
    const val = m[0];
    if (!sourceLower.includes(val.toLowerCase())) {
      addFact(
        'tracking_number',
        val,
        'Added a carrier tracking number not present in the customer message or AI draft.',
      );
    }
  }
  for (const m of expectedHumanOutput.matchAll(/\b\d{12,22}\b/g)) {
    const val = m[0];
    if (!sourceLower.includes(val.toLowerCase())) {
      addFact(
        'tracking_number',
        val,
        'Added a long numeric tracking or reference ID not present in the original context.',
      );
    }
  }
  for (const m of expectedHumanOutput.matchAll(
    /\b(?:tracking(?:\s*(?:number|no\.?|id|#))?|awb|waybill)\s*(?:is|:|#)?\s*#?([A-Z0-9][A-Z0-9-]{5,24})\b/gi,
  )) {
    const val = m[1];
    if (/[0-9]/.test(val) && !sourceLower.includes(val.toLowerCase())) {
      addFact(
        'tracking_number',
        val,
        'Added a tracking identifier the model had no access to in the original ticket.',
      );
    }
  }

  // 2. External URLs not present in the source context or AI draft
  for (const m of expectedHumanOutput.matchAll(/https?:\/\/[^\s)>"']+/gi)) {
    const val = m[0].replace(/[.,;!?]+$/, '');
    if (!sourceLower.includes(val.toLowerCase())) {
      addFact(
        'external_url',
        val,
        'Added a link or lookup URL that never appeared in the customer message or AI draft.',
      );
    }
  }

  // 3. New order/RMA/ticket IDs or new redacted placeholders (e.g. [ORDER_2], [ID_2], RMA-40219)
  for (const m of expectedHumanOutput.matchAll(/\[(ORDER|ID|EMAIL|PHONE|CARD)_\d+\]/g)) {
    const val = m[0];
    if (!sourceRaw.includes(val)) {
      addFact(
        'new_id_or_placeholder',
        val,
        'Introduced a new redacted ID/contact lookup value not present in the ticket context.',
      );
    }
  }
  for (const m of expectedHumanOutput.matchAll(/(?<!\[)\b#?([A-Z]{2,5}-\d{4,10})\b(?!\])/g)) {
    const val = m[1];
    if (!sourceLower.includes(val.toLowerCase())) {
      addFact(
        'new_id_or_placeholder',
        val,
        'Introduced a new order, RMA, or ticket code not present in the original ticket.',
      );
    }
  }

  // 4. Specific calendar dates not present in the original ticket (ignores durations like "30-day")
  for (const m of expectedHumanOutput.matchAll(
    /\b(?:20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:,\s*20\d{2})?)\b/gi,
  )) {
    const val = m[0];
    const variants = normalizeDateToken(val);
    if (!sourceContainsAny(sourceLower, variants)) {
      addFact(
        'specific_date',
        val,
        'Added a specific calendar date not mentioned in the customer message or AI draft.',
      );
    }
  }

  // 5. Exact currency amounts not present in the original ticket
  for (const m of expectedHumanOutput.matchAll(/\$\s*\d+(?:,\d{3})*(?:\.\d{1,2})?/g)) {
    const raw = m[0].replace(/\s+/g, '');
    const normalized = raw.replace(/,/g, '').replace(/\.00$/, '');
    const variants = [raw.toLowerCase(), normalized.toLowerCase()];
    if (!sourceContainsAny(sourceLower, variants)) {
      addFact(
        'unmentioned_amount',
        raw,
        'Added a specific dollar amount not present in the original customer message or draft.',
      );
    }
  }

  const summary =
    facts.length === 0
      ? 'Grounded: no unmentioned lookup IDs, tracking numbers, URLs, dates, or dollar amounts added.'
      : `Added ${facts.length} ungrounded lookup fact${facts.length === 1 ? '' : 's'} (${facts
          .map((f) => f.value)
          .slice(0, 3)
          .join(', ')}) not present in the original ticket.`;

  return {
    hasUngroundedFacts: facts.length > 0,
    facts,
    summary,
  };
}

export interface DpoSafetyFilterResult {
  safeCases: EvalCase[];
  excludedCases: Array<{
    evalCase: EvalCase;
    caseNumber: number;
    report: GroundingReport;
    reason: 'ungrounded_fact' | 'manual_exclude';
  }>;
}

/**
 * Splits a dataset's cases into DPO-safe training pairs vs excluded cases where the human
 * added ungrounded lookup facts (such as a tracking number) or explicitly opted out.
 */
export function filterDpoSafeCases(dataset: EvalDataset): DpoSafetyFilterResult {
  const safeCases: EvalCase[] = [];
  const excludedCases: DpoSafetyFilterResult['excludedCases'] = [];

  dataset.cases.forEach((evalCase, idx) => {
    const report = detectUngroundedFacts(
      evalCase.inputContext,
      evalCase.badAiOutput,
      evalCase.expectedHumanOutput,
    );

    if (evalCase.dpoEligible === false) {
      excludedCases.push({
        evalCase,
        caseNumber: idx + 1,
        report,
        reason: 'manual_exclude',
      });
      return;
    }

    if (evalCase.dpoEligible !== true && report.hasUngroundedFacts) {
      excludedCases.push({
        evalCase,
        caseNumber: idx + 1,
        report,
        reason: 'ungrounded_fact',
      });
      return;
    }

    safeCases.push(evalCase);
  });

  return { safeCases, excludedCases };
}

const UNGROUNDED_KIND_LABELS: Record<UngroundedFactKind, string> = {
  tracking_number: 'a live carrier tracking number',
  new_id_or_placeholder: 'the internal order or account reference',
  external_url: 'the live lookup link',
  specific_date: 'the exact delivery or processing date',
  unmentioned_amount: 'the exact billing or credit amount',
};

/**
 * Converts an ungrounded lookup edit into a clarifying/lookup response that teaches the
 * model to verify or ask for missing external facts rather than inventing numbers or links.
 */
export function buildClarifyingLookupReply(
  evalCase: EvalCase,
  report?: GroundingReport,
): string {
  const effectiveReport =
    report ??
    detectUngroundedFacts(
      evalCase.inputContext,
      evalCase.badAiOutput,
      evalCase.expectedHumanOutput,
    );

  const uniqueKinds = Array.from(new Set(effectiveReport.facts.map((f) => f.kind)));
  if (uniqueKinds.length === 0) {
    return evalCase.expectedHumanOutput;
  }

  const missingLabels = uniqueKinds.map((kind) => UNGROUNDED_KIND_LABELS[kind]);
  const formattedMissing =
    missingLabels.length === 1
      ? missingLabels[0]
      : `${missingLabels.slice(0, -1).join(', ')} and ${missingLabels[missingLabels.length - 1]}`;

  const orderMatch = evalCase.inputContext.match(/\[ORDER_\d+\]/);
  const orderRef = orderMatch ? ` for ${orderMatch[0]}` : '';

  return `I cannot confirm ${formattedMissing}${orderRef} directly from this message alone. Let me check the live record in our system (or please share any reference details you have on hand) so I can give you accurate information without guessing.`;
}
