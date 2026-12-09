import { createId } from './storage';
import type {
  DeterministicRubric,
  EvalCase,
  EvalCaseResult,
  EvalDataset,
  EvalRunConfig,
  EvalRunResult,
} from './types';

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

export function gradeDeterministic(
  output: string,
  expected: string,
  rubric: DeterministicRubric,
): { passed: boolean; score: number; failedChecks: string[] } {
  const failedChecks: string[] = [];
  let totalChecks = 0;
  let passedChecks = 0;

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
    }
  }

  if (rubric.regexMustMatch && rubric.regexMustMatch.trim().length > 0) {
    totalChecks += 1;
    try {
      const re = new RegExp(rubric.regexMustMatch, 'i');
      if (re.test(output)) {
        passedChecks += 1;
      } else {
        failedChecks.push(`Failed regex match: /${rubric.regexMustMatch}/i`);
      }
    } catch {
      failedChecks.push(`Invalid regex in rubric: "${rubric.regexMustMatch}"`);
    }
  }

  if (typeof rubric.maxWords === 'number' && rubric.maxWords > 0) {
    totalChecks += 1;
    const words = countWords(output);
    if (words <= rubric.maxWords) {
      passedChecks += 1;
    } else {
      failedChecks.push(`Exceeded maxWords (${words} > ${rubric.maxWords})`);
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
    };
  }

  const score = Math.round((passedChecks / totalChecks) * 100);
  return {
    passed: failedChecks.length === 0,
    score,
    failedChecks,
  };
}

async function callProviderPrompt(
  mode: Exclude<EvalRunResult['mode'], 'offline_rubric'>,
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

  // Gemini
  const apiKey = byok.geminiApiKey?.trim();
  if (!apiKey) throw new Error('Missing Gemini API key in local Settings.');
  const model = byok.geminiModel || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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

async function evaluateCaseWithProvider(
  evalCase: EvalCase,
  mode: Exclude<EvalRunResult['mode'], 'offline_rubric'>,
  systemPrompt: string,
  config: EvalRunConfig,
): Promise<EvalCaseResult> {
  try {
    const output = await callProviderPrompt(mode, systemPrompt, evalCase.inputContext, config);
    const graded = gradeDeterministic(output, evalCase.expectedHumanOutput, evalCase.rubric);
    return {
      caseId: evalCase.id,
      candidateOutput: output,
      passed: graded.passed,
      score: graded.score,
      failedChecks: graded.failedChecks,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown provider error';
    return {
      caseId: evalCase.id,
      candidateOutput: '',
      passed: false,
      score: 0,
      failedChecks: [`Provider error: ${message}`],
      error: message,
    };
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

  if (config.mode === 'offline_rubric') {
    for (const c of dataset.cases) {
      const baseGrade = gradeDeterministic(c.badAiOutput, c.expectedHumanOutput, c.rubric);
      baselineResults.push({
        caseId: c.id,
        candidateOutput: c.badAiOutput,
        passed: baseGrade.passed,
        score: baseGrade.score,
        failedChecks: baseGrade.failedChecks,
      });

      const candText = config.offlineCandidateOutputs?.[c.id] ?? c.expectedHumanOutput;
      const candGrade = gradeDeterministic(candText, c.expectedHumanOutput, c.rubric);
      candidateResults.push({
        caseId: c.id,
        candidateOutput: candText,
        passed: candGrade.passed,
        score: candGrade.score,
        failedChecks: candGrade.failedChecks,
      });
    }
  } else {
    const baseSys =
      config.baselineSystemPrompt?.trim() || 'You are a customer support assistant.';
    const candSys =
      config.candidateSystemPrompt?.trim() ||
      'You are a customer support assistant. Follow all company SOP policies strictly.';

    for (const c of dataset.cases) {
      const [baseRes, candRes] = await Promise.all([
        evaluateCaseWithProvider(c, config.mode, baseSys, config),
        evaluateCaseWithProvider(c, config.mode, candSys, config),
      ]);
      baselineResults.push(baseRes);
      candidateResults.push(candRes);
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
  };
}
