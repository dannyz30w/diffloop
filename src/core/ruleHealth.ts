import { gradeDeterministic } from './evalRunner';
import { redactPii } from './piiRedactor';
import type {
  CapturedDiff,
  DeterministicRubric,
  ErrorTag,
  EvalCase,
  EvalDataset,
  PiiToggles,
  RuleScope,
  RuleTier,
} from './types';

export type ConflictSeverity = 'blocking' | 'warning';

export const RULE_TIER_OPTIONS: Array<{
  id: RuleTier;
  rank: 1 | 2 | 3;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'facts_policy',
    rank: 1,
    label: 'P1: Facts & Policy',
    shortLabel: 'P1 · Facts',
    description: 'Accuracy, refund windows, and required steps (always wins conflicts).',
  },
  {
    id: 'tone_voice',
    rank: 2,
    label: 'P2: Voice & Tone',
    shortLabel: 'P2 · Tone',
    description: 'Brand voice and phrasing habits (outranks length rules).',
  },
  {
    id: 'brevity_format',
    rank: 3,
    label: 'P3: Brevity & Format',
    shortLabel: 'P3 · Format',
    description: 'Length and formatting preferences (yields when Facts or Tone need detail).',
  },
];

export function inferRuleTier(tags?: ErrorTag[], explicitTier?: RuleTier): RuleTier {
  if (explicitTier) return explicitTier;
  const list = tags ?? [];
  if (
    list.includes('wrong_policy') ||
    list.includes('hallucinated_fact') ||
    list.includes('missing_step')
  ) {
    return 'facts_policy';
  }
  if (list.includes('formatting') && !list.includes('wrong_tone') && !list.includes('custom')) {
    return 'brevity_format';
  }
  return 'tone_voice';
}

export function getRuleTierRank(tier: RuleTier): 1 | 2 | 3 {
  if (tier === 'facts_policy') return 1;
  if (tier === 'tone_voice') return 2;
  return 3;
}

export function formatRuleTierLabel(tier: RuleTier, short = false): string {
  const found = RULE_TIER_OPTIONS.find((t) => t.id === tier) ?? RULE_TIER_OPTIONS[0];
  return short ? found.shortLabel : found.label;
}

export const RULE_SCOPE_OPTIONS: Array<{ id: RuleScope; label: string; shortLabel: string }> = [
  { id: 'customer_replies', label: 'Customer Replies', shortLabel: 'Customer Replies' },
  { id: 'internal_notes', label: 'Internal Notes', shortLabel: 'Internal Notes' },
  { id: 'vip_escalations', label: 'VIP / Escalations', shortLabel: 'VIP / Escalations' },
  { id: 'all_channels', label: 'All Channels', shortLabel: 'All Channels' },
];

export function normalizeRuleScope(scope?: RuleScope): RuleScope {
  return scope ?? 'customer_replies';
}

export function formatRuleScopeLabel(scope?: RuleScope): string {
  const norm = normalizeRuleScope(scope);
  return RULE_SCOPE_OPTIONS.find((s) => s.id === norm)?.label ?? 'Customer Replies';
}

export function scopesOverlap(scopeA?: RuleScope, scopeB?: RuleScope): boolean {
  const a = normalizeRuleScope(scopeA);
  const b = normalizeRuleScope(scopeB);
  return a === 'all_channels' || b === 'all_channels' || a === b;
}

export interface RuleContradiction {
  existingCaseId: string;
  existingCaseIndex: number;
  phrase: string;
  direction: 'new_requires_existing_forbids' | 'new_forbids_existing_requires';
  severity: ConflictSeverity;
  summary: string;
}

export interface GoldenRegression {
  existingCaseId: string;
  existingCaseIndex: number;
  failedChecks: string[];
  severity: ConflictSeverity;
  summary: string;
}

export interface OneOffOverlapWarning {
  captureId: string;
  failedChecks: string[];
  severity: 'warning';
  summary: string;
}

