import { computeDiff } from './diffEngine';
import { gradeDeterministic } from './evalRunner';
import { redactPii } from './piiRedactor';
import type { DeterministicRubric, DiffHunk, EvalCase, EvalDataset } from './types';

export const ENGINE_VERSIONS = {
  redactor: 'pii-redactor@1.4.0',
  diffEngine: 'diff-engine@1.4.0',
  rubricGrader: 'rubric-grader@1.4.0',
} as const;

/**
 * Synchronous deterministic 64-bit FNV-1a hex digest (two independent 32-bit lanes).
 * Produces identical hashes across Chrome MV3, Node.js, jsdom, and CI without async SubtleCrypto.
 */
export function computeDeterministicHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i & 0xff) << 1);
    h2 = Math.imul(h2, 0x01000193);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

const CANONICAL_ENGINE_SPEC = JSON.stringify({
  versions: ENGINE_VERSIONS,
  redactorSpec: [
    'placeholders:[EMAIL|PHONE|SSN|CARD|ORDER|TERM|NAME|ADDRESS|ID]',
    'luhnCardValidation:strict',
    'idempotentShield:true',
  ],
  diffSpec: ['newlineNormalization:CRLF->LF', 'algorithm:diffWordsWithSpace'],
  graderSpec: [
    'mustContain:case-insensitive-substring',
    'mustNotContain:case-insensitive-substring',
    'regexMustMatch:safe-regex-i',
    'maxWords:whitespace-token-count',
    'ngramSimilarity:unigram-bigram-jaccard',
  ],
});

/** Fixed hash pinned to the exact redactor, diff engine, and grader behavior of this build. */
export const ENGINE_PIN_HASH = `eng_1.4.0_${computeDeterministicHash(CANONICAL_ENGINE_SPEC).slice(0, 8)}`;

export function computeDiffSignatureHash(
  aiDraft: string,
  humanFinal: string,
  hunks?: DiffHunk[],
): string {
  const computed = hunks ?? computeDiff(aiDraft, humanFinal).diffHunks;
  const canonical = JSON.stringify({
    engine: ENGINE_PIN_HASH,
    aiDraft: aiDraft.replace(/\r\n/g, '\n'),
    humanFinal: humanFinal.replace(/\r\n/g, '\n'),
    hunks: computed.map((h) => [h.added ? 1 : h.removed ? -1 : 0, h.value]),
  });
  return `diff_${computeDeterministicHash(canonical).slice(0, 12)}`;
}

function canonicalizeRubric(rubric: DeterministicRubric): Record<string, unknown> {
  return {
    mustContain: [...rubric.mustContain],
    mustNotContain: [...rubric.mustNotContain],
    regexMustMatch: rubric.regexMustMatch ?? null,
    maxWords: rubric.maxWords ?? null,
    minNgramSimilarity: rubric.minNgramSimilarity ?? null,
  };
}

export function getCaseRuleVersion(evalCase: Pick<EvalCase, 'ruleVersion'>): number {
  return typeof evalCase.ruleVersion === 'number' && evalCase.ruleVersion >= 1
    ? Math.floor(evalCase.ruleVersion)
    : 1;
}

export function computeCaseRuleHash(
  evalCase: Pick<EvalCase, 'scope' | 'tier' | 'qaNote' | 'rubric'>,
): string {
  const canonical = JSON.stringify({
    scope: evalCase.scope ?? 'customer_replies',
    tier: evalCase.tier ?? null,
    qaNote: (evalCase.qaNote ?? '').trim(),
    rubric: canonicalizeRubric(evalCase.rubric),
  });
  return `rule_${computeDeterministicHash(canonical).slice(0, 10)}`;
}

export function computeDatasetHash(dataset: EvalDataset): string {
  const canonical = JSON.stringify({
    enginePinHash: ENGINE_PIN_HASH,
    name: dataset.name,
    version: dataset.version,
    cases: dataset.cases.map((c) => ({
      id: c.id,
      scope: c.scope ?? 'customer_replies',
      ruleVersion: getCaseRuleVersion(c),
      ruleHash: computeCaseRuleHash(c),
      inputContext: c.inputContext,
      badAiOutput: c.badAiOutput,
      expectedHumanOutput: c.expectedHumanOutput,
      rubric: canonicalizeRubric(c.rubric),
    })),
  });
  return `ds_${computeDeterministicHash(canonical).slice(0, 12)}`;
}

export interface CiReplayCaseResult {
  caseId: string;
  caseNumber: number;
  passed: boolean;
  diffHash: string;
  ruleVersion: number;
  ruleHash: string;
  redactionIdempotent: boolean;
  diffDeterministic: boolean;
  gradingDeterministic: boolean;
  goldenPassed: boolean;
  pinStatus: 'matched' | 'unpinned' | 'drift';
  storedPinHash?: string;
  failures: string[];
}

export interface CiReplayReport {
  passed: boolean;
  enginePinHash: string;
  datasetHash: string;
  versions: typeof ENGINE_VERSIONS;
  replayedCasesCount: number;
  passedCasesCount: number;
  failedCasesCount: number;
  pinDriftCount: number;
  unpinnedCount: number;
  caseResults: CiReplayCaseResult[];
}

/**
 * Replays every stored case twice through the pinned redactor, diff engine, and deterministic
 * rubric grader before allowing a dataset to gate CI merges.
 */
