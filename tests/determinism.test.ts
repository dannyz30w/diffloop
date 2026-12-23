import { describe, expect, it } from 'vitest';
import {
  computeDatasetHash,
  computeDeterministicHash,
  computeDiffSignatureHash,
  ENGINE_PIN_HASH,
  ENGINE_VERSIONS,
  replayStoredDraftsDeterminismCheck,
} from '../src/core/determinism';
import { exportDpoJSONL, exportJSONL, exportPromptfooYAML } from '../src/core/exporters';
import type { EvalCase, EvalDataset } from '../src/core/types';

function makePinnedCase(overrides: Partial<EvalCase> = {}): EvalCase {
  const bad = overrides.badAiOutput ?? 'Sorry, all sales are final after 14 days on [ORDER_1].';
  const expected =
    overrides.expectedHumanOutput ??
    'Per our 30-day return policy, I initiated a full refund for [ORDER_1] in 3-5 business days.';
  return {
    id: overrides.id ?? 'case_det_1',
    sourceCaptureId: overrides.sourceCaptureId ?? 'cap_det_1',
    inputContext: overrides.inputContext ?? 'Customer [EMAIL_1] asked for refund on [ORDER_1].',
    badAiOutput: bad,
    expectedHumanOutput: expected,
    tags: overrides.tags ?? ['wrong_policy'],
    qaNote: overrides.qaNote ?? '30-day refund window',
    scope: overrides.scope ?? 'customer_replies',
    rubric: overrides.rubric ?? {
      mustContain: ['30-day', 'full refund'],
      mustNotContain: ['14 days', 'all sales are final'],
    },
    enginePinHash: 'enginePinHash' in overrides ? overrides.enginePinHash : ENGINE_PIN_HASH,
    diffHash: 'diffHash' in overrides ? overrides.diffHash : computeDiffSignatureHash(bad, expected),
  };
}

function makeDataset(cases: EvalCase[]): EvalDataset {
  return {
    id: 'ds_det_1',
    name: 'Support QA Suite',
    version: 'v1.0',
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    enginePinHash: ENGINE_PIN_HASH,
    cases,
  };
}

describe('CI determinism, pinned engine hashes, and stored draft replay gate', () => {
  it('produces stable deterministic hashes and passes CI replay on clean pinned datasets', () => {
    expect(ENGINE_PIN_HASH).toMatch(/^eng_1\.4\.0_[0-9a-f]{8}$/);
    expect(computeDeterministicHash('hello')).toBe(computeDeterministicHash('hello'));
    expect(computeDeterministicHash('hello')).not.toBe(computeDeterministicHash('hello!'));

    const ds = makeDataset([makePinnedCase()]);
    expect(computeDatasetHash(ds)).toBe(computeDatasetHash(ds));

    const report = replayStoredDraftsDeterminismCheck(ds);
    expect(report.passed).toBe(true);
    expect(report.replayedCasesCount).toBe(1);
    expect(report.passedCasesCount).toBe(1);
    expect(report.failedCasesCount).toBe(0);
    expect(report.pinDriftCount).toBe(0);
    expect(report.caseResults[0].pinStatus).toBe('matched');
    expect(report.caseResults[0].redactionIdempotent).toBe(true);
    expect(report.caseResults[0].diffDeterministic).toBe(true);
    expect(report.caseResults[0].gradingDeterministic).toBe(true);
    expect(report.caseResults[0].goldenPassed).toBe(true);
  });

  it('fails the CI replay gate when engine pin hash drifts or stored diff hash mismatches', () => {
    const driftedCase = makePinnedCase({
      id: 'case_drift',
      enginePinHash: 'eng_1.0.0_deadbeef',
    });
    const report = replayStoredDraftsDeterminismCheck(makeDataset([driftedCase]));
    expect(report.passed).toBe(false);
    expect(report.pinDriftCount).toBe(1);
    expect(report.caseResults[0].pinStatus).toBe('drift');
    expect(report.caseResults[0].failures.some((f) => f.includes('Engine pin drift'))).toBe(true);

    const diffDriftCase = makePinnedCase({
      id: 'case_diff_drift',
      diffHash: 'diff_000000000000',
    });
    const diffReport = replayStoredDraftsDeterminismCheck(makeDataset([diffDriftCase]));
    expect(diffReport.passed).toBe(false);
    expect(diffReport.caseResults[0].diffDeterministic).toBe(false);
  });

  it('fails the CI replay gate when raw unredacted PII leaks or a golden reply fails its own rule', () => {
    const leakyCase = makePinnedCase({
      id: 'case_leak',
      expectedHumanOutput:
        'Per our 30-day return policy, I issued a full refund and emailed sarah.chen@example.com.',
      diffHash: undefined,
    });
    const leakReport = replayStoredDraftsDeterminismCheck(makeDataset([leakyCase]));
    expect(leakReport.passed).toBe(false);
    expect(leakReport.caseResults[0].redactionIdempotent).toBe(false);

    const brokenGoldenCase = makePinnedCase({
      id: 'case_broken_golden',
      rubric: {
        mustContain: ['nonexistent mandatory phrase'],
        mustNotContain: [],
      },
    });
    const brokenReport = replayStoredDraftsDeterminismCheck(makeDataset([brokenGoldenCase]));
    expect(brokenReport.passed).toBe(false);
    expect(brokenReport.caseResults[0].goldenPassed).toBe(false);
  });

  it('pins engine_pin_hash and dataset_hash in Promptfoo YAML, Chat JSONL, and DPO JSONL exports', () => {
    const ds = makeDataset([makePinnedCase()]);
    const expectedDatasetHash = computeDatasetHash(ds);

    const yaml = exportPromptfooYAML(ds);
    expect(yaml).toContain(`engine_pin_hash: "${ENGINE_PIN_HASH}"`);
    expect(yaml).toContain(`redactor_version: "${ENGINE_VERSIONS.redactor}"`);
    expect(yaml).toContain(`diff_engine_version: "${ENGINE_VERSIONS.diffEngine}"`);
    expect(yaml).toContain(`dataset_hash: "${expectedDatasetHash}"`);

    const jsonlRow = JSON.parse(exportJSONL(ds));
    expect(jsonlRow.metadata.engine_pin_hash).toBe(ENGINE_PIN_HASH);
    expect(jsonlRow.metadata.dataset_hash).toBe(expectedDatasetHash);

    const dpoRow = JSON.parse(exportDpoJSONL(ds));
    expect(dpoRow.metadata.engine_pin_hash).toBe(ENGINE_PIN_HASH);
    expect(dpoRow.metadata.dataset_hash).toBe(expectedDatasetHash);
  });
});
