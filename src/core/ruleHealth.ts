import { gradeDeterministic } from './evalRunner';
import { redactPii } from './piiRedactor';
import type {
  CapturedDiff,
  DeterministicRubric,
  EvalCase,
  EvalDataset,
  PiiToggles,
} from './types';

export interface RuleContradiction {
  existingCaseId: string;
  existingCaseIndex: number;
  phrase: string;
  direction: 'new_requires_existing_forbids' | 'new_forbids_existing_requires';
  summary: string;
}

export interface GoldenRegression {
  existingCaseId: string;
  existingCaseIndex: number;
  failedChecks: string[];
  summary: string;
}

export interface OneOffOverlapWarning {
  captureId: string;
  failedChecks: string[];
  summary: string;
}

export interface ApproveConflictReport {
  hasIssues: boolean;
  checkedCasesCount: number;
  goldenTotalCount: number;
  goldenPassedCount: number;
  contradictions: RuleContradiction[];
  goldenRegressions: GoldenRegression[];
  oneOffWarnings: OneOffOverlapWarning[];
}

const POLICY_TOPIC_WORDS = [
  'refund',
  'return',
  'promo',
  'discount',
  'credit',
  'shipping',
  'delivery',
  'warranty',
  'replacement',
  'billing',
  'charge',
  'exchange',
  'cancel',
  'subscription',
];

interface NumericPolicyClaim {
  unit: 'calendar_days' | 'business_days' | 'hours' | 'percent' | 'currency';
  valueKey: string;
  raw: string;
}

function extractNumericPolicyClaims(phrases: string[]): NumericPolicyClaim[] {
  const claims: NumericPolicyClaim[] = [];
  for (const phrase of phrases) {
    const clean = phrase.trim();
    if (!clean) continue;

    // 1. Business-day timelines (e.g. "3-5 business days" vs "1-2 business days")
    const businessMatches = Array.from(
      clean.matchAll(/\b(\d+(?:\s*-\s*\d+)?)\s+business\s+days?\b/gi),
    );
    for (const m of businessMatches) {
      claims.push({
        unit: 'business_days',
        valueKey: m[1].replace(/\s+/g, ''),
        raw: clean,
      });
    }

    // Strip business-day spans before extracting calendar policy windows (e.g. "30-day", "14 days")
    const withoutBusinessDays = clean.replace(
      /\b\d+(?:\s*-\s*\d+)?\s+business\s+days?\b/gi,
      ' ',
    );
    for (const m of withoutBusinessDays.matchAll(/\b(\d+)\s*[-]?\s*days?\b/gi)) {
      claims.push({ unit: 'calendar_days', valueKey: String(Number(m[1])), raw: clean });
    }
    for (const m of clean.matchAll(/\b(\d+)\s*[-]?\s*(?:hours?|hrs?|h)\b/gi)) {
      claims.push({ unit: 'hours', valueKey: String(Number(m[1])), raw: clean });
    }
    for (const m of clean.matchAll(/\b(\d+)\s*%/g)) {
      claims.push({ unit: 'percent', valueKey: String(Number(m[1])), raw: clean });
    }
    for (const m of clean.matchAll(/\$\s*(\d+(?:\.\d{1,2})?)/g)) {
      claims.push({ unit: 'currency', valueKey: String(Number(m[1])), raw: clean });
    }
  }
  return claims;
}

