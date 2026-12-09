import { describe, expect, it, vi } from 'vitest';
import { gradeDeterministic, runEvalSuite } from '../src/core/evalRunner';
import type { EvalDataset } from '../src/core/types';

describe('evalRunner', () => {
  const dataset: EvalDataset = {
    id: 'ds_eval',
    name: 'Refund Suite',
    version: 'v1.0',
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T10:00:00.000Z',
    cases: [
      {
        id: 'case_1',
        sourceCaptureId: 'cap_1',
        inputContext: 'Customer asks for refund 22 days after delivery for [ORDER_1].',
        badAiOutput: 'Sorry, all sales are final after 14 days.',
        expectedHumanOutput:
          'Per our 30-day return policy, I have initiated a full refund for [ORDER_1] (3-5 business days).',
        tags: ['wrong_policy'],
        rubric: {
          mustContain: ['30-day', 'full refund'],
          mustNotContain: ['14 days', 'final'],
          regexMustMatch: '3-5 business days',
          maxWords: 40,
          minNgramSimilarity: 0.25,
        },
      },
      {
        id: 'case_2',
        sourceCaptureId: 'cap_2',
        inputContext: 'Duplicate charge on [CARD_1] for [ORDER_2].',
        badAiOutput: 'Please contact your bank directly; we cannot help.',
        expectedHumanOutput:
          'I sincerely apologize for the duplicate charge on [ORDER_2]. I have issued an immediate reversal.',
        tags: ['missing_step'],
        rubric: {
          mustContain: ['apologize', 'reversal'],
          mustNotContain: ['cannot help'],
          maxWords: 40,
        },
      },
    ],
  };

  it('grades deterministic rubrics accurately across all check types', () => {
    const passGrade = gradeDeterministic(
      dataset.cases[0].expectedHumanOutput,
      dataset.cases[0].expectedHumanOutput,
      dataset.cases[0].rubric,
    );
    expect(passGrade.passed).toBe(true);
    expect(passGrade.score).toBe(100);
    expect(passGrade.failedChecks).toEqual([]);

    const failGrade = gradeDeterministic(
      dataset.cases[0].badAiOutput,
      dataset.cases[0].expectedHumanOutput,
      dataset.cases[0].rubric,
    );
    expect(failGrade.passed).toBe(false);
    expect(failGrade.score).toBeLessThan(50);
    expect(failGrade.failedChecks.length).toBeGreaterThanOrEqual(4);
  });

  it('runs offline_rubric suite comparing bad AI drafts vs expected human outputs', async () => {
    const result = await runEvalSuite(dataset, { mode: 'offline_rubric' });
    expect(result.baselinePassRate).toBe(0);
    expect(result.candidatePassRate).toBe(100);
    expect(result.delta).toBe(100);
    expect(result.baselineResults).toHaveLength(2);
    expect(result.candidateResults).toHaveLength(2);
  });

  it('handles mocked BYOK HTTP 401, 429, and offline network errors gracefully per-case', async () => {
    let callCount = 0;
    const mockFetch = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' });
      }
      if (callCount === 2) {
        return new Response('Rate limited', { status: 429, statusText: 'Too Many Requests' });
      }
      if (callCount === 3) {
        throw new TypeError('Failed to fetch (offline)');
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  'I sincerely apologize for the duplicate charge on [ORDER_2]. I have issued an immediate reversal.',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const result = await runEvalSuite(dataset, {
      mode: 'openai',
      byok: { openaiApiKey: 'sk-test-local', openaiModel: 'gpt-4o-mini' },
      fetchImpl: mockFetch,
    });

    expect(result.baselineResults[0].passed).toBe(false);
    expect(result.baselineResults[0].error).toContain('401');
    expect(result.candidateResults[0].passed).toBe(false);
    expect(result.candidateResults[0].error).toContain('429');
    expect(result.baselineResults[1].passed).toBe(false);
    expect(result.baselineResults[1].error).toContain('offline');
    expect(result.candidateResults[1].passed).toBe(true);
    expect(result.candidateResults[1].score).toBe(100);
    expect(result.delta).toBe(50);
  });
});
