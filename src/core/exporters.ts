import { formatRuleScopeLabel } from './ruleHealth';
import type { CapturedDiff, ErrorTag, EvalDataset, RuleScope } from './types';

export function exportJSONL(dataset: EvalDataset): string {
  const lines = dataset.cases.map((evalCase) => {
    const record = {
      messages: [
        { role: 'user', content: evalCase.inputContext },
        { role: 'assistant', content: evalCase.expectedHumanOutput },
      ],
      metadata: {
        dataset: dataset.name,
        version: dataset.version,
        tags: evalCase.tags,
        rejected_ai_draft: evalCase.badAiOutput,
        ...(evalCase.qaNote ? { qa_note: evalCase.qaNote } : {}),
      },
    };
    return JSON.stringify(record);
  });
  return lines.join('\n');
}

export function exportDpoJSONL(dataset: EvalDataset): string {
  const lines = dataset.cases.map((evalCase) =>
    JSON.stringify({
      prompt: evalCase.inputContext,
      chosen: evalCase.expectedHumanOutput,
      rejected: evalCase.badAiOutput,
      metadata: {
        dataset: dataset.name,
        version: dataset.version,
        case_id: evalCase.id,
        tags: evalCase.tags,
        ...(evalCase.qaNote ? { qa_note: evalCase.qaNote } : {}),
      },
    }),
  );
  return lines.join('\n');
}