export interface ApproveConflictReport {
  hasIssues: boolean;
  hasBlockingConflicts: boolean;
  blockingCount: number;
  warningCount: number;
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
  candidateScope?: RuleScope,
): ApproveConflictReport {
  const contradictions: RuleContradiction[] = [];
  const goldenRegressions: GoldenRegression[] = [];
  const oneOffWarnings: OneOffOverlapWarning[] = [];
  const effectiveCandidateScope = normalizeRuleScope(candidateScope ?? candidateCapture.scope);

  const existingCases = targetDataset
    ? targetDataset.cases.filter((c) => c.sourceCaptureId !== candidateCapture.id)
    : [];

  existingCases.forEach((existing, idx) => {
    const caseNum = idx + 1;
    const existingScope = normalizeRuleScope(existing.scope);
    const sameScope = scopesOverlap(effectiveCandidateScope, existingScope);
    const severity: ConflictSeverity = sameScope ? 'blocking' : 'warning';
    const scopeSuffix = sameScope
      ? ''
      : ` (different scopes: ${formatRuleScopeLabel(existingScope)} vs ${formatRuleScopeLabel(effectiveCandidateScope)})`;

    // 1. Direct phrase contradiction: new mustContain vs existing mustNotContain
    for (const reqTerm of candidateRubric.mustContain) {
      for (const bannedTerm of existing.rubric.mustNotContain) {
        if (phrasesOverlap(reqTerm, bannedTerm)) {
          contradictions.push({
            existingCaseId: existing.id,
            existingCaseIndex: caseNum,
            phrase: reqTerm,
            direction: 'new_requires_existing_forbids',
            severity,
            summary: `Case #${caseNum} forbids "${bannedTerm}", while this edit would require "${reqTerm}"${scopeSuffix}.`,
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
            severity,
            summary: `Case #${caseNum} requires "${existingReq}", while this edit would forbid "${newBan}"${scopeSuffix}.`,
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
          severity,
          summary: `Opposite ${sharedTopic} rules: Case #${caseNum} requires "${ec.raw}", while this edit requires "${cc.raw}"${scopeSuffix}.`,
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
          severity,
          summary: `Existing golden reply in Case #${caseNum} used to pass and would fail the new guardrail (${goldenGrade.failedChecks[0]})${scopeSuffix}.`,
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
          severity,
          summary: `Your new reply violates Case #${caseNum}'s existing rule (${candidateGrade.failedChecks[0]})${scopeSuffix}.`,
        });
      }
    }
  });

  // 5. Negative control check against One-Off (Do Not Learn) captures (always a soft warning)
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
          severity: 'warning',
          summary: `Overlaps a saved One-Off exception on ${oneOff.sourceDomain} (${grade.failedChecks[0]}).`,
        });
      }
    }
  }

  const regressedExistingCaseIds = new Set(goldenRegressions.map((g) => g.existingCaseId));
  const goldenTotalCount = existingCases.length;
  const goldenPassedCount = Math.max(0, goldenTotalCount - regressedExistingCaseIds.size);

  const blockingCount =
    contradictions.filter((c) => c.severity === 'blocking').length +
    goldenRegressions.filter((g) => g.severity === 'blocking').length;
  const warningCount =
    contradictions.filter((c) => c.severity === 'warning').length +
    goldenRegressions.filter((g) => g.severity === 'warning').length +
    oneOffWarnings.length;

  return {
    hasIssues: blockingCount > 0 || warningCount > 0,
    hasBlockingConflicts: blockingCount > 0,
    blockingCount,
    warningCount,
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
  severity: ConflictSeverity;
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
      const sameScope = scopesOverlap(a.scope, b.scope);
      const severity: ConflictSeverity = sameScope ? 'blocking' : 'warning';
      const scopeSuffix = sameScope
        ? ''
        : ` (${formatRuleScopeLabel(a.scope)} vs ${formatRuleScopeLabel(b.scope)})`;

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
                severity,
                summary: `Case #${i + 1} requires "${reqA}", while Case #${j + 1} forbids "${banB}"${scopeSuffix}.`,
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
                severity,
                summary: `Case #${i + 1} forbids "${banA}", while Case #${j + 1} requires "${reqB}"${scopeSuffix}.`,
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
              severity,
              summary: `Opposite ${sharedTopic} rules: Case #${i + 1} requires "${ca.raw}", while Case #${j + 1} requires "${cb.raw}"${scopeSuffix}.`,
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
              severity,
              summary: `Case #${i + 1}'s approved reply fails Case #${j + 1}'s guardrail (${res.failedChecks[0]})${scopeSuffix}.`,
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
              severity,
              summary: `Case #${j + 1}'s approved reply fails Case #${i + 1}'s guardrail (${res.failedChecks[0]})${scopeSuffix}.`,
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
  daysSinceFired: number;
  lastActiveIso: string;
  lastFiredIso: string;
  lastFiredLabel: string;
  keptAt?: string;
}

