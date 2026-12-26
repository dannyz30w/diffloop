import { describe, expect, it } from 'vitest';
import {
  escapeCsvCell,
  exportCSV,
  exportDpoJSONL,
  exportJSONL,
  exportPromptfooYAML,
  exportSopRulesMarkdown,
} from '../src/core/exporters';
import type { CapturedDiff, EvalDataset } from '../src/core/types';

describe('exporters', () => {
  const sampleDataset: EvalDataset = {
    id: 'ds_1',
    name: 'support-refunds',
    version: 'v1.0',
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T10:00:00.000Z',
    cases: [
      {
        id: 'case_1',
        sourceCaptureId: 'cap_1',
        inputContext: 'Customer asked for a refund on order [ORDER_1] delivered 22 days ago.',
        badAiOutput: 'Sorry, all sales are final after 14 days.',
        expectedHumanOutput:
          'Per our 30-day return policy, I have initiated a full refund for [ORDER_1].',
        tags: ['wrong_policy'],
        qaNote: 'Policy was updated to 30 days.',
        rubric: {
          mustContain: ['30-day', 'full refund'],
          mustNotContain: ['14 days', 'final'],
        },
      },
      {
        id: 'case_2',
        sourceCaptureId: 'cap_2',
        inputContext: 'Line 1 with "quotes"\nand Line 2\n=SUM(A1:A2)',
        badAiOutput: '+cmd|calc',
        expectedHumanOutput: '@admin please check -100 credit',
        tags: ['formatting', 'wrong_tone'],
        rubric: {
          mustContain: ['check'],
          mustNotContain: [],
        },
      },
    ],
  };

  it('exports valid line-by-line JSONL even with tricky quotes and newlines', () => {
    const jsonl = exportJSONL(sampleDataset);
    const lines = jsonl.split('\n');
    expect(lines).toHaveLength(2);

    const parsed0 = JSON.parse(lines[0]);
    expect(parsed0).toEqual({
      messages: [
        {
          role: 'user',
          content: 'Customer asked for a refund on order [ORDER_1] delivered 22 days ago.',
        },
        {
          role: 'assistant',
          content: 'Per our 30-day return policy, I have initiated a full refund for [ORDER_1].',
        },
      ],
      metadata: {
        dataset: 'support-refunds',
        version: 'v1.0',
        tags: ['wrong_policy'],
        rejected_ai_draft: 'Sorry, all sales are final after 14 days.',
        qa_note: 'Policy was updated to 30 days.',
      },
    });

    const parsed1 = JSON.parse(lines[1]);
    expect(parsed1.messages[0].content).toContain('"quotes"\nand Line 2');
  });

  it('neutralizes CSV formula injection prefixes (=, +, -, @) and escapes RFC-4180 quotes', () => {
    expect(escapeCsvCell('=1+1')).toBe('"\'=1+1"');
    expect(escapeCsvCell('+cmd')).toBe('"\'+cmd"');
    expect(escapeCsvCell('-100')).toBe('"\'-100"');
    expect(escapeCsvCell('@SUM')).toBe('"\'@SUM"');
    expect(escapeCsvCell('\t=cmd|calc')).toBe('"\'\t=cmd|calc"');
    expect(escapeCsvCell(' =HYPERLINK("x")')).toBe('"\' =HYPERLINK(""x"")"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');

    const csv = exportCSV(sampleDataset);
    expect(csv).toContain('"\'+cmd|calc"');
    expect(csv).toContain('"\'@admin please check -100 credit"');
    expect(csv).toContain('Line 1 with ""quotes""');
  });

  it('groups approved captures by ErrorTag ranked by frequency in SOP Markdown', () => {
    const makeCapture = (id: string, status: CapturedDiff['status'], tags: CapturedDiff['tags']): CapturedDiff => ({
      id,
      createdAt: '2026-12-09T10:00:00.000Z',
      sourceDomain: 'demo.local',
      sourceUrlRedacted: 'http://localhost/demo.html',
      customerContext: 'Ctx',
      aiDraft: 'Bad AI draft',
      humanFinal: 'Good Human reply',
      diffHunks: [],
      changeRatio: 0.5,
      redactionReport: {
        totalRedacted: 0,
        counts: { email: 0, phone: 0, ssn: 0, creditCard: 0, orderId: 0, customTerm: 0 },
      },
      status,
      tags,
      qaNote: `Note for ${id}`,
    });

    const captures = [
      makeCapture('c1', 'approved', ['wrong_policy']),
      makeCapture('c2', 'approved', ['wrong_policy']),
      makeCapture('c3', 'approved', ['wrong_tone']),
      makeCapture('c4', 'pending', ['hallucinated_fact']), // should be excluded
      makeCapture('c5', 'one_off', ['formatting']), // one-off negative controls must stay excluded
    ];

    const md = exportSopRulesMarkdown(captures);
    const policyIdx = md.indexOf('`wrong_policy`: 2 corrections');
    const toneIdx = md.indexOf('`wrong_tone`: 1 correction');

    expect(md).toContain('## Precedence Order (Highest Wins)');
    expect(md).toContain('[P1: Facts & Policy]');
    expect(md).toContain('[P2: Voice & Tone]');
    expect(policyIdx).toBeGreaterThan(-1);
    expect(toneIdx).toBeGreaterThan(policyIdx);
    expect(md).not.toContain('hallucinated_fact');
    expect(md).not.toContain('formatting');
    expect(md).toContain('**Avoid:** "Bad AI draft"');
    expect(md).toContain('**Prefer:** "Good Human reply"');

    // Dataset-scoped SOP compilation includes ONLY cases in the passed dataset
    const scopedMd = exportSopRulesMarkdown(captures, {
      dataset: {
        ...sampleDataset,
        cases: [sampleDataset.cases[0]],
      },
    });
    expect(scopedMd).toContain('dataset **support-refunds (v1.0)**');
    expect(scopedMd).toContain('`wrong_policy`: 1 correction');
    expect(scopedMd).not.toContain('`wrong_tone`');
  });

  it('exports valid DPO preference pairs JSONL and Promptfoo YAML configs', () => {
    const dpo = exportDpoJSONL(sampleDataset);
    const dpoLines = dpo.split('\n').map((l) => JSON.parse(l));
    expect(dpoLines).toHaveLength(2);
    expect(dpoLines[0]).toMatchObject({
      prompt: 'Customer asked for a refund on order [ORDER_1] delivered 22 days ago.',
      chosen: 'Per our 30-day return policy, I have initiated a full refund for [ORDER_1].',
      rejected: 'Sorry, all sales are final after 14 days.',
    });

    const yaml = exportPromptfooYAML(sampleDataset);
    expect(yaml).toContain('description: "support-refunds (v1.0) - DiffLoop Regression Suite"');
    expect(yaml).toContain('DiffLoop SOP Rules & System Prompt Guardrails');
    expect(yaml).toContain('type: icontains');
    expect(yaml).toContain('value: "30-day"');
    expect(yaml).toContain('type: not-icontains');
    expect(yaml).toContain('value: "14 days"');
    expect(yaml).toContain('type: llm-rubric');
    expect(yaml).toContain('value: "Policy was updated to 30 days."');
  });
});
