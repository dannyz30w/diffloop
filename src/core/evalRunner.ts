import { createId } from './defaults';
import { computeCaseRuleHash, getCaseRuleVersion } from './determinism';
import type {
  ByokKeys,
  DeterministicRubric,
  EvalCase,
  EvalCaseResult,
  EvalDataset,
  EvalRunConfig,
  EvalRunResult,
} from './types';

export type LiveProviderMode = Exclude<EvalRunResult['mode'], 'offline_rubric'>;

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s[\]-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function computeNgramSimilarity(output: string, expected: string): number {
  const outWords = tokenizeWords(output);
  const expWords = tokenizeWords(expected);

  if (outWords.length === 0 && expWords.length === 0) return 1;
  if (outWords.length === 0 || expWords.length === 0) return 0;

  const buildGrams = (words: string[]): Set<string> => {
    const grams = new Set<string>();
    for (const w of words) grams.add(`1:${w}`);
    for (let i = 0; i < words.length - 1; i++) {
      grams.add(`2:${words[i]}_${words[i + 1]}`);
    }
    return grams;
  };

  const outGrams = buildGrams(outWords);
  const expGrams = buildGrams(expWords);

  let intersection = 0;
  for (const g of outGrams) {
    if (expGrams.has(g)) intersection += 1;
  }
  const union = outGrams.size + expGrams.size - intersection;
  if (union === 0) return 0;
  return Number((intersection / union).toFixed(4));
}

