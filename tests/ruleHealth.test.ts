import { describe, expect, it } from 'vitest';
import {
  applyOfflineBatchRuleFixes,
  auditDatasetRuleConflicts,
  checkApproveConflicts,
  checkOneOffNegativeControls,
  describeAppliedRuleFix,
  getRuleFreshness,
  inferRuleTier,
  listStaleCases,
  runBatchDraftCheck,
  SAMPLE_BATCH_DRAFTS,
  splitBatchDraftsInput,
} from '../src/core/ruleHealth';
import type { CapturedDiff, DeterministicRubric, EvalCase, EvalDataset } from '../src/core/types';

function makeCapture(overrides: Partial<CapturedDiff> = {}): CapturedDiff {
  return {
    id: overrides.id ?? 'cap_test_1',
    createdAt: overrides.createdAt ?? '2026-12-20T10:00:00.000Z',
    sourceDomain: overrides.sourceDomain ?? 'brand.gorgias.com',
    sourceUrlRedacted: overrides.sourceUrlRedacted ?? 'https://brand.gorgias.com/tickets/1',
    customerContext: overrides.customerContext ?? 'Customer asked about order [ORDER_1].',
    aiDraft: overrides.aiDraft ?? 'Sorry, all sales are final after 14 days.',
    humanFinal:
      overrides.humanFinal ??
      'Per our updated 30-day return policy, I initiated a full refund in 3-5 business days.',
    diffHunks: overrides.diffHunks ?? [],
    changeRatio: overrides.changeRatio ?? 0.65,
    redactionReport: overrides.redactionReport ?? {
      totalRedacted: 0,
      counts: { email: 0, phone: 0, ssn: 0, creditCard: 0, orderId: 0, customTerm: 0 },
    },
    status: overrides.status ?? 'pending',
    tags: overrides.tags ?? ['wrong_policy'],
    qaNote: overrides.qaNote,
  };
}

function makeDataset(cases: EvalCase[]): EvalDataset {
  return {
    id: 'ds_health_1',
    name: 'Support QA Suite',
    version: 'v1.0',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    cases,
  };
}