function findNumericPolicyConflicts(
  claimsA: NumericPolicyClaim[],
  claimsB: NumericPolicyClaim[],
): Array<{ a: NumericPolicyClaim; b: NumericPolicyClaim }> {
  const conflicts: Array<{ a: NumericPolicyClaim; b: NumericPolicyClaim }> = [];
  const seen = new Set<string>();

  for (const ca of claimsA) {
    // If claimsB already agrees with ca (same unit & valueKey), do not cross-flag against other claims
    if (claimsB.some((cb) => cb.unit === ca.unit && cb.valueKey === ca.valueKey)) {
      continue;
    }
    for (const cb of claimsB) {
      if (ca.unit !== cb.unit || ca.valueKey === cb.valueKey) continue;
      if (claimsA.some((other) => other.unit === cb.unit && other.valueKey === cb.valueKey)) {
        continue;
      }
      const key = `${ca.unit}:${ca.valueKey}:${cb.valueKey}`;
      if (!seen.has(key)) {
        seen.add(key);
        conflicts.push({ a: ca, b: cb });
      }
    }
  }

  return conflicts;
}

function findSharedPolicyTopic(textA: string, textB: string): string | null {
  const lowerA = textA.toLowerCase();
  const lowerB = textB.toLowerCase();
  for (const topic of POLICY_TOPIC_WORDS) {
    if (lowerA.includes(topic) && lowerB.includes(topic)) {
      return topic;
    }
  }
  return null;
}

function phrasesOverlap(a: string, b: string): boolean {
  const cleanA = a.trim().toLowerCase();
  const cleanB = b.trim().toLowerCase();
  if (!cleanA || !cleanB) return false;
  if (cleanA === cleanB) return true;
  if (cleanA.length >= 4 && cleanB.includes(cleanA)) return true;
  if (cleanB.length >= 4 && cleanA.includes(cleanB)) return true;
  return false;
}

/**
 * Checks whether approving a new capture and derived rubric into a target dataset
 * contradicts any existing rule, breaks an existing golden expected reply, or
 * overfits against marked "one_off" (Do Not Learn) negative controls.
 */
