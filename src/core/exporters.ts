import type { CapturedDiff, ErrorTag, EvalDataset } from './types';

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

const FORMULA_PREFIX_RE = /^[=+\-@]/;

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

export function exportSopRulesMarkdown(captures: CapturedDiff[]): string {
  const approved = captures.filter((c) => c.status === 'approved');
  if (approved.length === 0) {
    return [
      '# DiffLoop SOP Rules & Prompt Guardrails',
      '',
      '_No approved human corrections yet. Approve diffs in the Review Queue to compile your team SOP rules._',
    ].join('\n');
  }

  const buckets = new Map<ErrorTag, CapturedDiff[]>();
  for (const cap of approved) {
    const tags: ErrorTag[] = cap.tags.length > 0 ? cap.tags : ['custom'];
    for (const tag of tags) {
      const list = buckets.get(tag) ?? [];
      list.push(cap);
      buckets.set(tag, list);
    }
  }

  const sortedClusters = Array.from(buckets.entries()).sort((a, b) => b[1].length - a[1].length);

  const lines: string[] = [
    '# DiffLoop SOP Rules & System Prompt Guardrails',
    '',
    `Compiled locally from **${approved.length}** approved frontline correction(s). Paste directly into your LLM system prompt:`,
    '',
  ];

  sortedClusters.forEach(([tag, items], idx) => {
    const title = TAG_TITLES[tag] ?? tag;
    lines.push(`## ${idx + 1}. ${title} (\`${tag}\` — ${items.length} correction${items.length === 1 ? '' : 's'})`);
    lines.push('');

    const notes = Array.from(
      new Set(
        items
          .map((item) => (item.qaNote || item.customTag || '').trim())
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

    const examples = items.slice(0, 3);
    examples.forEach((ex, exIdx) => {
      lines.push(`- **Example ${exIdx + 1}** (${ex.sourceDomain})`);
      lines.push(`  - **Avoid:** "${compactSnippet(ex.aiDraft)}"`);
      lines.push(`  - **Prefer:** "${compactSnippet(ex.humanFinal)}"`);
    });
    lines.push('');
  });

  return lines.join('\n').trimEnd();
}