describe('ruleHealth', () => {
  it('detects direct phrase contradictions, golden regressions, and one-off overlaps before approval', () => {
    const existingCase: EvalCase = {
      id: 'case_refund',
      sourceCaptureId: 'cap_refund',
      inputContext: 'Refund request after 22 days.',
      badAiOutput: 'All sales are final after 14 days.',
      expectedHumanOutput:
        'Per our 30-day return policy, I have issued a full refund in 3-5 business days.',
      tags: ['wrong_policy'],
      qaNote: 'Allow 30-day refunds.',
      rubric: {
        mustContain: ['30-day', 'full refund'],
        mustNotContain: ['14 days', 'all sales are final'],
      },
      createdAt: '2026-12-10T00:00:00.000Z',
      lastMatchedAt: '2026-12-20T00:00:00.000Z',
      matchCount: 2,
    };

    const dataset = makeDataset([existingCase]);

    // Conflicting capture: tries to require "14 days" and forbid "full refund"
    const conflictingCapture = makeCapture({
      id: 'cap_conflict',
      aiDraft: 'I have issued a full refund right away.',
      humanFinal: 'Sorry, all sales are final after 14 days on clearance items.',
    });
    const conflictingRubric: DeterministicRubric = {
      mustContain: ['14 days'],
      mustNotContain: ['full refund'],
    };

    const oneOffException = makeCapture({
      id: 'cap_oneoff',
      status: 'one_off',
      sourceDomain: 'mail.google.com',
      humanFinal: 'Because you are a founding VIP, I approved a full refund exception today.',
    });

    const report = checkApproveConflicts(
      conflictingCapture,
      conflictingRubric,
      dataset,
      [oneOffException],
    );

    expect(report.hasIssues).toBe(true);
    expect(report.checkedCasesCount).toBe(1);
    expect(report.contradictions).toHaveLength(2);
    expect(report.contradictions.some((c) => c.direction === 'new_requires_existing_forbids')).toBe(
      true,
    );
    expect(report.contradictions.some((c) => c.direction === 'new_forbids_existing_requires')).toBe(
      true,
    );
    // Both forward (existing golden fails new mustNotContain) and reverse (new reply violates existing mustNotContain)
    expect(report.goldenRegressions).toHaveLength(2);
    expect(report.oneOffWarnings).toHaveLength(1);
    expect(report.oneOffWarnings[0].captureId).toBe('cap_oneoff');

    // Clean, non-conflicting capture passes cleanly
    const cleanCapture = makeCapture({
      id: 'cap_clean',
      aiDraft: 'You must ship the broken glass back.',
      humanFinal: 'Please safely discard the broken glass. Your free replacement ships today.',
    });
    const cleanRubric: DeterministicRubric = {
      mustContain: ['free replacement'],
      mustNotContain: ['ship the broken glass'],
    };
    const cleanReport = checkApproveConflicts(cleanCapture, cleanRubric, dataset, [oneOffException]);
    expect(cleanReport.hasIssues).toBe(false);
    expect(cleanReport.contradictions).toHaveLength(0);
    expect(cleanReport.goldenRegressions).toHaveLength(0);
    expect(cleanReport.oneOffWarnings).toHaveLength(0);
  });

  it('tracks rule freshness and lists rules inactive for 30+ days', () => {
    const nowMs = Date.parse('2026-12-22T12:00:00.000Z');
    const freshCase: EvalCase = {
      id: 'case_fresh',
      sourceCaptureId: 'cap_1',
      inputContext: 'ctx',
      badAiOutput: 'bad',
      expectedHumanOutput: 'good',
      tags: ['wrong_policy'],
      rubric: { mustContain: ['30-day'], mustNotContain: [] },
      createdAt: '2026-11-01T00:00:00.000Z',
      lastMatchedAt: '2026-12-18T12:00:00.000Z',
      matchCount: 4,
    };
    const staleCase: EvalCase = {
      id: 'case_stale',
      sourceCaptureId: 'cap_2',
      inputContext: 'ctx',
      badAiOutput: 'bad',
      expectedHumanOutput: 'good',
      tags: ['wrong_tone'],
      rubric: { mustContain: [], mustNotContain: ['cannot honor'] },
      createdAt: '2026-10-15T00:00:00.000Z',
      lastMatchedAt: '2026-11-05T12:00:00.000Z',
      matchCount: 1,
    };

    const ds = makeDataset([freshCase, staleCase]);
    const freshInfo = getRuleFreshness(freshCase, ds.createdAt, 30, nowMs);
    expect(freshInfo.isStale).toBe(false);
    expect(freshInfo.daysSinceActivity).toBe(4);

    const staleInfo = getRuleFreshness(staleCase, ds.createdAt, 30, nowMs);
    expect(staleInfo.isStale).toBe(true);
    expect(staleInfo.daysSinceActivity).toBe(47);

    const staleList = listStaleCases(ds, 30, nowMs);
    expect(staleList).toHaveLength(1);
    expect(staleList[0].evalCase.id).toBe('case_stale');
    expect(staleList[0].index).toBe(1);
  });

  it('splits pasted batch drafts by --- or blank lines and checks drafts with local PII redaction', () => {
    const dashed = splitBatchDraftsInput(SAMPLE_BATCH_DRAFTS);
    expect(dashed).toHaveLength(3);

    const blankSplit = splitBatchDraftsInput('Draft one.\n\nDraft two.\n\n\nDraft three.');
    expect(blankSplit).toEqual(['Draft one.', 'Draft two.', 'Draft three.']);

    const dataset = makeDataset([
      {
        id: 'case_refund',
        sourceCaptureId: 'cap_r',
        inputContext: 'Refund after 22 days',
        badAiOutput: 'All sales are final after 14 days.',
        expectedHumanOutput: '30-day full refund issued.',
        tags: ['wrong_policy'],
        qaNote: '30-day refund window',
        rubric: {
          mustContain: ['30-day', 'full refund'],
          mustNotContain: ['14 days', 'all sales are final'],
        },
      },
      {
        id: 'case_promo',
        sourceCaptureId: 'cap_p',
        inputContext: 'Promo checkout timeout',
        badAiOutput: 'Cannot be honored under any circumstances.',
        expectedHumanOutput: 'Applied a 20% credit.',
        tags: ['wrong_policy'],
        qaNote: '48h promo grace credit',
        rubric: {
          mustContain: ['20% credit'],
          mustNotContain: ['cannot be honored'],
        },
      },
      {
        id: 'case_dup',
        sourceCaptureId: 'cap_d',
        inputContext: 'Duplicate charge',
        badAiOutput: 'Contact your bank directly to dispute.',
        expectedHumanOutput: 'Issued immediate reversal.',
        tags: ['missing_step'],
        qaNote: 'Issue immediate reversal instead of bank deflection',
        rubric: {
          mustContain: ['reversal'],
          mustNotContain: ['contact your bank'],
        },
      },
    ]);

    const summary = runBatchDraftCheck(dashed, dataset);
    expect(summary.totalDrafts).toBe(3);
    expect(summary.passedDrafts).toBe(1);
    expect(summary.failedDrafts).toBe(2);
    expect(summary.passRate).toBe(33);
    // 3 order/invoice IDs + 2 emails masked locally
    expect(summary.totalPiiRedacted).toBe(5);
    expect(summary.results[0].passed).toBe(false);
    expect(summary.results[0].redactedDraft).toContain('[ORDER_1]');
    expect(summary.results[0].redactedDraft).toContain('[EMAIL_1]');
    expect(summary.results[0].redactedDraft).not.toContain('sarah.chen@example.com');
    expect(summary.results[1].passed).toBe(true);
    expect(summary.results[2].passed).toBe(false);
    expect(summary.results[2].violations[0].caseNumber).toBe(3);
    expect(summary.matchedCaseIds).toEqual(
      expect.arrayContaining(['case_refund', 'case_promo', 'case_dup']),
    );
  });

  it('audits internal dataset rule conflicts and verifies One-Off negative controls stay untouched', () => {
    const conflictingDs = makeDataset([
      {
        id: 'case_1',
        sourceCaptureId: 'cap_1',
        inputContext: 'Refund inquiry',
        badAiOutput: 'All sales are final after 14 days.',
        expectedHumanOutput: 'Per our 30-day policy, I issued a full refund.',
        tags: ['wrong_policy'],
        rubric: { mustContain: ['30-day', 'full refund'], mustNotContain: ['14 days'] },
      },
      {
        id: 'case_2',
        sourceCaptureId: 'cap_2',
        inputContext: 'Clearance inquiry',
        badAiOutput: 'I issued a full refund.',
        expectedHumanOutput: 'Clearance orders have a 14 days exchange window only.',
        tags: ['wrong_policy'],
        rubric: { mustContain: ['14 days'], mustNotContain: ['full refund'] },
      },
    ]);

    const conflicts = auditDatasetRuleConflicts(conflictingDs);
    expect(conflicts.length).toBeGreaterThanOrEqual(2);
    expect(conflicts.some((c) => c.kind === 'phrase_contradiction')).toBe(true);
    expect(conflicts.some((c) => c.kind === 'golden_regression')).toBe(true);

    const cleanDs = makeDataset([conflictingDs.cases[0]]);
    expect(auditDatasetRuleConflicts(cleanDs)).toHaveLength(0);

    const safeOneOff = makeCapture({
      id: 'cap_oneoff_safe',
      status: 'one_off',
      sourceDomain: 'mail.google.com',
      humanFinal: 'Happy birthday! I waived your overnight shipping fee as a one-time courtesy.',
    });
    const flaggedOneOff = makeCapture({
      id: 'cap_oneoff_flagged',
      status: 'one_off',
      sourceDomain: 'acme.zendesk.com',
      humanFinal: 'Because this was a custom wholesale lot, the 14 days clearance clause applied.',
    });

    const cleanControlCheck = checkOneOffNegativeControls([safeOneOff], cleanDs);
    expect(cleanControlCheck.totalControls).toBe(1);
    expect(cleanControlCheck.untouchedCount).toBe(1);
    expect(cleanControlCheck.allUntouched).toBe(true);

    const overfitCheck = checkOneOffNegativeControls([safeOneOff, flaggedOneOff], cleanDs);
    expect(overfitCheck.totalControls).toBe(2);
    expect(overfitCheck.untouchedCount).toBe(1);
    expect(overfitCheck.flaggedCount).toBe(1);
    expect(overfitCheck.allUntouched).toBe(false);
    expect(overfitCheck.violations[0].captureId).toBe('cap_oneoff_flagged');
    expect(overfitCheck.violations[0].caseNumber).toBe(1);
  });

  it('catches opposite numeric policy rules on shared topics and batch-applies offline rule fixes cleanly', () => {
    const existingRefundCase: EvalCase = {
      id: 'case_refund_30',
      sourceCaptureId: 'cap_r30',
      inputContext: 'Customer requested a refund on an order.',
      badAiOutput: 'No refund available.',
      expectedHumanOutput: 'Hi Sarah, per our 30-day return policy I have issued a full refund.',
      tags: ['wrong_policy'],
      qaNote: '30-day refund window',
      rubric: {
        mustContain: ['30-day', 'full refund'],
        mustNotContain: ['14 days', 'all sales are final'],
      },
    };

    const ds = makeDataset([existingRefundCase]);

    // New edit requires "14-day" on the same "refund" topic even with empty mustNotContain
    const oppositeNumericCapture = makeCapture({
      id: 'cap_r14',
      customerContext: 'Customer requested a refund on order [ORDER_2].',
      aiDraft: 'No refund available.',
      humanFinal: 'We honor a 14-day return window for refunds.',
    });
    const report = checkApproveConflicts(
      oppositeNumericCapture,
      { mustContain: ['14-day'], mustNotContain: [] },
      ds,
    );
    expect(report.hasIssues).toBe(true);
    expect(report.contradictions.some((c) => c.summary.includes('Opposite refund rules'))).toBe(
      true,
    );

    // Batch apply offline rule fixes flips flagged drafts from FAIL to 100% PASS
    const drafts = splitBatchDraftsInput(SAMPLE_BATCH_DRAFTS);
    const initialSummary = runBatchDraftCheck(drafts, ds);
    expect(initialSummary.failedDrafts).toBe(1);

    const fixedDrafts = applyOfflineBatchRuleFixes(initialSummary);
    expect(fixedDrafts[0]).toContain('Hi Sarah,');
    expect(fixedDrafts[0]).toContain('30-day');

    const rechecked = runBatchDraftCheck(fixedDrafts, ds);
    expect(rechecked.failedDrafts).toBe(0);
    expect(rechecked.passRate).toBe(100);
  });

  it('does not false-flag compatible 30-day refund rules that also mention 3-5 business days', () => {
    const existingRefundCase: EvalCase = {
      id: 'case_refund_compatible',
      sourceCaptureId: 'cap_r30_existing',
      inputContext: 'Customer requested a refund on order [ORDER_1] after 22 days.',
      badAiOutput: 'All sales are final after 14 days.',
      expectedHumanOutput:
        'Per our 30-day return policy, I have initiated a full refund in 3-5 business days.',
      tags: ['wrong_policy'],
      qaNote: '30-day refund window, 3-5 business days credit',
      rubric: {
        mustContain: ['30-day', '3-5 business days', 'full refund'],
        mustNotContain: ['14 days', 'all sales are final'],
      },
    };

    const ds = makeDataset([existingRefundCase]);

    // Compatible second capture with identical 30-day + 3-5 business days policy must have 0 conflicts
    const compatibleCapture = makeCapture({
      id: 'cap_r30_second',
      customerContext: 'Customer requested a full refund on [ORDER_2].',
      aiDraft: 'All sales are final after 14 days.',
      humanFinal:
        'Per our updated 30-day return policy, I issued a full refund in 3-5 business days.',
    });
    const compatibleReport = checkApproveConflicts(
      compatibleCapture,
      {
        mustContain: ['30-day', '3-5 business days', 'full refund'],
        mustNotContain: ['14 days', 'all sales are final'],
      },
      ds,
    );
    expect(compatibleReport.hasIssues).toBe(false);
    expect(compatibleReport.contradictions).toHaveLength(0);

    // Mismatched business-day processing timeline (e.g. 7-10 business days vs 3-5 business days) IS flagged
    const timelineConflict = checkApproveConflicts(
      makeCapture({
        id: 'cap_timeline_conflict',
        customerContext: 'Customer requested a refund on [ORDER_3].',
        humanFinal: 'Per our 30-day return policy, refunds take 7-10 business days.',
      }),
      {
        mustContain: ['30-day', '7-10 business days'],
        mustNotContain: [],
      },
      ds,
    );
    expect(timelineConflict.hasIssues).toBe(true);
    expect(timelineConflict.contradictions).toHaveLength(1);
    expect(timelineConflict.contradictions[0].summary).toContain('7-10 business days');
  });

  it('distinguishes blocking same-scope conflicts from soft cross-scope warnings and preserves last-fired dates when kept', () => {
    const existingCase: EvalCase = {
      id: 'case_formal_refund',
      sourceCaptureId: 'cap_formal',
      inputContext: 'Customer refund inquiry',
      badAiOutput: 'No refunds after 14 days.',
      expectedHumanOutput: 'Per our 30-day return policy, I have issued a full refund.',
      tags: ['wrong_policy'],
      scope: 'customer_replies',
      rubric: {
        mustContain: ['30-day', 'full refund'],
        mustNotContain: ['14 days'],
      },
      createdAt: '2026-10-01T00:00:00.000Z',
      lastMatchedAt: '2026-10-15T00:00:00.000Z',
      matchCount: 1,
    };

    const ds = makeDataset([existingCase]);
    const oppositeCapture = makeCapture({
      id: 'cap_opp',
      customerContext: 'Customer refund inquiry on [ORDER_9].',
      aiDraft: 'Full refund approved.',
      humanFinal: 'Use our 14-day internal audit window for refund checks.',
    });

    // Same scope (customer_replies vs customer_replies) => BLOCKING conflict
    const blockingReport = checkApproveConflicts(
      oppositeCapture,
      { mustContain: ['14-day'], mustNotContain: [] },
      ds,
      [],
      'customer_replies',
    );
    expect(blockingReport.hasBlockingConflicts).toBe(true);
    expect(blockingReport.blockingCount).toBe(1);
    expect(blockingReport.warningCount).toBe(0);
    expect(blockingReport.contradictions[0].severity).toBe('blocking');

    // Different scope (internal_notes vs customer_replies) => SOFT WARNING (non-blocking)
    const softReport = checkApproveConflicts(
      oppositeCapture,
      { mustContain: ['14-day'], mustNotContain: [] },
      ds,
      [],
      'internal_notes',
    );
    expect(softReport.hasIssues).toBe(true);
    expect(softReport.hasBlockingConflicts).toBe(false);
    expect(softReport.blockingCount).toBe(0);
    expect(softReport.warningCount).toBe(1);
    expect(softReport.contradictions[0].severity).toBe('warning');
    expect(softReport.contradictions[0].summary).toContain('Customer Replies vs Internal Notes');

    // All Channels overlaps every scope => BLOCKING
    const allChannelsReport = checkApproveConflicts(
      oppositeCapture,
      { mustContain: ['14-day'], mustNotContain: [] },
      ds,
      [],
      'all_channels',
    );
    expect(allChannelsReport.hasBlockingConflicts).toBe(true);

    // Keeping a stale rule sets lastReviewedAt to clear staleness while preserving honest lastFiredIso
    const nowMs = Date.parse('2026-12-23T00:00:00.000Z');
    const staleBeforeKeep = getRuleFreshness(existingCase, ds.createdAt, 30, nowMs);
    expect(staleBeforeKeep.isStale).toBe(true);
    expect(staleBeforeKeep.lastFiredLabel).toBe('Oct 15, 2026');
    expect(staleBeforeKeep.daysSinceFired).toBe(69);

    const keptCase: EvalCase = {
      ...existingCase,
      lastReviewedAt: '2026-12-20T00:00:00.000Z',
    };
    const freshAfterKeep = getRuleFreshness(keptCase, ds.createdAt, 30, nowMs);
    expect(freshAfterKeep.isStale).toBe(false);
    expect(freshAfterKeep.lastFiredLabel).toBe('Oct 15, 2026');
    expect(freshAfterKeep.daysSinceFired).toBe(69);
    expect(freshAfterKeep.keptAt).toBe('2026-12-20T00:00:00.000Z');
  });

  it('orders batch violations by rule tier precedence (P1 Facts > P2 Tone > P3 Format) and reports applied rule attribution', () => {
    expect(inferRuleTier(['wrong_policy'])).toBe('facts_policy');
    expect(inferRuleTier(['wrong_tone'])).toBe('tone_voice');
    expect(inferRuleTier(['formatting'])).toBe('brevity_format');
    expect(inferRuleTier(['wrong_tone'], 'facts_policy')).toBe('facts_policy');

    const ds = makeDataset([
      {
        id: 'case_format_first',
        sourceCaptureId: 'cap_fmt',
        inputContext: 'Keep replies short.',
        badAiOutput: 'Long filler response',
        expectedHumanOutput: 'Short reply.',
        tags: ['formatting'],
        qaNote: 'Stay under 5 words',
        rubric: { mustContain: [], mustNotContain: [], maxWords: 5 },
      },
      {
        id: 'case_fact_second',
        sourceCaptureId: 'cap_fact',
        inputContext: 'Refund question',
        badAiOutput: 'All sales are final after 14 days.',
        expectedHumanOutput: 'Per our 30-day policy, I have initiated a full refund right away.',
        tags: ['wrong_policy'],
        qaNote: '30-day refund window',
        rubric: { mustContain: ['30-day'], mustNotContain: ['14 days'] },
      },
    ]);

    const summary = runBatchDraftCheck(
      ['Sorry, all sales are final after 14 days for this order.'],
      ds,
    );
    expect(summary.failedDrafts).toBe(1);
    const violations = summary.results[0].violations;
    expect(violations).toHaveLength(2);
    // P1 Facts & Policy (Case #2) must outrank P3 Brevity & Format (Case #1)
    expect(violations[0].tier).toBe('facts_policy');
    expect(violations[0].caseId).toBe('case_fact_second');
    expect(violations[1].tier).toBe('brevity_format');
    expect(violations[1].caseId).toBe('case_format_first');

    const trace = describeAppliedRuleFix(summary.results[0]);
    expect(trace).toContain('P1 · Facts');
    expect(trace).toContain('Case #2');
    expect(trace).toContain('outranked P3 · Format Case #1');
  });
});