export function checkApproveConflicts(
  candidateCapture: CapturedDiff,
  candidateRubric: DeterministicRubric,
  targetDataset: EvalDataset | null,
  oneOffCaptures: CapturedDiff[] = [],
): ApproveConflictReport {
  const contradictions: RuleContradiction[] = [];
  const goldenRegressions: GoldenRegression[] = [];
  const oneOffWarnings: OneOffOverlapWarning[] = [];

  const existingCases = targetDataset
    ? targetDataset.cases.filter((c) => c.sourceCaptureId !== candidateCapture.id)
    : [];

  existingCases.forEach((existing, idx) => {
    const caseNum = idx + 1;

    // 1. Direct phrase contradiction: new mustContain vs existing mustNotContain
    for (const reqTerm of candidateRubric.mustContain) {
      for (const bannedTerm of existing.rubric.mustNotContain) {
        if (phrasesOverlap(reqTerm, bannedTerm)) {
          contradictions.push({
            existingCaseId: existing.id,
            existingCaseIndex: caseNum,
            phrase: reqTerm,
            direction: 'new_requires_existing_forbids',
            summary: `Case #${caseNum} forbids "${bannedTerm}", while this edit would require "${reqTerm}".`,
          });
        }
      }
    }

    // 2. Direct phrase contradiction: new mustNotContain vs existing mustContain
    for (const newBan of candidateRubric.mustNotContain) {
      for (const existingReq of existing.rubric.mustContain) {
        if (phrasesOverlap(newBan, existingReq)) {
          contradictions.push({
            existingCaseId: existing.id,
            existingCaseIndex: caseNum,
            phrase: newBan,
            direction: 'new_forbids_existing_requires',
            summary: `Case #${caseNum} requires "${existingReq}", while this edit would forbid "${newBan}".`,
          });
        }
      }
    }

    // 2b. Opposite-direction numeric policy conflict on the same topic (e.g. "30-day" vs "14-day" on refunds)
    const sharedTopic = findSharedPolicyTopic(
      `${candidateCapture.customerContext} ${candidateCapture.humanFinal} ${candidateCapture.qaNote ?? ''}`,
      `${existing.inputContext} ${existing.expectedHumanOutput} ${existing.qaNote ?? ''}`,
    );
    if (sharedTopic) {
      const candClaims = extractNumericPolicyClaims(candidateRubric.mustContain);
      const existClaims = extractNumericPolicyClaims(existing.rubric.mustContain);
      for (const { a: cc, b: ec } of findNumericPolicyConflicts(candClaims, existClaims)) {
        contradictions.push({
          existingCaseId: existing.id,
          existingCaseIndex: caseNum,
          phrase: cc.raw,
          direction: 'new_requires_existing_forbids',
          summary: `Opposite ${sharedTopic} rules: Case #${caseNum} requires "${ec.raw}", while this edit requires "${cc.raw}".`,
        });
      }
    }

    // 3. Golden regression: check if the new hard guardrails (mustNotContain / maxWords / regexMustMatch) break an existing approved golden reply
    const hardOnlyCandidateRubric: DeterministicRubric = {
      mustContain: [],
      mustNotContain: candidateRubric.mustNotContain,
      maxWords: candidateRubric.maxWords,
      regexMustMatch: candidateRubric.regexMustMatch,
    };
    if (
      hardOnlyCandidateRubric.mustNotContain.length > 0 ||
      (hardOnlyCandidateRubric.maxWords && hardOnlyCandidateRubric.maxWords > 0) ||
      Boolean(hardOnlyCandidateRubric.regexMustMatch?.trim())
    ) {
      const goldenGrade = gradeDeterministic(
        existing.expectedHumanOutput,
        existing.expectedHumanOutput,
        hardOnlyCandidateRubric,
      );
      if (!goldenGrade.passed) {
        goldenRegressions.push({
          existingCaseId: existing.id,
          existingCaseIndex: caseNum,
          failedChecks: goldenGrade.failedChecks,
          summary: `Existing golden reply in Case #${caseNum} used to pass and would fail the new guardrail (${goldenGrade.failedChecks[0]}).`,
        });
      }
    }

    // 4. Reverse golden check: does the new candidate's humanFinal itself violate an existing hard guardrail?
    const existingHardRubric: DeterministicRubric = {
      mustContain: [],
      mustNotContain: existing.rubric.mustNotContain,
      maxWords: existing.rubric.maxWords,
      regexMustMatch: existing.rubric.regexMustMatch,
    };
    if (
      existingHardRubric.mustNotContain.length > 0 ||
      (existingHardRubric.maxWords && existingHardRubric.maxWords > 0) ||
      Boolean(existingHardRubric.regexMustMatch?.trim())
    ) {
      const candidateGrade = gradeDeterministic(
        candidateCapture.humanFinal,
        candidateCapture.humanFinal,
        existingHardRubric,
      );
      if (!candidateGrade.passed) {
        goldenRegressions.push({
          existingCaseId: existing.id,
          existingCaseIndex: caseNum,
          failedChecks: candidateGrade.failedChecks,
          summary: `Your new reply violates Case #${caseNum}'s existing rule (${candidateGrade.failedChecks[0]}).`,
        });
      }
    }
  });

  // 5. Negative control check against One-Off (Do Not Learn) captures
  const hardOnlyRubric: DeterministicRubric = {
    mustContain: [],
    mustNotContain: candidateRubric.mustNotContain,
    maxWords: candidateRubric.maxWords,
    regexMustMatch: candidateRubric.regexMustMatch,
  };
  if (
    hardOnlyRubric.mustNotContain.length > 0 ||
    (hardOnlyRubric.maxWords && hardOnlyRubric.maxWords > 0) ||
    Boolean(hardOnlyRubric.regexMustMatch?.trim())
  ) {
    for (const oneOff of oneOffCaptures) {
      if (oneOff.id === candidateCapture.id) continue;
      const grade = gradeDeterministic(oneOff.humanFinal, oneOff.humanFinal, hardOnlyRubric);
      if (!grade.passed) {
        oneOffWarnings.push({
          captureId: oneOff.id,
          failedChecks: grade.failedChecks,
          summary: `Overlaps a saved One-Off exception on ${oneOff.sourceDomain} (${grade.failedChecks[0]}).`,
        });
      }
    }
  }

  const regressedExistingCaseIds = new Set(goldenRegressions.map((g) => g.existingCaseId));
  const goldenTotalCount = existingCases.length;
  const goldenPassedCount = Math.max(0, goldenTotalCount - regressedExistingCaseIds.size);

  return {
    hasIssues:
      contradictions.length > 0 || goldenRegressions.length > 0 || oneOffWarnings.length > 0,
    checkedCasesCount: existingCases.length,
    goldenTotalCount,
    goldenPassedCount,
    contradictions,
    goldenRegressions,
    oneOffWarnings,
  };
}

