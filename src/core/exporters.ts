import {
  computeCaseRuleHash,
  computeDatasetHash,
  ENGINE_PIN_HASH,
  ENGINE_VERSIONS,
  getCaseRuleVersion,
} from './determinism';
import {
  buildClarifyingLookupReply,
  detectUngroundedFacts,
  filterDpoSafeCases,
} from './grounding';
import {
  formatRuleScopeLabel,
  formatRuleTierLabel,
  getRuleTierRank,
  inferRuleTier,
} from './ruleHealth';
import type { CapturedDiff, ErrorTag, EvalDataset, RuleScope, RuleTier } from './types';

export function exportJSONL(dataset: EvalDataset): string {
  const datasetHash = dataset.datasetHash || (dataset.enginePinHash ? computeDatasetHash(dataset) : undefined);
  const lines = dataset.cases.map((evalCase) => {
    const pinHash = evalCase.enginePinHash || dataset.enginePinHash;
    const includeRulePin = Boolean(
      pinHash || evalCase.ruleHash || typeof evalCase.ruleVersion === 'number',
    );
    const record = {
      messages: [
        { role: 'user', content: evalCase.inputContext },
        { role: 'assistant', content: evalCase.expectedHumanOutput },
      ],
      metadata: {
        dataset: dataset.name,
        version: dataset.version,
        ...(pinHash ? { engine_pin_hash: pinHash } : {}),
        ...(datasetHash ? { dataset_hash: datasetHash } : {}),
        ...(includeRulePin
          ? {
              rule_version: getCaseRuleVersion(evalCase),
              rule_hash: evalCase.ruleHash || computeCaseRuleHash(evalCase),
            }
          : {}),
        tags: evalCase.tags,
        rejected_ai_draft: evalCase.badAiOutput,
        ...(evalCase.qaNote ? { qa_note: evalCase.qaNote } : {}),
      },
    };
    return JSON.stringify(record);
  });
  return lines.join('\n');
}

export type DpoUngroundedMode = 'skip' | 'ask_for_info' | 'include_raw';

export interface ExportDpoOptions {
  /**
   * Legacy boolean toggle: when false, behaves like ungroundedMode: 'include_raw'.
   * Ignored when ungroundedMode is explicitly provided.
   */
  excludeUngrounded?: boolean;
  /**
   * Controls how edits introducing ungrounded external lookup facts are handled:
   * - 'skip' (default): excludes ungrounded edits so DPO never rewards fabricated lookup values.
   * - 'ask_for_info' (opt-in): converts ungrounded edits into clarifying/lookup replies teaching the model to ask or verify before guessing.
   * - 'include_raw' (opt-in): exports ungrounded edits verbatim with metadata.grounding_warning = true.
   */
  ungroundedMode?: DpoUngroundedMode;
}

export function exportDpoJSONL(dataset: EvalDataset, options?: ExportDpoOptions): string {
  const resolvedMode: DpoUngroundedMode =
    options?.ungroundedMode ?? (options?.excludeUngrounded === false ? 'include_raw' : 'skip');
  const datasetHash = dataset.datasetHash || computeDatasetHash(dataset);

  if (resolvedMode === 'skip') {
    const casesToExport = filterDpoSafeCases(dataset).safeCases;
    return casesToExport
      .map((evalCase) =>
        JSON.stringify({
          prompt: evalCase.inputContext,
          chosen: evalCase.expectedHumanOutput,
          rejected: evalCase.badAiOutput,
          metadata: {
            dataset: dataset.name,
            version: dataset.version,
            engine_pin_hash: evalCase.enginePinHash || dataset.enginePinHash || ENGINE_PIN_HASH,
            dataset_hash: datasetHash,
            case_id: evalCase.id,
            rule_version: getCaseRuleVersion(evalCase),
            rule_hash: evalCase.ruleHash || computeCaseRuleHash(evalCase),
            dpo_mode: 'grounded',
            tags: evalCase.tags,
            ...(evalCase.qaNote ? { qa_note: evalCase.qaNote } : {}),
          },
        }),
      )
      .join('\n');
  }

  const lines: string[] = [];
  for (const evalCase of dataset.cases) {
    if (evalCase.dpoEligible === false) continue;
    const report = detectUngroundedFacts(
      evalCase.inputContext,
      evalCase.badAiOutput,
      evalCase.expectedHumanOutput,
    );
    const isUngrounded = evalCase.dpoEligible !== true && report.hasUngroundedFacts;
    const chosen =
      isUngrounded && resolvedMode === 'ask_for_info'
        ? buildClarifyingLookupReply(evalCase, report)
        : evalCase.expectedHumanOutput;
    const dpoMode = !isUngrounded
      ? 'grounded'
      : resolvedMode === 'ask_for_info'
        ? 'ask_for_info'
        : 'include_raw_ungrounded';

    lines.push(
      JSON.stringify({
        prompt: evalCase.inputContext,
        chosen,
        rejected: evalCase.badAiOutput,
        metadata: {
          dataset: dataset.name,
          version: dataset.version,
          engine_pin_hash: evalCase.enginePinHash || dataset.enginePinHash || ENGINE_PIN_HASH,
          dataset_hash: datasetHash,
          case_id: evalCase.id,
          rule_version: getCaseRuleVersion(evalCase),
          rule_hash: evalCase.ruleHash || computeCaseRuleHash(evalCase),
          dpo_mode: dpoMode,
          ...(isUngrounded
            ? {
                grounding_warning: true,
                missing_lookup_facts: report.facts.map((f) => ({
                  kind: f.kind,
                  value: f.value,
                })),
              }
            : {}),
          tags: evalCase.tags,
          ...(evalCase.qaNote ? { qa_note: evalCase.qaNote } : {}),
        },
      }),
    );
  }
  return lines.join('\n');
}