export function replayStoredDraftsDeterminismCheck(
  dataset: EvalDataset,
  options?: { customRedactionTerms?: string[]; strictPinMatch?: boolean },
): CiReplayReport {
  const customTerms = options?.customRedactionTerms ?? [];
  const strictPinMatch = options?.strictPinMatch ?? false;

  const caseResults: CiReplayCaseResult[] = dataset.cases.map((evalCase: EvalCase, idx: number) => {
    const failures: string[] = [];

    // 1. Engine version pin check
    let pinStatus: 'matched' | 'unpinned' | 'drift' = 'unpinned';
    if (evalCase.enginePinHash) {
      if (evalCase.enginePinHash === ENGINE_PIN_HASH) {
        pinStatus = 'matched';
      } else {
        pinStatus = 'drift';
        failures.push(
          `Engine pin drift: rule pinned to ${evalCase.enginePinHash}, current engine is ${ENGINE_PIN_HASH}.`,
        );
      }
    } else if (strictPinMatch) {
      failures.push('Rule is missing an engine pin hash (re-pin dataset before gating merges).');
    }

    // 2. Redaction idempotency check (re-running redactPii on stored drafts must redact 0 new items)
    const rCtx = redactPii(evalCase.inputContext, customTerms);
    const rBad = redactPii(evalCase.badAiOutput, customTerms);
    const rExp = redactPii(evalCase.expectedHumanOutput, customTerms);
    const leakedRedactions =
      rCtx.report.totalRedacted + rBad.report.totalRedacted + rExp.report.totalRedacted;
    const redactionIdempotent =
      leakedRedactions === 0 &&
      rCtx.redactedText === evalCase.inputContext &&
      rBad.redactedText === evalCase.badAiOutput &&
      rExp.redactedText === evalCase.expectedHumanOutput;
    if (!redactionIdempotent) {
      failures.push(
        `Redaction non-idempotent: replay scrubbed ${leakedRedactions} unredacted item(s) in stored draft text.`,
      );
    }

    // 3. Diff determinism check (2x replay produces identical diff signature & matches stored diffHash)
    const diff1 = computeDiff(evalCase.badAiOutput, evalCase.expectedHumanOutput);
    const diff2 = computeDiff(evalCase.badAiOutput, evalCase.expectedHumanOutput);
    const hash1 = computeDiffSignatureHash(
      evalCase.badAiOutput,
      evalCase.expectedHumanOutput,
      diff1.diffHunks,
    );
    const hash2 = computeDiffSignatureHash(
      evalCase.badAiOutput,
      evalCase.expectedHumanOutput,
      diff2.diffHunks,
    );
    const storedHashMatches = !evalCase.diffHash || evalCase.diffHash === hash1;
    const diffDeterministic = hash1 === hash2 && diff1.changeRatio === diff2.changeRatio && storedHashMatches;
    if (!diffDeterministic) {
      failures.push(
        storedHashMatches
          ? 'Diff engine replay produced non-identical hunks across consecutive passes.'
          : `Stored diff hash (${evalCase.diffHash}) drifted from replayed hash (${hash1}).`,
      );
    }

    // 4. Grading determinism check (2x replay on both bad AI output and expected human output)
    const base1 = gradeDeterministic(evalCase.badAiOutput, evalCase.expectedHumanOutput, evalCase.rubric);
    const base2 = gradeDeterministic(evalCase.badAiOutput, evalCase.expectedHumanOutput, evalCase.rubric);
    const gold1 = gradeDeterministic(
      evalCase.expectedHumanOutput,
      evalCase.expectedHumanOutput,
      evalCase.rubric,
    );
    const gold2 = gradeDeterministic(
      evalCase.expectedHumanOutput,
      evalCase.expectedHumanOutput,
      evalCase.rubric,
    );
    const gradingDeterministic =
      JSON.stringify(base1) === JSON.stringify(base2) &&
      JSON.stringify(gold1) === JSON.stringify(gold2);
    if (!gradingDeterministic) {
      failures.push('Rubric grader produced inconsistent scores across repeated replays.');
    }

    const goldenPassed = gold1.passed;
    if (!goldenPassed) {
      failures.push(
        `Stored golden reply failed its own rule (${gold1.failedChecks[0] || 'rubric check failed'}).`,
      );
    }

    const computedRuleVersion = getCaseRuleVersion(evalCase);
    const computedRuleHash = computeCaseRuleHash(evalCase);
    if (evalCase.ruleHash && evalCase.ruleHash !== computedRuleHash) {
      failures.push(
        `Stored rule hash (${evalCase.ruleHash}) drifted from current rubric (${computedRuleHash}).`,
      );
    }

    return {
      caseId: evalCase.id,
      caseNumber: idx + 1,
      passed: failures.length === 0,
      diffHash: hash1,
      ruleVersion: computedRuleVersion,
      ruleHash: computedRuleHash,
      redactionIdempotent,
      diffDeterministic,
      gradingDeterministic,
      goldenPassed,
      pinStatus,
      storedPinHash: evalCase.enginePinHash,
      failures,
    };
  });

  const passedCasesCount = caseResults.filter((r) => r.passed).length;
  const failedCasesCount = caseResults.length - passedCasesCount;
  const pinDriftCount = caseResults.filter((r) => r.pinStatus === 'drift').length;
  const unpinnedCount = caseResults.filter((r) => r.pinStatus === 'unpinned').length;

  return {
    passed: caseResults.length > 0 && failedCasesCount === 0,
    enginePinHash: ENGINE_PIN_HASH,
    datasetHash: computeDatasetHash(dataset),
    versions: ENGINE_VERSIONS,
    replayedCasesCount: caseResults.length,
    passedCasesCount,
    failedCasesCount,
    pinDriftCount,
    unpinnedCount,
    caseResults,
  };
}