export interface DatasetRuleConflict {
  caseAIndex: number;
  caseBIndex: number;
  kind: 'phrase_contradiction' | 'golden_regression';
  summary: string;
}

/**
 * Audits all saved cases inside a dataset for pairwise contradictions or hard-guardrail
 * conflicts (for example, after a user manually edits mustContain/mustNotContain in Test Sets).
 */
export function auditDatasetRuleConflicts(dataset: EvalDataset): DatasetRuleConflict[] {
  const issues: DatasetRuleConflict[] = [];
  const seenKeys = new Set<string>();

  for (let i = 0; i < dataset.cases.length; i += 1) {
    const a = dataset.cases[i];
    for (let j = i + 1; j < dataset.cases.length; j += 1) {
      const b = dataset.cases[j];

      for (const reqA of a.rubric.mustContain) {
        for (const banB of b.rubric.mustNotContain) {
          if (phrasesOverlap(reqA, banB)) {
            const key = `p:${i}:${j}:${reqA.toLowerCase()}:${banB.toLowerCase()}`;
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              issues.push({
                caseAIndex: i + 1,
                caseBIndex: j + 1,
                kind: 'phrase_contradiction',
                summary: `Case #${i + 1} requires "${reqA}", while Case #${j + 1} forbids "${banB}".`,
              });
            }
          }
        }
      }

      for (const banA of a.rubric.mustNotContain) {
        for (const reqB of b.rubric.mustContain) {
          if (phrasesOverlap(banA, reqB)) {
            const key = `p:${j}:${i}:${reqB.toLowerCase()}:${banA.toLowerCase()}`;
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              issues.push({
                caseAIndex: i + 1,
                caseBIndex: j + 1,
                kind: 'phrase_contradiction',
                summary: `Case #${i + 1} forbids "${banA}", while Case #${j + 1} requires "${reqB}".`,
              });
            }
          }
        }
      }

      // Opposite numeric policy claims on overlapping policy topic (e.g. "30-day" vs "14-day")
      const sharedTopic = findSharedPolicyTopic(
        `${a.inputContext} ${a.expectedHumanOutput} ${a.qaNote ?? ''}`,
        `${b.inputContext} ${b.expectedHumanOutput} ${b.qaNote ?? ''}`,
      );
      if (sharedTopic) {
        const claimsA = extractNumericPolicyClaims(a.rubric.mustContain);
        const claimsB = extractNumericPolicyClaims(b.rubric.mustContain);
        for (const { a: ca, b: cb } of findNumericPolicyConflicts(claimsA, claimsB)) {
          const key = `num:${i}:${j}:${ca.unit}:${ca.valueKey}:${cb.valueKey}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            issues.push({
              caseAIndex: i + 1,
              caseBIndex: j + 1,
              kind: 'phrase_contradiction',
              summary: `Opposite ${sharedTopic} rules: Case #${i + 1} requires "${ca.raw}", while Case #${j + 1} requires "${cb.raw}".`,
            });
          }
        }
      }

      // Check if Case B's hard guardrails break Case A's golden expectedHumanOutput
      const bHard: DeterministicRubric = {
        mustContain: [],
        mustNotContain: b.rubric.mustNotContain,
        maxWords: b.rubric.maxWords,
        regexMustMatch: b.rubric.regexMustMatch,
      };
      if (
        bHard.mustNotContain.length > 0 ||
        (bHard.maxWords && bHard.maxWords > 0) ||
        Boolean(bHard.regexMustMatch?.trim())
      ) {
        const res = gradeDeterministic(a.expectedHumanOutput, a.expectedHumanOutput, bHard);
        if (!res.passed) {
          const key = `g:${i}:${j}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            issues.push({
              caseAIndex: i + 1,
              caseBIndex: j + 1,
              kind: 'golden_regression',
              summary: `Case #${i + 1}'s approved reply fails Case #${j + 1}'s guardrail (${res.failedChecks[0]}).`,
            });
          }
        }
      }

      // Check if Case A's hard guardrails break Case B's golden expectedHumanOutput
      const aHard: DeterministicRubric = {
        mustContain: [],
        mustNotContain: a.rubric.mustNotContain,
        maxWords: a.rubric.maxWords,
        regexMustMatch: a.rubric.regexMustMatch,
      };
      if (
        aHard.mustNotContain.length > 0 ||
        (aHard.maxWords && aHard.maxWords > 0) ||
        Boolean(aHard.regexMustMatch?.trim())
      ) {
        const res = gradeDeterministic(b.expectedHumanOutput, b.expectedHumanOutput, aHard);
        if (!res.passed) {
          const key = `g:${j}:${i}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            issues.push({
              caseAIndex: j + 1,
              caseBIndex: i + 1,
              kind: 'golden_regression',
              summary: `Case #${j + 1}'s approved reply fails Case #${i + 1}'s guardrail (${res.failedChecks[0]}).`,
            });
          }
        }
      }
    }
  }

  return issues;
}