export function exportPromptfooYAML(dataset: EvalDataset): string {
  const q = (val: string): string => JSON.stringify(val);
  const compiledSop = exportSopRulesMarkdown([], { dataset });
  const fullPrompt = [
    'You are a customer support specialist. Follow the compiled team SOP guardrails below strictly:',
    '',
    compiledSop,
    '',
    'Customer message:',
    '{{customer_context}}',
  ].join('\n');

  const lines: string[] = [
    '# Generated locally by DiffLoop. Run with: npx promptfoo@latest eval -c promptfooconfig.yaml',
    `description: ${q(`${dataset.name} (${dataset.version}) - DiffLoop Regression Suite`)}`,
    'prompts:',
    `  - ${q(fullPrompt)}`,
    'providers:',
    `  - ${q('ollama:chat:llama3.2')}`,
    'tests:',
  ];

  dataset.cases.forEach((evalCase, idx) => {
    const tagSummary = evalCase.tags.join(', ') || 'general';
    lines.push(`  - description: ${q(`Case #${idx + 1} (${tagSummary})`)}`);
    lines.push('    vars:');
    lines.push(`      customer_context: ${q(evalCase.inputContext)}`);
    lines.push(`      expected_human_output: ${q(evalCase.expectedHumanOutput)}`);

    const assertions: Array<{ type: string; value: string }> = [];
    for (const term of evalCase.rubric.mustContain) {
      if (term.trim()) assertions.push({ type: 'icontains', value: term.trim() });
    }
    for (const banned of evalCase.rubric.mustNotContain) {
      if (banned.trim()) assertions.push({ type: 'not-icontains', value: banned.trim() });
    }
    if (evalCase.rubric.regexMustMatch?.trim()) {
      assertions.push({ type: 'regex', value: evalCase.rubric.regexMustMatch.trim() });
    }
    if (typeof evalCase.rubric.maxWords === 'number' && evalCase.rubric.maxWords > 0) {
      assertions.push({
        type: 'javascript',
        value: `output.trim().split(/\\s+/).length <= ${evalCase.rubric.maxWords}`,
      });
    }
    if (evalCase.qaNote?.trim()) {
      assertions.push({
        type: 'llm-rubric',
        value: evalCase.qaNote.trim(),
      });
    }

    if (assertions.length > 0) {
      lines.push('    assert:');
      for (const a of assertions) {
        lines.push(`      - type: ${a.type}`);
        lines.push(`        value: ${q(a.value)}`);
      }
    }
  });

  return lines.join('\n');
}

const FORMULA_PREFIX_RE = /^[\t\r\n ]*[=+\-@]|^[\t\r]/;

export function escapeCsvCell(value: string): string {
  const neutralized = FORMULA_PREFIX_RE.test(value) ? `'${value}` : value;
  const escapedQuotes = neutralized.replace(/"/g, '""');
  return `"${escapedQuotes}"`;
}

export function exportCSV(dataset: EvalDataset): string {
  const headers = [
    'case_id',
    'dataset',
    'version',
    'tags',
    'input_context',
    'rejected_ai_draft',
    'expected_human_output',
    'qa_note',
    'must_contain',
    'must_not_contain',
  ];

  const rows: string[] = [headers.map(escapeCsvCell).join(',')];

  for (const c of dataset.cases) {
    const cells = [
      c.id,
      dataset.name,
      dataset.version,
      c.tags.join('; '),
      c.inputContext,
      c.badAiOutput,
      c.expectedHumanOutput,
      c.qaNote ?? '',
      c.rubric.mustContain.join(' | '),
      c.rubric.mustNotContain.join(' | '),
    ];
    rows.push(cells.map(escapeCsvCell).join(','));
  }

  return rows.join('\r\n');
}

const TAG_TITLES: Record<ErrorTag, string> = {
  wrong_policy: 'Policy & Eligibility Accuracy',
  hallucinated_fact: 'Grounding & Fact Verification',
  wrong_tone: 'Brand Voice & Empathy Tone',
  missing_step: 'Complete Resolution & Next Steps',
  formatting: 'Structure & Formatting Standards',
  custom: 'Team-Specific SOP Rules',
};

function compactSnippet(text: string, maxLen = 240): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 3)}...`;
}

interface SopRuleItem {
  tags: ErrorTag[];
  qaNote?: string;
  scope?: RuleScope;
  sourceLabel: string;
  avoidText: string;
  preferText: string;
}

export interface ExportSopOptions {
  /** When provided, scopes compiled SOP rules strictly to this dataset's cases. */
  dataset?: EvalDataset | null;
}

export function exportSopRulesMarkdown(
  captures: CapturedDiff[],
  options?: ExportSopOptions,
): string {
  const scopedDataset = options?.dataset ?? null;

  const items: SopRuleItem[] = scopedDataset
    ? scopedDataset.cases.map((c) => ({
        tags: c.tags,
        qaNote: c.qaNote,
        scope: c.scope,
        sourceLabel: `${scopedDataset.name} ${scopedDataset.version}`,
        avoidText: c.badAiOutput,
        preferText: c.expectedHumanOutput,
      }))
    : captures
        .filter((c) => c.status === 'approved')
        .map((c) => ({
          tags: c.tags,
          qaNote: c.qaNote || c.customTag,
          scope: c.scope,
          sourceLabel: c.sourceDomain,
          avoidText: c.aiDraft,
          preferText: c.humanFinal,
        }));

  if (items.length === 0) {
    return [
      '# DiffLoop SOP Rules & Prompt Guardrails',
      '',
      scopedDataset
        ? `_Dataset **${scopedDataset.name} (${scopedDataset.version})** has no cases yet. Approve diffs in the Review Queue to compile dataset SOP rules._`
        : '_No approved human corrections yet. Approve diffs in the Review Queue to compile your team SOP rules._',
    ].join('\n');
  }

  const buckets = new Map<ErrorTag, SopRuleItem[]>();
  for (const item of items) {
    const tags: ErrorTag[] = item.tags.length > 0 ? item.tags : ['custom'];
    for (const tag of tags) {
      const list = buckets.get(tag) ?? [];
      list.push(item);
      buckets.set(tag, list);
    }
  }

  const sortedClusters = Array.from(buckets.entries()).sort((a, b) => b[1].length - a[1].length);

  const scopeHeader = scopedDataset
    ? `Compiled locally from **${items.length}** case(s) in dataset **${scopedDataset.name} (${scopedDataset.version})**. Paste directly into your LLM system prompt:`
    : `Compiled locally from **${items.length}** approved frontline correction(s). Paste directly into your LLM system prompt:`;

  const lines: string[] = [
    '# DiffLoop SOP Rules & System Prompt Guardrails',
    '',
    scopeHeader,
    '',
  ];

  sortedClusters.forEach(([tag, clusterItems], idx) => {
    const title = TAG_TITLES[tag] ?? tag;
    lines.push(
      `## ${idx + 1}. ${title} (\`${tag}\`: ${clusterItems.length} correction${
        clusterItems.length === 1 ? '' : 's'
      })`,
    );
    lines.push('');

    const notes = Array.from(
      new Set(
        clusterItems
          .map((item) => (item.qaNote || '').trim())
          .filter((n) => n.length > 0),
      ),
    );
    if (notes.length > 0) {
      lines.push('**Key Guardrails:**');
      for (const note of notes) {
        lines.push(`- ${note}`);
      }
      lines.push('');
    }

    const examples = clusterItems.slice(0, 3);
    examples.forEach((ex, exIdx) => {
      const scopeTag =
        ex.scope && ex.scope !== 'customer_replies'
          ? ` [${formatRuleScopeLabel(ex.scope)}]`
          : '';
      lines.push(`- **Example ${exIdx + 1}** (${ex.sourceLabel}${scopeTag})`);
      lines.push(`  - **Avoid:** "${compactSnippet(ex.avoidText)}"`);
      lines.push(`  - **Prefer:** "${compactSnippet(ex.preferText)}"`);
    });
    lines.push('');
  });

  return lines.join('\n').trimEnd();
}
