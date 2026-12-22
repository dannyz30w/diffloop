import { useEffect, useMemo, useRef, useState } from 'react';
import {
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
import { seedSampleWorkspace } from '../core/sampleWorkspace';
import {
  bumpDatasetVersion,
  createDataset,
  deleteDataset,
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
  const [confirmDeleteDs, setConfirmDeleteDs] = useState(false);
  const pendingSelectIdRef = useRef<string | null>(null);

  useEffect(() => {
    setConfirmDeleteDs(false);
  }, [selectedId]);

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
    setConfirmDeleteDs(false);
    await onRefresh();
  }

  async function handleRemoveCase(caseId: string): Promise<void> {
    if (!activeDataset) return;
    await removeCaseFromDataset(activeDataset.id, caseId);
    await onRefresh();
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
      setCopiedMsg('Copied SOP Rules Markdown to clipboard.');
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
        setCopiedMsg('Copied SOP Rules Markdown to clipboard.');
      } catch {
        setCopiedMsg('Clipboard access blocked — select text in preview to copy.');
      }
    }
    window.setTimeout(() => setCopiedMsg(null), 2500);
  }

  const slugBase = activeDataset
    ? `${activeDataset.name.toLowerCase().replace(/\s+/g, '-')}-${activeDataset.version}`
    : 'dataset';

  return (
    <div className="space-y-6">
      {/* Top Dataset Selector & Version Controls */}
      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs font-medium min-w-[220px]"
          >
            {datasets.length === 0 && <option value="">No datasets yet</option>}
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
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40"
          >
            <GitBranchPlus className="w-3.5 h-3.5" />
            Snapshot Next Version
          </button>

          {activeDataset &&
            (!confirmDeleteDs ? (
              <button
                type="button"
                onClick={() => setConfirmDeleteDs(true)}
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
                  onClick={() => setConfirmDeleteDs(false)}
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
            onClick={() => void handleCreateDataset()}
            className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 px-3 py-2 text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create
          </button>
        </div>
      </div>

      {/* 5-Format Export Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <button
          type="button"
          disabled={!activeDataset || activeDataset.cases.length === 0}
          onClick={() => {
            if (!activeDataset) return;
            downloadTextFile(`${slugBase}.jsonl`, exportJSONL(activeDataset), 'application/x-ndjson');
          }}
          className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5 text-left hover:border-zinc-400 dark:hover:border-zinc-600 transition cursor-pointer disabled:opacity-40"
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-semibold">Chat JSONL</span>
            <Download className="w-3.5 h-3.5 text-zinc-500" />
          </div>
          <p className="text-[11px] text-zinc-500">
            SFT / OpenAI Evals messages + rejected metadata.
          </p>
        </button>

        <button
          type="button"
          disabled={!activeDataset || activeDataset.cases.length === 0}
          onClick={() => {
            if (!activeDataset) return;
            downloadTextFile(
              `${slugBase}-dpo.jsonl`,
              exportDpoJSONL(activeDataset),
              'application/x-ndjson',
            );
          }}
          className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5 text-left hover:border-zinc-400 dark:hover:border-zinc-600 transition cursor-pointer disabled:opacity-40"
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-semibold">DPO Pairs JSONL</span>
            <Download className="w-3.5 h-3.5 text-zinc-500" />
          </div>
          <p className="text-[11px] text-zinc-500">
            Preference pairs (prompt, chosen, rejected) for TRL.
          </p>
        </button>

        <button
          type="button"
          disabled={!activeDataset || activeDataset.cases.length === 0}
          onClick={() => {
            if (!activeDataset) return;
            downloadTextFile(
              `${slugBase}-promptfoo.yaml`,
              exportPromptfooYAML(activeDataset),
              'text/yaml;charset=utf-8',
            );
          }}
          className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5 text-left hover:border-zinc-400 dark:hover:border-zinc-600 transition cursor-pointer disabled:opacity-40"
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-semibold">Promptfoo YAML</span>
            <Download className="w-3.5 h-3.5 text-zinc-500" />
          </div>
          <p className="text-[11px] text-zinc-500">
            Drop-in CI suite with icontains / regex assertions.
          </p>
        </button>

        <button
          type="button"
          disabled={!activeDataset || activeDataset.cases.length === 0}
          onClick={() => {
            if (!activeDataset) return;
            downloadTextFile(
              `${slugBase}.csv`,
              exportCSV(activeDataset),
              'text/csv;charset=utf-8',
            );
          }}
          className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5 text-left hover:border-zinc-400 dark:hover:border-zinc-600 transition cursor-pointer disabled:opacity-40"
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-semibold">Safe CSV</span>
            <Download className="w-3.5 h-3.5 text-zinc-500" />
          </div>
          <p className="text-[11px] text-zinc-500">
            RFC-4180 escaped &amp; formula-injection neutralized.
          </p>
        </button>

        <button
          type="button"
          onClick={() => void handleCopySop()}
          className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3.5 text-left hover:border-zinc-400 dark:hover:border-zinc-600 transition cursor-pointer"
        >
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs font-semibold">Copy SOP Markdown</span>
            <Copy className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <p className="text-[11px] text-zinc-500">
            {copiedMsg || 'Paste-ready system prompt guardrails.'}
          </p>
        </button>
      </div>

      {/* Cases & Rubric Editor + Scoped SOP Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Dataset Cases &amp; Deterministic Rubrics
          </h3>
          {!activeDataset || activeDataset.cases.length === 0 ? (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-8 text-center space-y-3">
              <p className="text-xs text-zinc-500">
                No cases in this dataset yet. Approve diffs from the Review Queue or load the sample
                suite below.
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
                justSaved={savedCaseId === evalCase.id}
                onSave={(patch) => void handleUpdateCaseRubric(evalCase.id, patch)}
                onRemove={() => void handleRemoveCase(evalCase.id)}
              />
            ))
          )}
        </div>

        {/* Live Dataset-Scoped SOP Rules Markdown Preview */}
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <FileCode2 className="w-3.5 h-3.5" />
              Compiled SOP Prompt Rules
            </h3>

            <div
              role="group"
              aria-label="SOP compilation scope"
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
                Selected Dataset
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
                All Approved
              </button>
            </div>
          </div>

          <pre className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-4 text-[11px] font-mono whitespace-pre-wrap leading-relaxed max-h-[560px] overflow-y-auto text-zinc-700 dark:text-zinc-300">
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
  justSaved,
  onSave,
  onRemove,
}: {
  evalCase: EvalCase;
  index: number;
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

  useEffect(() => {
    setMustContain(evalCase.rubric.mustContain.join(', '));
    setMustNotContain(evalCase.rubric.mustNotContain.join(', '));
    setRegexMustMatch(evalCase.rubric.regexMustMatch ?? '');
    setMaxWords(evalCase.rubric.maxWords ? String(evalCase.rubric.maxWords) : '');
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
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-mono font-semibold">Case #{index + 1}</span>
          {evalCase.tags.map((t) => (
            <span
              key={t}
              className="rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-mono"
            >
              {t}
            </span>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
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
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-800 px-2.5 py-1 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40"
          >
            <Save className="w-3 h-3" />
            {justSaved ? 'Saved' : 'Save Rubric'}
          </button>

          <button
            type="button"
            title="Remove case from dataset"
            aria-label={`Remove case ${index + 1} from dataset`}
            onClick={onRemove}
            className="inline-flex items-center rounded-md border border-zinc-200 dark:border-zinc-800 p-1 text-zinc-400 hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2">
        <strong className="text-zinc-800 dark:text-zinc-200">Context:</strong>{' '}
        {evalCase.inputContext}
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
        <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-2.5">
          <div className="font-semibold text-rose-600 dark:text-rose-400 mb-1">
            Rejected AI Draft
          </div>
          <p className="text-zinc-700 dark:text-zinc-300 line-clamp-3">{evalCase.badAiOutput}</p>
        </div>
        <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-2.5">
          <div className="font-semibold text-emerald-600 dark:text-emerald-400 mb-1">
            Expected Human Final
          </div>
          <p className="text-zinc-700 dark:text-zinc-300 line-clamp-3">
            {evalCase.expectedHumanOutput}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] text-zinc-500 mb-1">
            mustContain (comma-separated)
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
            mustNotContain (comma-separated)
          </label>
          <input
            type="text"
            value={mustNotContain}
            onChange={(e) => setMustNotContain(e.target.value)}
            className="w-full rounded-md border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 text-xs font-mono"
          />
        </div>
        <div>
          <label className="block text-[11px] text-zinc-500 mb-1">regexMustMatch (optional)</label>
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
          <label className="block text-[11px] text-zinc-500 mb-1">maxWords (optional)</label>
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
    </div>
  );
}