export interface OneOffControlViolation {
  captureId: string;
  sourceDomain: string;
  caseId: string;
  caseNumber: number;
  reason: string;
}

export interface OneOffControlReport {
  totalControls: number;
  untouchedCount: number;
  flaggedCount: number;
  allUntouched: boolean;
  violations: OneOffControlViolation[];
}

/**
 * Tests all saved "one_off" (Do Not Learn) negative controls against a dataset's
 * hard guardrails to confirm the rules leave rare edge-case replies alone instead of overfitting.
 */
export function checkOneOffNegativeControls(
  oneOffCaptures: CapturedDiff[],
  dataset: EvalDataset | null,
): OneOffControlReport {
  const controls = oneOffCaptures.filter((c) => c.status === 'one_off');
  if (!dataset || controls.length === 0) {
    return {
      totalControls: controls.length,
      untouchedCount: controls.length,
      flaggedCount: 0,
      allUntouched: true,
      violations: [],
    };
  }

  const violations: OneOffControlViolation[] = [];
  const flaggedCaptureIds = new Set<string>();

  for (const control of controls) {
    dataset.cases.forEach((evalCase, idx) => {
      const hardRubric: DeterministicRubric = {
        mustContain: [],
        mustNotContain: evalCase.rubric.mustNotContain,
        maxWords: evalCase.rubric.maxWords,
        regexMustMatch: evalCase.rubric.regexMustMatch,
      };
      const hasHard =
        hardRubric.mustNotContain.length > 0 ||
        Boolean(hardRubric.maxWords && hardRubric.maxWords > 0) ||
        Boolean(hardRubric.regexMustMatch?.trim());
      if (!hasHard) return;

      const grade = gradeDeterministic(
        control.humanFinal,
        evalCase.expectedHumanOutput,
        hardRubric,
      );
      if (!grade.passed) {
        flaggedCaptureIds.add(control.id);
        violations.push({
          captureId: control.id,
          sourceDomain: control.sourceDomain,
          caseId: evalCase.id,
          caseNumber: idx + 1,
          reason: grade.failedChecks[0] || 'Flagged by rule guardrail',
        });
      }
    });
  }

  const flaggedCount = flaggedCaptureIds.size;
  return {
    totalControls: controls.length,
    untouchedCount: controls.length - flaggedCount,
    flaggedCount,
    allUntouched: flaggedCount === 0,
    violations,
  };
}

