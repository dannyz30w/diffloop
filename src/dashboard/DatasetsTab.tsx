import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  DatabaseZap,
  Download,
  FileCode2,
  GitBranchPlus,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import {
  exportCSV,
  exportDpoJSONL,
  exportJSONL,
  exportPromptfooYAML,
  exportSopRulesMarkdown,
} from '../core/exporters';
import {
  auditDatasetRuleConflicts,
  checkOneOffNegativeControls,
  getRuleFreshness,
  listStaleCases,
  type RuleFreshnessInfo,
} from '../core/ruleHealth';
import { seedSampleWorkspace } from '../core/sampleWorkspace';
import {
  bumpDatasetVersion,
  createDataset,
  deleteDataset,
  pruneStaleCasesFromDataset,
  removeCaseFromDataset,
  saveDataset,
} from '../core/storage';
import type { CapturedDiff, EvalCase, EvalDataset } from '../core/types';
import { downloadTextFile } from '../shared/uiUtils';

interface DatasetsTabProps {
  datasets: EvalDataset[];
  captures: CapturedDiff[];
  onRefresh: () => Promise<void>;
}

export function DatasetsTab({ datasets, captures, onRefresh }: DatasetsTabProps) {
  const [selectedId, setSelectedId] = useState<string>('');
  const [newName, setNewName] = useState('');
  const [sopScope, setSopScope] = useState<'dataset' | 'all'>('dataset');
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const [savedCaseId, setSavedCaseId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [staleDays, setStaleDays] = useState<number>(30);
  const [pruning, setPruning] = useState(false);
  const [pruneNotice, setPruneNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const pendingSelectIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (datasets.length === 0) {
      setSelectedId('');
      pendingSelectIdRef.current = null;
      return;
    }
    if (pendingSelectIdRef.current && datasets.some((d) => d.id === pendingSelectIdRef.current)) {
      setSelectedId(pendingSelectIdRef.current);
      pendingSelectIdRef.current = null;
      return;
    }
    if (!selectedId || !datasets.some((d) => d.id === selectedId)) {
      setSelectedId(datasets[0].id);
    }
  }, [datasets, selectedId]);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === selectedId) ?? null,
    [datasets, selectedId],
  );
  const confirmDeleteDs = Boolean(activeDataset && confirmDeleteId === activeDataset.id);

  const staleCases = useMemo(
    () => (activeDataset ? listStaleCases(activeDataset, staleDays) : []),
    [activeDataset, staleDays],
  );

  const datasetConflicts = useMemo(
    () => (activeDataset ? auditDatasetRuleConflicts(activeDataset) : []),
    [activeDataset],
  );

  const oneOffCaptures = useMemo(
    () => captures.filter((c) => c.status === 'one_off'),
    [captures],
  );

  const oneOffCount = oneOffCaptures.length;

  const oneOffControlReport = useMemo(
    () => checkOneOffNegativeControls(oneOffCaptures, activeDataset),
    [oneOffCaptures, activeDataset],
  );

  const sopMarkdown = useMemo(
    () =>
      exportSopRulesMarkdown(captures, {
        dataset: sopScope === 'dataset' && activeDataset ? activeDataset : null,
      }),
    [captures, sopScope, activeDataset],
  );

  async function handleCreateDataset(): Promise<void> {
    if (!newName.trim()) return;
    const created = await createDataset(newName.trim(), 'v1.0');
    setNewName('');
    pendingSelectIdRef.current = created.id;
    await onRefresh();
  }

  async function handleSeedSample(): Promise<void> {
    if (seeding) return;
    setSeeding(true);
    try {
      const seeded = await seedSampleWorkspace();
      pendingSelectIdRef.current = seeded.datasetId;
      await onRefresh();
    } finally {
      setSeeding(false);
    }
  }

  async function handleBumpVersion(): Promise<void> {
    if (!activeDataset) return;
    const next = await bumpDatasetVersion(activeDataset.id);
    pendingSelectIdRef.current = next.id;
    await onRefresh();
  }

  async function handleDeleteDataset(): Promise<void> {
    if (!activeDataset) return;
    await deleteDataset(activeDataset.id);
    setConfirmDeleteId(null);
    await onRefresh();
  }

  async function handleRemoveCase(caseId: string): Promise<void> {
    if (!activeDataset) return;
    await removeCaseFromDataset(activeDataset.id, caseId);
    await onRefresh();
  }

  async function handlePruneStale(): Promise<void> {
    if (!activeDataset || staleCases.length === 0 || pruning) return;
    setPruning(true);
    try {
      const { removedCount } = await pruneStaleCasesFromDataset(activeDataset.id, staleDays);
      setPruneNotice(
        removedCount > 0
          ? `Pruned ${removedCount} unused rule${removedCount === 1 ? '' : 's'} (inactive ${staleDays}+ days).`
          : 'No stale rules found.',
      );
      window.setTimeout(() => setPruneNotice(null), 4000);
      await onRefresh();
    } finally {
      setPruning(false);
    }
  }

  async function handleUpdateCaseRubric(
    caseId: string,
    patch: Partial<EvalCase['rubric']>,
  ): Promise<void> {
    if (!activeDataset) return;
    const nextCases = activeDataset.cases.map((c) =>
      c.id === caseId ? { ...c, rubric: { ...c.rubric, ...patch } } : c,
    );
    await saveDataset({ ...activeDataset, cases: nextCases });
    setSavedCaseId(caseId);
    window.setTimeout(() => setSavedCaseId(null), 1500);
    await onRefresh();
  }

  async function handleCopySop(): Promise<void> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(sopMarkdown);
      } else {
        throw new Error('Clipboard API unavailable');
      }
      setCopiedMsg('Copied!');
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = sopMarkdown;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopiedMsg('Copied!');
      } catch {
        setCopiedMsg('Select text to copy');
      }
    }
    window.setTimeout(() => setCopiedMsg(null), 2500);
  }

  const slugBase = activeDataset
    ? `${activeDataset.name.toLowerCase().replace(/\s+/g, '-')}-${activeDataset.version}`
    : 'dataset';

  const canExport = Boolean(activeDataset && activeDataset.cases.length > 0);

  return (
    <div className="space-y-6">
      {/* Spacious Page Header */}
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Test Sets &amp; Export</h1>
        <p className="text-sm text-zinc-500 mt-1">
          Tune automatic checks, prune unused rules, copy prompt instructions, or export datasets.
        </p>
      </div>

      {/* Unified Test Set Bar & Compact Export Strip */}
      <div className="rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select test set"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs font-medium min-w-[220px]"
            >
              {datasets.length === 0 && <option value="">No test sets yet</option>}
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.version}) · {d.cases.length} cases
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={!activeDataset}
              onClick={() => void handleBumpVersion()}
              title="Duplicate this test set under the next version number (e.g., v1.1)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40"
            >
              <GitBranchPlus className="w-3.5 h-3.5" />
              Save New Version
            </button>

            {activeDataset &&
              (!confirmDeleteDs ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(activeDataset.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-800 px-2.5 py-2 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                  title="Delete dataset"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              ) : (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs">
                  <span className="text-rose-700 dark:text-rose-300 font-medium">
                    Delete dataset?
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDeleteDataset()}
                    className="rounded bg-rose-600 hover:bg-rose-500 text-white px-2 py-0.5 font-semibold cursor-pointer"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="rounded border border-zinc-300 dark:border-zinc-700 px-2 py-0.5 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newName.trim()) {
                  e.preventDefault();
                  void handleCreateDataset();
                }
              }}
              placeholder="New dataset name..."
              className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-2 text-xs w-44"
            />
            <button
              type="button"
              disabled={!newName.trim()}
              onClick={() => void handleCreateDataset()}
              className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 px-3 py-2 text-xs font-semibold cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              Create
            </button>
          </div>
        </div>

        {/* Compact Single-Row Export Bar */}
        <div className="pt-3 border-t border-zinc-100 dark:border-zinc-900 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-zinc-500">Download or copy:</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopySop()}
              title="Copy formatted system prompt rules to paste into ChatGPT, Claude, or your AI config"
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              {copiedMsg || 'Copy Prompt Rules'}
            </button>

            <button
              type="button"
              disabled={!canExport}
              title="Download spreadsheet-safe CSV (Excel & Google Sheets compatible)"
              onClick={() => {
                if (!activeDataset) return;
                downloadTextFile(
                  `${slugBase}.csv`,
                  exportCSV(activeDataset),
                  'text/csv;charset=utf-8',
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-2.5 py-1.5 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40"
            >
              <Download className="w-3 h-3 text-zinc-500" />
              Spreadsheet (.csv)
            </button>

            <button
              type="button"
              disabled={!canExport}
              title="Download OpenAI / SFT chat training JSONL"
              onClick={() => {
                if (!activeDataset) return;
                downloadTextFile(
                  `${slugBase}.jsonl`,
                  exportJSONL(activeDataset),
                  'application/x-ndjson',
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-2.5 py-1.5 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40"
            >
              <Download className="w-3 h-3 text-zinc-500" />
              Chat JSONL
            </button>

            <button
              type="button"
              disabled={!canExport}
              title="Download preference pairs (prompt, chosen, rejected) for DPO fine-tuning"
              onClick={() => {
                if (!activeDataset) return;
                downloadTextFile(
                  `${slugBase}-dpo.jsonl`,
                  exportDpoJSONL(activeDataset),
                  'application/x-ndjson',
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-2.5 py-1.5 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40"
            >
              <Download className="w-3 h-3 text-zinc-500" />
              DPO Pairs
            </button>

            <button
              type="button"
              disabled={!canExport}
              title="Download drop-in Promptfoo CI test config (promptfooconfig.yaml)"
              onClick={() => {
                if (!activeDataset) return;
                downloadTextFile(
                  `${slugBase}-promptfoo.yaml`,
                  exportPromptfooYAML(activeDataset),
                  'text/yaml;charset=utf-8',
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-2.5 py-1.5 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40"
            >
              <Download className="w-3 h-3 text-zinc-500" />
              Promptfoo YAML
            </button>
          </div>
        </div>
      </div>

      {/* Cases & Rules Editor + Generated Prompt Rules */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
              Saved Test Cases ({activeDataset?.cases.length ?? 0})
            </h2>

            {activeDataset && activeDataset.cases.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
                  <span>Expire after</span>
                  <select
                    aria-label="Stale rule expiry window"
                    value={staleDays}
                    onChange={(e) => setStaleDays(Number(e.target.value))}
                    className="rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-1.5 py-0.5 text-[11px] font-mono text-zinc-700 dark:text-zinc-300"
                  >
                    <option value={14}>14d</option>
                    <option value={30}>30d</option>
                    <option value={60}>60d</option>
                    <option value={90}>90d</option>
                  </select>
                </label>

                {staleCases.length > 0 ? (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                      <Clock className="w-3 h-3" />
                      {staleCases.length} stale (&gt;{staleDays}d)
                    </span>
                    <button
                      type="button"
                      disabled={pruning}
                      onClick={() => void handlePruneStale()}
                      title={`Remove rules that have not matched any draft or test run in ${staleDays}+ days`}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      {pruning ? 'Pruning...' : 'Prune Stale'}
                    </button>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    <Clock className="w-3 h-3" />
                    All active (0 stale &gt;{staleDays}d)
                  </span>
                )}
              </div>
            ) : (
              <span className="text-[11px] text-zinc-500">
                Check rules auto-derived from your edits
              </span>
            )}
          </div>

          {pruneNotice && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              {pruneNotice}
            </div>
          )}

          {datasetConflicts.length > 0 && (
            <div
              role="alert"
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 space-y-1.5"
            >
              <div className="flex items-center gap-1.5 font-semibold text-[11px]">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>
                  {datasetConflicts.length} internal rule conflict
                  {datasetConflicts.length === 1 ? '' : 's'} detected in this test set
                </span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-[11px] opacity-90">
                {datasetConflicts.map((c, idx) => (
                  <li key={idx}>{c.summary}</li>
                ))}
              </ul>
            </div>
          )}

          {!activeDataset || activeDataset.cases.length === 0 ? (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#161618] p-8 text-center space-y-3">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {datasets.length === 0 ? (
                  <>
                    No test cases in this set yet. Approve edits in{' '}
                    <strong>1. Review Edits</strong> or load the 5-ticket sample workspace below.
                  </>
                ) : (
                  <>
                    No test cases in this set yet. Approve edits in{' '}
                    <strong>1. Review Edits</strong> and choose this test set to add cases here.
                  </>
                )}
              </p>
              {datasets.length === 0 && (
                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => void handleSeedSample()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-3.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <DatabaseZap className="w-3.5 h-3.5" />
                  Load Sample Dataset (5 cases)
                </button>
              )}
            </div>
          ) : (
            activeDataset.cases.map((evalCase, index) => (
              <CaseRubricCard
                key={evalCase.id}
                evalCase={evalCase}
                index={index}
                freshness={getRuleFreshness(evalCase, activeDataset.createdAt, staleDays)}
                justSaved={savedCaseId === evalCase.id}
                onSave={(patch) => void handleUpdateCaseRubric(evalCase.id, patch)}
                onRemove={() => void handleRemoveCase(evalCase.id)}
              />
            ))
          )}
        </div>

        {/* Right Pane: Ready-to-Paste Prompt Rules */}
        <div className="lg:col-span-5 rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-xs font-semibold flex items-center gap-1.5">
              <FileCode2 className="w-3.5 h-3.5 text-zinc-500" />
              Generated Prompt Rules
            </h2>

            <div
              role="group"
              aria-label="Rule scope"
              className="inline-flex items-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 p-0.5 text-[11px]"
            >
              <button
                type="button"
                onClick={() => setSopScope('dataset')}
                className={`rounded-md px-2 py-0.5 font-medium cursor-pointer ${
                  sopScope === 'dataset'
                    ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-500'
                }`}
              >
                This Set
              </button>
              <button
                type="button"
                onClick={() => setSopScope('all')}
                className={`rounded-md px-2 py-0.5 font-medium cursor-pointer ${
                  sopScope === 'all'
                    ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-500'
                }`}
              >
                All Saved
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-zinc-500 leading-relaxed">
              Copy and paste these guidelines into your AI tool&apos;s system prompt so it stops
              repeating the mistakes you corrected.
            </p>
            {oneOffCount > 0 && (
              <span
                title={
                  oneOffControlReport.allUntouched
                    ? 'All One-Off exceptions stay untouched by this test set (no overfitting).'
                    : 'One or more One-Off exceptions are flagged by a rule in this test set.'
                }
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                  oneOffControlReport.allUntouched
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                }`}
              >
                {oneOffControlReport.allUntouched ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" />
                    {oneOffCount} one-off edit{oneOffCount === 1 ? '' : 's'} excluded &amp; untouched
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3 h-3" />
                    {oneOffControlReport.flaggedCount}/{oneOffCount} one-off flagged (check rules)
                  </>
                )}
              </span>
            )}
          </div>

          <pre className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-3.5 text-[11px] font-mono whitespace-pre-wrap leading-relaxed max-h-[520px] overflow-y-auto text-zinc-700 dark:text-zinc-300">
            {sopMarkdown}
          </pre>
        </div>
      </div>
    </div>
  );
}

function CaseRubricCard({
  evalCase,
  index,
  freshness,
  justSaved,
  onSave,
  onRemove,
}: {
  evalCase: EvalCase;
  index: number;
  freshness: RuleFreshnessInfo;
  justSaved: boolean;
  onSave: (patch: Partial<EvalCase['rubric']>) => void;
  onRemove: () => void;
}) {
  const [mustContain, setMustContain] = useState(evalCase.rubric.mustContain.join(', '));
  const [mustNotContain, setMustNotContain] = useState(evalCase.rubric.mustNotContain.join(', '));
  const [regexMustMatch, setRegexMustMatch] = useState(evalCase.rubric.regexMustMatch ?? '');
  const [maxWords, setMaxWords] = useState(
    evalCase.rubric.maxWords ? String(evalCase.rubric.maxWords) : '',
  );
  const [advancedOpen, setAdvancedOpen] = useState(
    Boolean(evalCase.rubric.regexMustMatch || evalCase.rubric.maxWords),
  );

  useEffect(() => {
    setMustContain(evalCase.rubric.mustContain.join(', '));
    setMustNotContain(evalCase.rubric.mustNotContain.join(', '));
    setRegexMustMatch(evalCase.rubric.regexMustMatch ?? '');
    setMaxWords(evalCase.rubric.maxWords ? String(evalCase.rubric.maxWords) : '');
    if (evalCase.rubric.regexMustMatch || evalCase.rubric.maxWords) {
      setAdvancedOpen(true);
    }
  }, [evalCase]);

  const regexError = useMemo(() => {
    const trimmed = regexMustMatch.trim();
    if (!trimmed) return null;
    try {
      new RegExp(trimmed, 'i');
      return null;
    } catch {
      return 'Invalid regular expression';
    }
  }, [regexMustMatch]);

  const splitCommaList = (raw: string): string[] =>
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  return (
    <div className="rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-mono font-semibold">Case #{index + 1}</span>
          {freshness.isStale ? (
            <span
              title="Unused for 30+ days. Consider pruning if this policy no longer applies."
              className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-mono text-amber-700 dark:text-amber-300"
            >
              Stale · {freshness.daysSinceActivity}d
            </span>
          ) : (
            <span
              title="Rule has been active within the last 30 days."
              className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-mono text-emerald-700 dark:text-emerald-400"
            >
              Active{evalCase.matchCount && evalCase.matchCount > 1 ? ` · ${evalCase.matchCount}x` : ''}
            </span>
          )}
          {evalCase.tags.map((t) => (
            <span
              key={t}
              className="rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-mono text-zinc-600 dark:text-zinc-400"
            >
              {t}
            </span>
          ))}
        </div>

          <div className="flex items-center gap-1.5 shrink-0">
          {freshness.isStale && (
            <button
              type="button"
              onClick={onRemove}
              title="Prune this unused stale rule from the test set"
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-500/20 cursor-pointer whitespace-nowrap shrink-0"
            >
              Prune
            </button>
          )}
          <button
            type="button"
            disabled={Boolean(regexError)}
            onClick={() => {
              const parsedMaxWords = Number(maxWords.trim());
              onSave({
                mustContain: splitCommaList(mustContain),
                mustNotContain: splitCommaList(mustNotContain),
                regexMustMatch: regexMustMatch.trim() || undefined,
                maxWords:
                  maxWords.trim() && Number.isFinite(parsedMaxWords) && parsedMaxWords > 0
                    ? Math.floor(parsedMaxWords)
                    : undefined,
              });
            }}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-800 px-2.5 py-1 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Save className="w-3 h-3 shrink-0" />
            {justSaved ? 'Saved' : 'Save Rules'}
          </button>

          <button
            type="button"
            title="Remove case from test set"
            aria-label={`Remove case ${index + 1} from dataset`}
            onClick={onRemove}
            className="inline-flex items-center rounded-md border border-zinc-200 dark:border-zinc-800 p-1 text-zinc-400 hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2">
        <strong className="text-zinc-800 dark:text-zinc-200">Customer asked:</strong>{' '}
        {evalCase.inputContext}
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
        <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-2.5">
          <div className="font-semibold text-rose-600 dark:text-rose-400 mb-1">
            AI Draft (Avoid)
          </div>
          <p className="text-zinc-700 dark:text-zinc-300 line-clamp-3">{evalCase.badAiOutput}</p>
        </div>
        <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-2.5">
          <div className="font-semibold text-emerald-700 dark:text-emerald-400 mb-1">
            Approved Reply (Target)
          </div>
          <p className="text-zinc-700 dark:text-zinc-300 line-clamp-3">
            {evalCase.expectedHumanOutput}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] text-zinc-500 mb-1">
            Must include phrases (comma-separated)
          </label>
          <input
            type="text"
            value={mustContain}
            onChange={(e) => setMustContain(e.target.value)}
            className="w-full rounded-md border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 text-xs font-mono"
          />
        </div>
        <div>
          <label className="block text-[11px] text-zinc-500 mb-1">
            Must avoid phrases (comma-separated)
          </label>
          <input
            type="text"
            value={mustNotContain}
            onChange={(e) => setMustNotContain(e.target.value)}
            className="w-full rounded-md border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 text-xs font-mono"
          />
        </div>
      </div>

      <div>
        <button
          type="button"
          onClick={() => setAdvancedOpen((prev) => !prev)}
          className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
        >
          {advancedOpen ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
          Advanced checks (regex pattern &amp; word limit)
        </button>

        {advancedOpen && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-2">
            <div>
              <label className="block text-[11px] text-zinc-500 mb-1">
                Regex pattern (optional)
              </label>
              <input
                type="text"
                value={regexMustMatch}
                onChange={(e) => setRegexMustMatch(e.target.value)}
                placeholder="e.g. 3-5 business days"
                className={`w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs font-mono ${
                  regexError
                    ? 'border-rose-500 text-rose-600 dark:text-rose-400'
                    : 'border-zinc-200 dark:border-zinc-800'
                }`}
              />
              {regexError && (
                <p className="text-[10px] text-rose-600 dark:text-rose-400 mt-0.5">{regexError}</p>
              )}
            </div>
            <div>
              <label className="block text-[11px] text-zinc-500 mb-1">
                Max word count (optional)
              </label>
              <input
                type="number"
                min={1}
                value={maxWords}
                onChange={(e) => setMaxWords(e.target.value)}
                placeholder="e.g. 120"
                className="w-full rounded-md border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
