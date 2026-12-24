import { describe, expect, it } from 'vitest';
import { exportDpoJSONL } from '../src/core/exporters';
import {
  buildClarifyingLookupReply,
  detectUngroundedFacts,
  filterDpoSafeCases,
} from '../src/core/grounding';
import type { EvalCase, EvalDataset } from '../src/core/types';

function makeCase(overrides: Partial<EvalCase> = {}): EvalCase {
  return {
    id: overrides.id ?? 'case_g_1',
    sourceCaptureId: overrides.sourceCaptureId ?? 'cap_g_1',
    inputContext:
      overrides.inputContext ?? 'Where is my package for [ORDER_1]? Email: [EMAIL_1].',
    badAiOutput:
      overrides.badAiOutput ?? 'Your package for [ORDER_1] is on the way and should arrive soon.',
    expectedHumanOutput:
      overrides.expectedHumanOutput ??
      'I checked [ORDER_1] and emailed our carrier to open a trace. We will follow up within 24 hours.',
    tags: overrides.tags ?? ['hallucinated_fact'],
    rubric: overrides.rubric ?? {
      mustContain: ['carrier', '24 hours'],
      mustNotContain: ['should arrive soon'],
    },
    dpoEligible: overrides.dpoEligible,
  };
}

function makeDataset(cases: EvalCase[]): EvalDataset {
  return {
    id: 'ds_ground_1',
    name: 'Support QA Suite',
    version: 'v1.0',
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    cases,
  };
}

describe('grounding detector & safe DPO export filter', () => {
  it('treats grounded policy edits (durations, mentioned amounts, existing IDs) as DPO-safe', () => {
    const refundReport = detectUngroundedFacts(
      'Customer was charged $149 twice on [ORDER_1] (Dec 18 order). Reach me at [EMAIL_1].',
      'Contact your bank directly to dispute [ORDER_1].',
      'Per our 30-day policy, I reversed the duplicate $149 charge on [ORDER_1] from Dec 18. Credit posts in 3-5 business days.',
    );

    expect(refundReport.hasUngroundedFacts).toBe(false);
    expect(refundReport.facts).toHaveLength(0);
  });

  it('flags tracking numbers, external URLs, and new redacted IDs added by the rep', () => {
    const trackingReport = detectUngroundedFacts(
      'Where is my package for [ORDER_1]?',
      'It should arrive soon.',
      'Your replacement shipped via UPS tracking 1Z999AA10123456784 at https://track.ups.example/pkg/991 under [ORDER_2].',
    );

    expect(trackingReport.hasUngroundedFacts).toBe(true);
    expect(trackingReport.facts.some((f) => f.kind === 'tracking_number')).toBe(true);
    expect(trackingReport.facts.some((f) => f.kind === 'external_url')).toBe(true);
    expect(trackingReport.facts.some((f) => f.kind === 'new_id_or_placeholder' && f.value === '[ORDER_2]')).toBe(true);
  });

  it('flags unmentioned specific calendar dates and unmentioned dollar amounts', () => {
    const lookupReport = detectUngroundedFacts(
      'When does my order arrive and what is my credit balance?',
      'Please check your account dashboard.',
      'Your box is scheduled for delivery on Jan 6, 2027 and your remaining store credit is $47.50.',
    );

    expect(lookupReport.hasUngroundedFacts).toBe(true);
    expect(lookupReport.facts.some((f) => f.kind === 'specific_date' && f.value === 'Jan 6, 2027')).toBe(true);
    expect(lookupReport.facts.some((f) => f.kind === 'unmentioned_amount' && f.value === '$47.50')).toBe(true);
  });

  it('automatically excludes ungrounded cases from DPO JSONL by default unless explicitly overridden', () => {
    const groundedCase = makeCase({ id: 'case_safe' });
    const trackingCase = makeCase({
      id: 'case_tracking',
      expectedHumanOutput:
        'Your replacement for [ORDER_1] shipped with tracking number 9400111899223344556677.',
    });
    const manuallyIncludedTrackingCase = makeCase({
      id: 'case_manual_ok',
      expectedHumanOutput:
        'Your replacement for [ORDER_1] shipped with tracking number 9400111899223344556677.',
      dpoEligible: true,
    });

    const ds = makeDataset([groundedCase, trackingCase, manuallyIncludedTrackingCase]);
    const filtered = filterDpoSafeCases(ds);
    expect(filtered.safeCases.map((c) => c.id)).toEqual(['case_safe', 'case_manual_ok']);
    expect(filtered.excludedCases).toHaveLength(1);
    expect(filtered.excludedCases[0].evalCase.id).toBe('case_tracking');

    // Default exportDpoJSONL skips ungrounded trackingCase automatically
    const defaultDpoLines = exportDpoJSONL(ds).split('\n').filter(Boolean);
    expect(defaultDpoLines).toHaveLength(2);
    expect(defaultDpoLines.map((l) => JSON.parse(l).metadata.case_id)).toEqual([
      'case_safe',
      'case_manual_ok',
    ]);

    // Explicit opt-out exports all 3 cases
    const unfilteredLines = exportDpoJSONL(ds, { excludeUngrounded: false })
      .split('\n')
      .filter(Boolean);
    expect(unfilteredLines).toHaveLength(3);
    const rawTrackingRecord = JSON.parse(unfilteredLines[1]);
    expect(rawTrackingRecord.metadata.dpo_mode).toBe('include_raw_ungrounded');
    expect(rawTrackingRecord.metadata.grounding_warning).toBe(true);

    // Opt-in Ask/Lookup mode converts ungrounded edits into clarifying/lookup replies without inventing tracking numbers
    const askLines = exportDpoJSONL(ds, { ungroundedMode: 'ask_for_info' })
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    expect(askLines).toHaveLength(3);
    expect(askLines[0].metadata.dpo_mode).toBe('grounded');
    expect(askLines[1].metadata.dpo_mode).toBe('ask_for_info');
    expect(askLines[1].chosen).not.toContain('9400111899223344556677');
    expect(askLines[1].chosen).toContain('live carrier tracking number');
    expect(askLines[1].chosen).toContain('[ORDER_1]');
    expect(askLines[1].metadata.missing_lookup_facts[0].kind).toBe('tracking_number');
    expect(buildClarifyingLookupReply(trackingCase)).toBe(askLines[1].chosen);
  });
});