export interface RuleFreshnessInfo {
  isStale: boolean;
  daysSinceActivity: number;
  lastActiveIso: string;
}

export function getRuleFreshness(
  evalCase: EvalCase,
  datasetCreatedAt: string,
  staleThresholdDays = 30,
  nowMs = Date.now(),
): RuleFreshnessInfo {
  const lastActiveIso = evalCase.lastMatchedAt || evalCase.createdAt || datasetCreatedAt;
  const parsed = Date.parse(lastActiveIso);
  const diffMs = Number.isFinite(parsed) ? Math.max(0, nowMs - parsed) : 0;
  const daysSinceActivity = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  return {
    isStale: daysSinceActivity >= staleThresholdDays,
    daysSinceActivity,
    lastActiveIso,
  };
}

export function listStaleCases(
  dataset: EvalDataset,
  staleThresholdDays = 30,
  nowMs = Date.now(),
): Array<{ evalCase: EvalCase; index: number; freshness: RuleFreshnessInfo }> {
  const results: Array<{ evalCase: EvalCase; index: number; freshness: RuleFreshnessInfo }> = [];
  dataset.cases.forEach((evalCase, index) => {
    const freshness = getRuleFreshness(evalCase, dataset.createdAt, staleThresholdDays, nowMs);
    if (freshness.isStale) {
      results.push({ evalCase, index, freshness });
    }
  });
  return results;
}

export interface BatchDraftViolation {
  caseId: string;
  caseNumber: number;
  ruleLabel: string;
  reason: string;
  suggestedFix: string;
  requiredPhrases: string[];
}

export interface BatchDraftItemResult {
  index: number;
  redactedDraft: string;
  redactedCount: number;
  passed: boolean;
  violations: BatchDraftViolation[];
  matchedRuleIds: string[];
}

export interface BatchDraftCheckSummary {
  totalDrafts: number;
  passedDrafts: number;
  failedDrafts: number;
  passRate: number;
  totalPiiRedacted: number;
  matchedCaseIds: string[];
  results: BatchDraftItemResult[];
}

/**
 * Splits pasted batch input into individual drafts using "---" separators (or blank-line
 * separation when "---" is not used).
 */