export function exportPromptfooYAML(dataset: EvalDataset): string {
  const q = (val: string): string => JSON.stringify(val);
  const compiledSop = exportSopRulesMarkdown([], { dataset });
  const enginePin = dataset.enginePinHash || ENGINE_PIN_HASH;
  const datasetHash = dataset.datasetHash || computeDatasetHash(dataset);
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
    `# Deterministic engine pin: ${enginePin} (${ENGINE_VERSIONS.redactor}, ${ENGINE_VERSIONS.diffEngine}, ${ENGINE_VERSIONS.rubricGrader})`,
    `# Dataset content hash: ${datasetHash}`,
    `description: ${q(`${dataset.name} (${dataset.version}) - DiffLoop Regression Suite`)}`,
    'metadata:',
    `  engine_pin_hash: ${q(enginePin)}`,
    `  redactor_version: ${q(ENGINE_VERSIONS.redactor)}`,
    `  diff_engine_version: ${q(ENGINE_VERSIONS.diffEngine)}`,
    `  rubric_grader_version: ${q(ENGINE_VERSIONS.rubricGrader)}`,
    `  dataset_hash: ${q(datasetHash)}`,
    'prompts:',
    `  - ${q(fullPrompt)}`,
    'providers:',
    `  - ${q('ollama:chat:llama3.2')}`,
    'tests:',
  ];

  dataset.cases.forEach((evalCase, idx) => {
    const tagSummary = evalCase.tags.join(', ') || 'general';
    const ruleVersion = getCaseRuleVersion(evalCase);
    const ruleHash = evalCase.ruleHash || computeCaseRuleHash(evalCase);
    lines.push(`  - description: ${q(`Case #${idx + 1} (${tagSummary})`)}`);
    lines.push('    metadata:');
    lines.push(`      case_id: ${q(evalCase.id)}`);
    lines.push(`      rule_version: ${ruleVersion}`);
    lines.push(`      rule_hash: ${q(ruleHash)}`);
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
  tier?: RuleTier;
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
        tier: c.tier,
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
          tier: c.tier,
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

  const clusterTier = (tag: ErrorTag, clusterItems: SopRuleItem[]): RuleTier => {
    const explicit = clusterItems.find((i) => i.tier)?.tier;
    return inferRuleTier([tag], explicit);
  };

  const sortedClusters = Array.from(buckets.entries()).sort((a, b) => {
    const rankDiff =
      getRuleTierRank(clusterTier(a[0], a[1])) - getRuleTierRank(clusterTier(b[0], b[1]));
    if (rankDiff !== 0) return rankDiff;
    return b[1].length - a[1].length;
  });

  const scopeHeader = scopedDataset
    ? `Compiled locally from **${items.length}** case(s) in dataset **${scopedDataset.name} (${scopedDataset.version})**. Paste directly into your LLM system prompt:`
    : `Compiled locally from **${items.length}** approved frontline correction(s). Paste directly into your LLM system prompt:`;

  const lines: string[] = [
    '# DiffLoop SOP Rules & System Prompt Guardrails',
    '',
    scopeHeader,
    '',
    '## Precedence Order (Highest Wins)',
    '1. **P1: Facts & Policy** (accuracy, refund windows, required steps): always outranks Voice & Tone and Brevity.',
    '2. **P2: Voice & Tone** (brand voice habits): outranks Brevity & Format.',
    '3. **P3: Brevity & Format** (length and structure): yields when Facts or Tone need more detail.',
    '4. **One-Off Exceptions**: apply only to that single draft, never as a permanent rule.',
    '> If two rules clash on the same draft, follow the higher-priority tier and note which rule applied (and which lower-priority rule yielded).',
    '',
  ];

  sortedClusters.forEach(([tag, clusterItems], idx) => {
    const title = TAG_TITLES[tag] ?? tag;
    const tier = clusterTier(tag, clusterItems);
    const tierLabel = formatRuleTierLabel(tier);
    lines.push(
      `## ${idx + 1}. ${title} (\`${tag}\`: ${clusterItems.length} correction${
        clusterItems.length === 1 ? '' : 's'
      }) [${tierLabel}]`,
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