const MAX_RUBRIC_REGEX_LENGTH = 200;
// Rejects common catastrophic backtracking (ReDoS) nested quantifier groups such as (.+)+ or (\w+)*
const NESTED_QUANTIFIER_RE = /\([^()]*[+*][^()]*\)[+*{]/;

export function isSafeRegexPattern(pattern: string): boolean {
  if (pattern.length > MAX_RUBRIC_REGEX_LENGTH) return false;
  if (NESTED_QUANTIFIER_RE.test(pattern)) return false;
  return true;
}

export function gradeDeterministic(
  output: string,
  expected: string,
  rubric: DeterministicRubric,
): { passed: boolean; score: number; failedChecks: string[]; hardGuardrailFailed: boolean } {
  const failedChecks: string[] = [];
  let totalChecks = 0;
  let passedChecks = 0;
  let hardGuardrailFailed = false;

  const lowerOut = output.toLowerCase();

  for (const term of rubric.mustContain) {
    const clean = term.trim();
    if (!clean) continue;
    totalChecks += 1;
    if (lowerOut.includes(clean.toLowerCase())) {
      passedChecks += 1;
    } else {
      failedChecks.push(`Missing required text: "${clean}"`);
    }
  }

  for (const banned of rubric.mustNotContain) {
    const clean = banned.trim();
    if (!clean) continue;
    totalChecks += 1;
    if (!lowerOut.includes(clean.toLowerCase())) {
      passedChecks += 1;
    } else {
      failedChecks.push(`Contains forbidden text: "${clean}"`);
      hardGuardrailFailed = true;
    }
  }

  if (rubric.regexMustMatch && rubric.regexMustMatch.trim().length > 0) {
    totalChecks += 1;
    const rawPattern = rubric.regexMustMatch.trim();
    if (!isSafeRegexPattern(rawPattern)) {
      failedChecks.push('Rejected unsafe or overly long regex in rubric.');
    } else {
      try {
        const re = new RegExp(rawPattern, 'i');
        if (re.test(output)) {
          passedChecks += 1;
        } else {
          failedChecks.push(`Failed regex match: /${rawPattern}/i`);
        }
      } catch {
        failedChecks.push(`Invalid regex in rubric: "${rawPattern}"`);
      }
    }
  }

  if (typeof rubric.maxWords === 'number' && rubric.maxWords > 0) {
    totalChecks += 1;
    const words = countWords(output);
    if (words <= rubric.maxWords) {
      passedChecks += 1;
    } else {
      failedChecks.push(`Exceeded maxWords (${words} > ${rubric.maxWords})`);
      hardGuardrailFailed = true;
    }
  }

  if (typeof rubric.minNgramSimilarity === 'number' && rubric.minNgramSimilarity > 0) {
    totalChecks += 1;
    const sim = computeNgramSimilarity(output, expected);
    if (sim >= rubric.minNgramSimilarity) {
      passedChecks += 1;
    } else {
      failedChecks.push(
        `N-gram similarity ${sim.toFixed(2)} below minimum ${rubric.minNgramSimilarity.toFixed(2)}`,
      );
    }
  }

  if (totalChecks === 0) {
    const sim = computeNgramSimilarity(output, expected);
    const passed = sim >= 0.2;
    return {
      passed,
      score: Math.round(sim * 100),
      failedChecks: passed ? [] : ['Output diverges significantly from expected human reply'],
      hardGuardrailFailed: false,
    };
  }

  const score = Math.round((passedChecks / totalChecks) * 100);
  return {
    passed: failedChecks.length === 0,
    score,
    failedChecks,
    hardGuardrailFailed,
  };
}

async function callProviderPrompt(
  mode: LiveProviderMode,
  systemPrompt: string,
  userContext: string,
  config: EvalRunConfig,
): Promise<string> {
  const fetchFn = config.fetchImpl ?? fetch;
  const byok = config.byok ?? {};

  if (mode === 'ollama') {
    const endpoint = (byok.ollamaEndpoint || 'http://localhost:11434').replace(/\/$/, '');
    const model = byok.ollamaModel || 'llama3.2';
    const res = await fetchFn(`${endpoint}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: config.signal,
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContext },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`Ollama HTTP ${res.status}: ${res.statusText || 'Request failed'}`);
    }
    const data = (await res.json()) as { message?: { content?: string }; response?: string };
    return data.message?.content ?? data.response ?? '';
  }

  if (mode === 'openai') {
    const apiKey = byok.openaiApiKey?.trim();
    if (!apiKey) throw new Error('Missing OpenAI API key in local Settings.');
    const model = byok.openaiModel || 'gpt-4o-mini';
    const res = await fetchFn('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: config.signal,
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContext },
        ],
        temperature: 0.2,
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI HTTP ${res.status}: ${res.statusText || 'Request failed'}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '';
  }

  if (mode === 'anthropic') {
    const apiKey = byok.anthropicApiKey?.trim();
    if (!apiKey) throw new Error('Missing Anthropic API key in local Settings.');
    const model = byok.anthropicModel || 'claude-3-5-haiku-latest';
    const res = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      signal: config.signal,
      body: JSON.stringify({
        model,
        max_tokens: 512,
        system: systemPrompt,
        messages: [{ role: 'user', content: userContext }],
      }),
    });
    if (!res.ok) {
      throw new Error(`Anthropic HTTP ${res.status}: ${res.statusText || 'Request failed'}`);
    }
    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    return data.content?.find((c) => c.type === 'text')?.text ?? '';
  }

  const apiKey = byok.geminiApiKey?.trim();
  if (!apiKey) throw new Error('Missing Gemini API key in local Settings.');
  const model = byok.geminiModel || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: config.signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userContext }] }],
    }),
  });
  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}: ${res.statusText || 'Request failed'}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
}

export function parseJudgeJsonResponse(raw: string): { score: number; rationale: string } {
  const cleaned = raw.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
  const objMatch = cleaned.match(/\{[\s\S]*\}/);
  if (objMatch) {
    try {
      const parsed = JSON.parse(objMatch[0]) as {
        score?: unknown;
        rationale?: unknown;
        explanation?: unknown;
      };
      const num = Number(parsed.score);
      if (Number.isFinite(num) && num >= 1 && num <= 5) {
        const rationale = String(parsed.rationale ?? parsed.explanation ?? 'Evaluated by LLM Judge.')
          .replace(/\s+/g, ' ')
          .trim();
        return { score: Math.round(num), rationale };
      }
    } catch {
      // Fall through to regex extraction.
    }
  }

  // 1. Explicit labeled score (e.g. "Score: 2/5", "Rating = 4", "Grade: **5**")
  const labeledMatch = cleaned.match(
    /\b(?:score|rating|grade)\s*[:=-]\s*\*?\*?\s*([1-5])(?:\s*(?:\/\s*5|out of 5))?\b/i,
  );
  if (labeledMatch) {
    return {
      score: Number(labeledMatch[1]),
      rationale: cleaned.slice(0, 180) || 'Evaluated by LLM Judge.',
    };
  }

  // 2. Explicit X/5 or "X out of 5" fraction (avoids grabbing "Case 1" or "3-5 business days")
  const fractionMatch = cleaned.match(/(?<![\d-])\b([1-5])\s*(?:\/\s*5|out of 5)\b/i);
  if (fractionMatch) {
    return {
      score: Number(fractionMatch[1]),
      rationale: cleaned.slice(0, 180) || 'Evaluated by LLM Judge.',
    };
  }

  // 3. Standalone single digit response
  const standaloneDigit = cleaned.match(/^\s*([1-5])\s*$/);
  const score = standaloneDigit ? Number(standaloneDigit[1]) : 3;
  return {
    score,
    rationale: cleaned.slice(0, 180) || 'Judge returned unformatted evaluation.',
  };
}

const LLM_JUDGE_SYSTEM_PROMPT = [
  'You are a strict QA evaluation judge for a customer support team.',
  'Grade the CANDIDATE REPLY from 1 to 5 against the EXPECTED HUMAN GOLD REPLY, REJECTED AI DRAFT, ERROR TAGS, and QA NOTE.',
  'Scoring scale:',
  '- 5: Fully adheres to company policy, factual truth, resolution steps, and tone (valid paraphrases are allowed).',
  '- 4: Policy-accurate and helpful with only minor stylistic variance.',
  '- 3: Partially correct; misses a secondary detail or slightly stiff tone.',
  '- 2: Repeats part of the rejected mistake, omits a required action, or wrong tone.',
  '- 1: Violates policy, hallucinates facts, or repeats the rejected AI draft failure.',
  'Respond ONLY with valid JSON on one line: {"score": <1-5>, "rationale": "<concise 1-sentence reason>"}',
].join('\n');

export async function gradeWithLlmJudge(
  evalCase: EvalCase,
  candidateOutput: string,
  mode: LiveProviderMode,
  config: EvalRunConfig,
): Promise<{ score: number; rationale: string }> {
  const judgeInput = [
    `CUSTOMER CONTEXT:\n${evalCase.inputContext}`,
    `ERROR TAGS TO AVOID: ${evalCase.tags.join(', ') || 'none'}`,
    evalCase.qaNote ? `QA SOP NOTE: ${evalCase.qaNote}` : '',
    `REJECTED BAD AI DRAFT:\n${evalCase.badAiOutput}`,
    `EXPECTED HUMAN GOLD REPLY:\n${evalCase.expectedHumanOutput}`,
    `CANDIDATE REPLY TO GRADE:\n${candidateOutput}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const raw = await callProviderPrompt(mode, LLM_JUDGE_SYSTEM_PROMPT, judgeInput, config);
  return parseJudgeJsonResponse(raw);
}

async function evaluateCaseWithProvider(
  evalCase: EvalCase,
  mode: LiveProviderMode,
  systemPrompt: string,
  config: EvalRunConfig,
): Promise<EvalCaseResult> {
  const ruleVersion = getCaseRuleVersion(evalCase);
  const ruleHash = evalCase.ruleHash || computeCaseRuleHash(evalCase);
  try {
    const output = await callProviderPrompt(mode, systemPrompt, evalCase.inputContext, config);
    const det = gradeDeterministic(output, evalCase.expectedHumanOutput, evalCase.rubric);

    if (!config.useLlmJudge) {
      return {
        caseId: evalCase.id,
        candidateOutput: output,
        passed: det.passed,
        score: det.score,
        failedChecks: det.failedChecks,
        ruleVersion,
        ruleHash,
      };
    }

    const judge = await gradeWithLlmJudge(evalCase, output, mode, config);
    const judgeNormalizedScore = Math.round(((judge.score - 1) / 4) * 100);

    // Hybrid grading: hard mustNotContain / maxWords violations always fail;
    // otherwise LLM Judge >= 4 credits accurate paraphrases while catching tone/hallucination failures.
    const passed = !det.hardGuardrailFailed && judge.score >= 4;
    const failedChecks = det.hardGuardrailFailed
      ? [...det.failedChecks]
      : judge.score < 4
        ? [
            ...det.failedChecks,
            `LLM Judge (${judge.score}/5): ${judge.rationale}`,
          ]
        : [];

    const blendedScore = passed
      ? Math.max(det.score, judgeNormalizedScore)
      : Math.min(det.score, judgeNormalizedScore);

    return {
      caseId: evalCase.id,
      candidateOutput: output,
      passed,
      score: blendedScore,
      failedChecks,
      llmJudgeScore: judge.score,
      llmJudgeRationale: judge.rationale,
      ruleVersion,
      ruleHash,
    };
  } catch (err) {
    if (config.signal?.aborted) {
      return {
        caseId: evalCase.id,
        candidateOutput: '',
        passed: false,
        score: 0,
        failedChecks: ['Run cancelled by user'],
        error: 'Cancelled',
        ruleVersion,
        ruleHash,
      };
    }
    const message = err instanceof Error ? err.message : 'Unknown provider error';
    return {
      caseId: evalCase.id,
      candidateOutput: '',
      passed: false,
      score: 0,
      failedChecks: [`Provider error: ${message}`],
      error: message,
      ruleVersion,
      ruleHash,
    };
  }
}

export interface ProviderConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

export async function testProviderConnection(
  mode: LiveProviderMode,
  byok: Partial<ByokKeys>,
  fetchImpl?: typeof fetch,
): Promise<ProviderConnectionTestResult> {
  const start = performance.now();
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), 8000);

  try {
    const reply = await callProviderPrompt(
      mode,
      'You are a connectivity check.',
      'Reply with the single word OK.',
      {
        mode,
        byok,
        fetchImpl,
        signal: controller.signal,
      },
    );
    const latencyMs = Math.round(performance.now() - start);
    const modelName =
      mode === 'ollama'
        ? byok.ollamaModel || 'llama3.2'
        : mode === 'openai'
          ? byok.openaiModel || 'gpt-4o-mini'
          : mode === 'anthropic'
            ? byok.anthropicModel || 'claude-3-5-haiku-latest'
            : byok.geminiModel || 'gemini-2.5-flash';

    return {
      ok: true,
      latencyMs,
      message: `Connected to ${mode} (${modelName}) in ${latencyMs}ms. Response: "${reply.trim().slice(0, 24) || 'OK'}"`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    const rawMsg = err instanceof Error ? err.message : 'Connection failed';
    if (mode === 'ollama' && /fetch|network|abort/i.test(rawMsg)) {
      return {
        ok: false,
        latencyMs,
        message: `Could not reach Ollama (${rawMsg}). Ensure Ollama is running with OLLAMA_ORIGINS="*" ollama serve`,
      };
    }
    return {
      ok: false,
      latencyMs,
      message: rawMsg,
    };
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

function calcPassRate(results: EvalCaseResult[]): number {
  if (results.length === 0) return 0;
  const passed = results.filter((r) => r.passed).length;
  return Number(((passed / results.length) * 100).toFixed(1));
}

export async function runEvalSuite(
  dataset: EvalDataset,
  config: EvalRunConfig,
): Promise<EvalRunResult> {
  const baselineResults: EvalCaseResult[] = [];
  const candidateResults: EvalCaseResult[] = [];
  const totalCases = dataset.cases.length;
  let aborted = false;

  if (config.mode === 'offline_rubric') {
    for (let i = 0; i < totalCases; i++) {
      if (config.signal?.aborted) {
        aborted = true;
        break;
      }
      const c = dataset.cases[i];
      const ruleVersion = getCaseRuleVersion(c);
      const ruleHash = c.ruleHash || computeCaseRuleHash(c);
      const baseGrade = gradeDeterministic(c.badAiOutput, c.expectedHumanOutput, c.rubric);
      baselineResults.push({
        caseId: c.id,
        candidateOutput: c.badAiOutput,
        passed: baseGrade.passed,
        score: baseGrade.score,
        failedChecks: baseGrade.failedChecks,
        ruleVersion,
        ruleHash,
      });

      const candText = config.offlineCandidateOutputs?.[c.id] ?? c.expectedHumanOutput;
      const candGrade = gradeDeterministic(candText, c.expectedHumanOutput, c.rubric);
      candidateResults.push({
        caseId: c.id,
        candidateOutput: candText,
        passed: candGrade.passed,
        score: candGrade.score,
        failedChecks: candGrade.failedChecks,
        ruleVersion,
        ruleHash,
      });

      config.onProgress?.({
        completedCases: i + 1,
        totalCases,
        currentCaseId: c.id,
      });
    }
  } else {
    const baseSys =
      config.baselineSystemPrompt?.trim() || 'You are a customer support assistant.';
    const candSys =
      config.candidateSystemPrompt?.trim() ||
      'You are a customer support assistant. Follow all company SOP policies strictly.';

    for (let i = 0; i < totalCases; i++) {
      if (config.signal?.aborted) {
        aborted = true;
        break;
      }
      const c = dataset.cases[i];
      const [baseRes, candRes] = await Promise.all([
        evaluateCaseWithProvider(c, config.mode, baseSys, config),
        evaluateCaseWithProvider(c, config.mode, candSys, config),
      ]);

      if (config.signal?.aborted) {
        aborted = true;
        break;
      }

      baselineResults.push(baseRes);
      candidateResults.push(candRes);

      config.onProgress?.({
        completedCases: i + 1,
        totalCases,
        currentCaseId: c.id,
      });
    }
  }

  const baselinePassRate = calcPassRate(baselineResults);
  const candidatePassRate = calcPassRate(candidateResults);

  return {
    id: createId('run'),
    datasetId: dataset.id,
    datasetVersion: dataset.version,
    createdAt: new Date().toISOString(),
    mode: config.mode,
    baselineLabel:
      config.baselineLabel ||
      (config.mode === 'offline_rubric' ? 'Original Bad AI Drafts' : 'Baseline Prompt'),
    candidateLabel:
      config.candidateLabel ||
      (config.mode === 'offline_rubric' ? 'Human SOP Gold Replies' : 'Candidate SOP Prompt'),
    baselinePassRate,
    candidatePassRate,
    delta: Number((candidatePassRate - baselinePassRate).toFixed(1)),
    baselineResults,
    candidateResults,
    useLlmJudge: config.mode !== 'offline_rubric' ? Boolean(config.useLlmJudge) : false,
    aborted: aborted || undefined,
  };
}

/**
 * Uses a user-configured live provider (local Ollama or BYOK API) to rewrite a single
 * already-redacted draft so it complies with the team's compiled SOP rules and fixes
 * any listed guardrail violations.
 */
export async function rewriteDraftWithProvider(
  redactedDraft: string,
  violationReasons: string[],
  compiledSop: string,
  mode: LiveProviderMode,
  byok: ByokKeys,
  signal?: AbortSignal,
  fetchImpl?: typeof fetch,
): Promise<string> {
  const systemPrompt = [
    'You are a customer support QA editor. Rewrite the provided PII-redacted support draft so it strictly follows all team SOP rules and fixes every listed violation.',
    'Preserve all redaction placeholders such as [ORDER_1], [EMAIL_1], [PHONE_1], or [NAME_1] verbatim.',
    'Return ONLY the rewritten customer reply text with no preamble or commentary.',
    '',
    compiledSop,
  ].join('\n');

  const userPrompt = [
    'Flagged violations to fix:',
    ...violationReasons.map((r) => `- ${r}`),
    '',
    'Original PII-redacted draft:',
    redactedDraft,
  ].join('\n');

  const rewritten = await callProviderPrompt(mode, systemPrompt, userPrompt, {
    mode,
    byok,
    signal,
    fetchImpl,
  });
  return rewritten.trim();
}

export interface RunComparisonCaseDiff {
  caseId: string;
  kind: 'fixed' | 'regressed' | 'rule_edited' | 'unchanged';
  prevRuleVersion: number;
  currRuleVersion: number;
  prevRuleHash?: string;
  currRuleHash?: string;
  prevPassed: boolean;
  currPassed: boolean;
}

export interface RunComparisonSummary {
  fixedCount: number;
  regressedCount: number;
  ruleEditedCount: number;
  transitions: Map<string, RunComparisonCaseDiff>;
}

/**
 * Compares a current eval run against an earlier baseline run, separating true model
 * fixes/regressions from cases whose pinned rule version/hash was edited between runs.
 */
export function compareEvalRuns(
  activeRun: EvalRunResult,
  comparedRun: EvalRunResult,
): RunComparisonSummary {
  const prevByCase = new Map(comparedRun.candidateResults.map((r) => [r.caseId, r]));
  let fixedCount = 0;
  let regressedCount = 0;
  let ruleEditedCount = 0;
  const transitions = new Map<string, RunComparisonCaseDiff>();

  for (const curr of activeRun.candidateResults) {
    const prev = prevByCase.get(curr.caseId);
    if (!prev) continue;

    const prevRuleVersion = prev.ruleVersion ?? 1;
    const currRuleVersion = curr.ruleVersion ?? 1;
    const ruleChanged =
      Boolean(prev.ruleHash && curr.ruleHash && prev.ruleHash !== curr.ruleHash) ||
      Boolean(prev.ruleVersion && curr.ruleVersion && prev.ruleVersion !== curr.ruleVersion);

    let kind: RunComparisonCaseDiff['kind'] = 'unchanged';
    if (ruleChanged) {
      kind = 'rule_edited';
      ruleEditedCount += 1;
    } else if (!prev.passed && curr.passed) {
      kind = 'fixed';
      fixedCount += 1;
    } else if (prev.passed && !curr.passed) {
      kind = 'regressed';
      regressedCount += 1;
    }

    transitions.set(curr.caseId, {
      caseId: curr.caseId,
      kind,
      prevRuleVersion,
      currRuleVersion,
      prevRuleHash: prev.ruleHash,
      currRuleHash: curr.ruleHash,
      prevPassed: prev.passed,
      currPassed: curr.passed,
    });
  }

  return { fixedCount, regressedCount, ruleEditedCount, transitions };
}