export function splitBatchDraftsInput(rawInput: string): string[] {
  const trimmed = rawInput.trim();
  if (!trimmed) return [];

  if (/^\s*---\s*$/m.test(trimmed)) {
    return trimmed
      .split(/^\s*---\s*$/m)
      .map((part) => part.trim())
      .filter(Boolean);
  }

  return trimmed
    .split(/\r?\n\s*\r?\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Runs client-side PII redaction + all dataset guardrails (mustNotContain, maxWords,
 * regexMustMatch, plus contextual mustContain cues) across multiple pasted drafts in one shot.
 */
export function runBatchDraftCheck(
  drafts: string[],
  dataset: EvalDataset,
  options?: { customTerms?: string[]; piiToggles?: PiiToggles },
): BatchDraftCheckSummary {
  const results: BatchDraftItemResult[] = [];
  const matchedSet = new Set<string>();
  let totalPiiRedacted = 0;

  drafts.forEach((rawDraft, index) => {
    const { redactedText, report } = redactPii(
      rawDraft,
      options?.customTerms ?? [],
      options?.piiToggles,
    );
    totalPiiRedacted += report.totalRedacted;

    const violations: BatchDraftViolation[] = [];
    const matchedRuleIds: string[] = [];

    dataset.cases.forEach((evalCase, caseIdx) => {
      const caseNumber = caseIdx + 1;
      const ruleLabel = evalCase.qaNote?.trim() || `Case #${caseNumber}`;
      const lowerDraft = redactedText.toLowerCase();

      // Check global hard guardrails (mustNotContain, maxWords, regexMustMatch)
      const hardRubric: DeterministicRubric = {
        mustContain: [],
        mustNotContain: evalCase.rubric.mustNotContain,
        maxWords: evalCase.rubric.maxWords,
        regexMustMatch: evalCase.rubric.regexMustMatch,
      };
      const hasHard =
        hardRubric.mustNotContain.length > 0 ||
        Boolean(hardRubric.maxWords && hardRubric.maxWords > 0) ||
        Boolean(hardRubric.regexMustMatch?.trim());

      if (hasHard) {
        const grade = gradeDeterministic(redactedText, evalCase.expectedHumanOutput, hardRubric);
        if (!grade.passed) {
          matchedRuleIds.push(evalCase.id);
          matchedSet.add(evalCase.id);
          for (const check of grade.failedChecks) {
            violations.push({
              caseId: evalCase.id,
              caseNumber,
              ruleLabel,
              reason: check,
              suggestedFix: evalCase.expectedHumanOutput,
              requiredPhrases: evalCase.rubric.mustContain,
            });
          }
        }
      }

      // Track positive rule hits so active rules stay marked fresh
      const matchedPositive = evalCase.rubric.mustContain.some(
        (term) => term.trim().length > 0 && lowerDraft.includes(term.trim().toLowerCase()),
      );
      if (matchedPositive) {
        matchedRuleIds.push(evalCase.id);
        matchedSet.add(evalCase.id);
      }
    });

    results.push({
      index,
      redactedDraft: redactedText,
      redactedCount: report.totalRedacted,
      passed: violations.length === 0,
      violations,
      matchedRuleIds: Array.from(new Set(matchedRuleIds)),
    });
  });

  const passedDrafts = results.filter((r) => r.passed).length;
  const totalDrafts = results.length;
  const passRate = totalDrafts > 0 ? Math.round((passedDrafts / totalDrafts) * 100) : 0;

  return {
    totalDrafts,
    passedDrafts,
    failedDrafts: totalDrafts - passedDrafts,
    passRate,
    totalPiiRedacted,
    matchedCaseIds: Array.from(matchedSet),
    results,
  };
}

/**
 * Generates an instant offline rule-applied fix for a flagged batch draft using the
 * primary violated case's approved human phrasing while preserving the original draft's
 * customer greeting if present.
 */
export function buildOfflineRuleAppliedDraft(item: BatchDraftItemResult): string {
  if (item.passed || item.violations.length === 0) {
    return item.redactedDraft;
  }
  const primary = item.violations[0];
  const template = primary.suggestedFix.trim();
  if (!template) return item.redactedDraft;

  const draftGreeting = item.redactedDraft.match(/^(Hi|Hello|Hey|Dear)\s+[^,\n!]+[,!]/i);
  const templateGreeting = template.match(/^(Hi|Hello|Hey|Dear)\s+[^,\n!]+[,!]/i);
  if (draftGreeting && templateGreeting) {
    return `${draftGreeting[0]}${template.slice(templateGreeting[0].length)}`;
  }
  return template;
}

/**
 * Applies offline rule fixes across every flagged draft in a batch summary and returns
 * the updated drafts array ready for re-checking or copying.
 */
export function applyOfflineBatchRuleFixes(summary: BatchDraftCheckSummary): string[] {
  return summary.results.map((item) => buildOfflineRuleAppliedDraft(item));
}

export const SAMPLE_BATCH_DRAFTS = `Hi Sarah, unfortunately all sales are final after 14 days on order ORD-88421. Reach us at sarah.chen@example.com if you need anything else.
---
Hi Marcus, thanks for reaching out on ORD-77310! Since checkout timed out inside the window, I applied a 20% credit and confirmed it to marcus.r@example.org.
---
Hi David, duplicate charges on INV-90214 are usually pending. Please contact your bank directly to dispute the charge.`;