const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatShortDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Unknown date';
  const d = new Date(ms);
  return `${MONTH_ABBR[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

export function getRuleFreshness(
  evalCase: EvalCase,
  datasetCreatedAt: string,
  staleThresholdDays = 30,
  nowMs = Date.now(),
): RuleFreshnessInfo {
  const lastFiredIso = evalCase.lastMatchedAt || evalCase.createdAt || datasetCreatedAt;
  const firedMs = Date.parse(lastFiredIso);
  const reviewedMs = evalCase.lastReviewedAt ? Date.parse(evalCase.lastReviewedAt) : NaN;

  const hasNewerKeep =
    Number.isFinite(reviewedMs) && (!Number.isFinite(firedMs) || reviewedMs > firedMs);
  const lastActiveIso = hasNewerKeep && evalCase.lastReviewedAt ? evalCase.lastReviewedAt : lastFiredIso;
  const activeMs = Date.parse(lastActiveIso);

  const dayMs = 1000 * 60 * 60 * 24;
  const daysSinceFired = Number.isFinite(firedMs)
    ? Math.floor(Math.max(0, nowMs - firedMs) / dayMs)
    : 0;
  const daysSinceActivity = Number.isFinite(activeMs)
    ? Math.floor(Math.max(0, nowMs - activeMs) / dayMs)
    : 0;

  return {
    isStale: daysSinceActivity >= staleThresholdDays,
    daysSinceActivity,
    daysSinceFired,
    lastActiveIso,
    lastFiredIso,
    lastFiredLabel: formatShortDate(lastFiredIso),
    keptAt: hasNewerKeep ? evalCase.lastReviewedAt : undefined,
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
  tier: RuleTier;
  tierRank: 1 | 2 | 3;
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
          const tier = inferRuleTier(evalCase.tags, evalCase.tier);
          const tierRank = getRuleTierRank(tier);
          matchedRuleIds.push(evalCase.id);
          matchedSet.add(evalCase.id);
          for (const check of grade.failedChecks) {
            violations.push({
              caseId: evalCase.id,
              caseNumber,
              ruleLabel,
              tier,
              tierRank,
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

    violations.sort((a, b) => a.tierRank - b.tierRank || a.caseNumber - b.caseNumber);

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

export function describeAppliedRuleFix(item: BatchDraftItemResult): string | null {
  if (item.passed || item.violations.length === 0) return null;
  const primary = item.violations[0];
  const primaryLabel = `${formatRuleTierLabel(primary.tier, true)} · Case #${primary.caseNumber} (${primary.ruleLabel})`;
  const yielded = item.violations
    .slice(1)
    .filter((v) => v.caseId !== primary.caseId)
    .map((v) => `${formatRuleTierLabel(v.tier, true)} Case #${v.caseNumber}`);
  if (yielded.length === 0) {
    return `Applied ${primaryLabel}.`;
  }
  return `Applied ${primaryLabel} (outranked ${Array.from(new Set(yielded)).join(', ')}).`;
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
