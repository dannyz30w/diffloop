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
  Lock,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  computeCaseRuleHash,
  ENGINE_PIN_HASH,
  getCaseRuleVersion,
  replayStoredDraftsDeterminismCheck,
  type CiReplayReport,
} from '../core/determinism';
import {
  exportCSV,
  exportDpoJSONL,
  exportJSONL,
  exportPromptfooYAML,
  exportSopRulesMarkdown,
  type DpoUngroundedMode,
} from '../core/exporters';
import { detectUngroundedFacts, filterDpoSafeCases } from '../core/grounding';
import {
  auditDatasetRuleConflicts,
  checkOneOffNegativeControls,
  formatRuleScopeLabel,
  getRuleFreshness,
  inferRuleTier,
  listStaleCases,
  RULE_SCOPE_OPTIONS,
  RULE_TIER_OPTIONS,
  type RuleFreshnessInfo,
} from '../core/ruleHealth';
import { seedSampleWorkspace } from '../core/sampleWorkspace';
import {
  bumpDatasetVersion,
  clearCaseOverrideLog,
  createDataset,
  deleteDataset,
  keepCaseInDataset,
  removeCaseFromDataset,
  repinDatasetEngineHash,
  updateCaseRule,
} from '../core/storage';
import type {
  CapturedDiff,
  ErrorTag,
  EvalCase,
  EvalDataset,
  RuleScope,
  RuleTier,
} from '../core/types';
import { downloadTextFile, ERROR_TAG_META, formatRelativeTime } from '../shared/uiUtils';

function formatErrorTagLabel(tag: ErrorTag): string {
  return ERROR_TAG_META.find((t) => t.id === tag)?.label ?? tag;
}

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
  const [staleReviewOpen, setStaleReviewOpen] = useState(false);
  const [staleActionId, setStaleActionId] = useState<string | null>(null);
  const [pruneNotice, setPruneNotice] = useState<string | null>(null);
  const [ciReplayReport, setCiReplayReport] = useState<CiReplayReport | null>(null);
  const [repining, setRepining] = useState(false);
  const [devExportsOpen, setDevExportsOpen] = useState(false);
  const [dpoUngroundedMode, setDpoUngroundedMode] = useState<DpoUngroundedMode>('skip');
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

  useEffect(() => {
    setCiReplayReport(null);
  }, [activeDataset?.id, activeDataset?.datasetHash]);

  const staleCases = useMemo(
    () => (activeDataset ? listStaleCases(activeDataset, staleDays) : []),
    [activeDataset, staleDays],
  );

  const datasetConflicts = useMemo(
    () => (activeDataset ? auditDatasetRuleConflicts(activeDataset) : []),
    [activeDataset],
  );

  const dpoSafety = useMemo(
    () =>
      activeDataset
        ? filterDpoSafeCases(activeDataset)
        : { safeCases: [], excludedCases: [] },
    [activeDataset],
  );

  const dpoExportCount = useMemo(() => {
    if (!activeDataset) return 0;
    if (dpoUngroundedMode === 'skip') return dpoSafety.safeCases.length;
    return activeDataset.cases.filter((c) => c.dpoEligible !== false).length;
  }, [activeDataset, dpoUngroundedMode, dpoSafety.safeCases.length]);

  const ungroundedCaseCount = useMemo(
    () => dpoSafety.excludedCases.filter((e) => e.reason === 'ungrounded_fact').length,
    [dpoSafety.excludedCases],
  );

  const driftingOverrideCases = useMemo(
    () =>
      activeDataset
        ? activeDataset.cases
            .map((evalCase, idx) => ({ evalCase, caseNumber: idx + 1 }))
            .filter((item) => (item.evalCase.overrideLog?.length ?? 0) >= 2)
        : [],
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

  async function handleKeepCase(caseId: string, caseNum: number): Promise<void> {
    if (!activeDataset || staleActionId) return;
    setStaleActionId(caseId);
    try {
      await keepCaseInDataset(activeDataset.id, caseId);
      setPruneNotice(
        `Kept Case #${caseNum} as a rare-case guardrail (won't be flagged stale for another ${staleDays}d).`,
      );
      window.setTimeout(() => setPruneNotice(null), 4500);
      await onRefresh();
    } finally {
      setStaleActionId(null);
    }
  }

  async function handleDropStaleCase(caseId: string, caseNum: number): Promise<void> {
    if (!activeDataset || staleActionId) return;
    setStaleActionId(caseId);
    try {
      await removeCaseFromDataset(activeDataset.id, caseId);
      setPruneNotice(`Dropped stale rule Case #${caseNum}.`);
      window.setTimeout(() => setPruneNotice(null), 4500);
      await onRefresh();
    } finally {
      setStaleActionId(null);
    }
  }

  function handleRunCiReplayGate(): void {
    if (!activeDataset || activeDataset.cases.length === 0) return;
    setCiReplayReport(replayStoredDraftsDeterminismCheck(activeDataset));
  }

  async function handleRepinDataset(): Promise<void> {
    if (!activeDataset || repining) return;
    setRepining(true);
    try {
      const updated = await repinDatasetEngineHash(activeDataset.id);
      setCiReplayReport(replayStoredDraftsDeterminismCheck(updated));
      setPruneNotice(`Re-pinned ${updated.cases.length} rule(s) to ${ENGINE_PIN_HASH}.`);
      window.setTimeout(() => setPruneNotice(null), 4000);
      await onRefresh();
    } finally {
      setRepining(false);
    }
  }

  async function handleUpdateCase(
    caseId: string,
    patch: { rubric: Partial<EvalCase['rubric']>; scope?: RuleScope; tier?: RuleTier },
  ): Promise<void> {
    if (!activeDataset) return;
    await updateCaseRule(activeDataset.id, caseId, patch);
    setSavedCaseId(caseId);
    window.setTimeout(() => setSavedCaseId(null), 1500);
    await onRefresh();
  }

  async function handleClearOverrideLog(caseId: string, caseNum: number): Promise<void> {
    if (!activeDataset) return;
    await clearCaseOverrideLog(activeDataset.id, caseId);
    setPruneNotice(`Cleared override drift log on Case #${caseNum}.`);
    window.setTimeout(() => setPruneNotice(null), 4000);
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

        {/* Primary Plain-English Export Row + Collapsible Developer & CI Tray */}
        <div className="pt-3 border-t border-zinc-100 dark:border-zinc-900 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-zinc-500">
              Use your rules right away:
            </span>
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
                aria-expanded={devExportsOpen}
                onClick={() => setDevExportsOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer whitespace-nowrap"
              >
                {devExportsOpen ? (
                  <ChevronDown className="w-3 h-3 text-zinc-500" />
                ) : (
                  <ChevronRight className="w-3 h-3 text-zinc-500" />
                )}
                Developer &amp; CI Exports
              </button>
            </div>
          </div>

          {devExportsOpen && (
            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!canExport}
                  onClick={handleRunCiReplayGate}
                  title={`Replay stored drafts twice against pinned engine ${ENGINE_PIN_HASH} before gating CI merges`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#0071e3]/35 bg-[#e8f1fc] hover:bg-[#d8e8fa] text-[#0066cc] dark:bg-[#0071e3]/20 dark:hover:bg-[#0071e3]/30 dark:text-[#66b2ff] px-2.5 py-1.5 text-[11px] font-medium cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  CI Replay Gate
                </button>
                <span
                  title="Fixed engine version hash pinned to redactor, diff engine, and deterministic grader"
                  className="inline-flex items-center gap-1 rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2 py-1 font-mono text-[10px] text-zinc-600 dark:text-zinc-400"
                >
                  <Lock className="w-2.5 h-2.5" />
                  {`Pin: ${activeDataset?.enginePinHash || ENGINE_PIN_HASH}`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40"
                >
                  <Download className="w-3 h-3 text-zinc-500" />
                  Chat JSONL
                </button>

                <div className="inline-flex items-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
                  <button
                    type="button"
                    disabled={!canExport || dpoExportCount === 0}
                    title={
                      dpoUngroundedMode === 'skip'
                        ? `Download ${dpoSafety.safeCases.length} grounded DPO pair(s) (auto-skips edits that introduced ungrounded tracking numbers, URLs, dates, or amounts)`
                        : dpoUngroundedMode === 'ask_for_info'
                          ? `Opt-in: download ${dpoExportCount} DPO pair(s), converting ungrounded lookup edits into clarifying/lookup replies that teach the model to ask or verify before guessing`
                          : `Opt-in: download all ${dpoExportCount} DPO pair(s) verbatim (flags ungrounded lookup edits with grounding_warning)`
                    }
                    onClick={() => {
                      if (!activeDataset) return;
                      downloadTextFile(
                        `${slugBase}-dpo.jsonl`,
                        exportDpoJSONL(activeDataset, { ungroundedMode: dpoUngroundedMode }),
                        'application/x-ndjson',
                      );
                      if (ungroundedCaseCount > 0) {
                        const detail =
                          dpoUngroundedMode === 'skip'
                            ? `Exported ${dpoSafety.safeCases.length} grounded DPO pair${
                                dpoSafety.safeCases.length === 1 ? '' : 's'
                              } (skipped ${ungroundedCaseCount} ungrounded lookup edit${
                                ungroundedCaseCount === 1 ? '' : 's'
                              }).`
                            : dpoUngroundedMode === 'ask_for_info'
                              ? `Exported ${dpoExportCount} DPO pair${
                                  dpoExportCount === 1 ? '' : 's'
                                } (converted ${ungroundedCaseCount} ungrounded edit${
                                  ungroundedCaseCount === 1 ? '' : 's'
                                } into Ask/Lookup training pairs).`
                              : `Exported ${dpoExportCount} raw DPO pair${
                                  dpoExportCount === 1 ? '' : 's'
                                } (included ${ungroundedCaseCount} ungrounded edit${
                                  ungroundedCaseCount === 1 ? '' : 's'
                                } with grounding_warning).`;
                        setPruneNotice(detail);
                        window.setTimeout(() => setPruneNotice(null), 4500);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40"
                  >
                    <Download className="w-3 h-3 text-zinc-500" />
                    {ungroundedCaseCount > 0
                      ? dpoUngroundedMode === 'skip'
                        ? `DPO Pairs (${dpoSafety.safeCases.length}/${activeDataset?.cases.length ?? 0} grounded)`
                        : dpoUngroundedMode === 'ask_for_info'
                          ? `DPO Pairs (${dpoExportCount} w/ Ask)`
                          : `DPO Pairs (${dpoExportCount} raw)`
                      : 'DPO Pairs'}
                  </button>
                  <select
                    aria-label="DPO ungrounded lookup handling"
                    title="Choose how DPO export handles edits that added ungrounded external facts (like tracking numbers or dates)"
                    value={dpoUngroundedMode}
                    onChange={(e) => setDpoUngroundedMode(e.target.value as DpoUngroundedMode)}
                    className="border-l border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 px-2 py-1.5 text-[10.5px] text-zinc-700 dark:text-zinc-300 cursor-pointer"
                  >
                    <option value="skip">Skip ungrounded</option>
                    <option value="ask_for_info">Ask / Lookup (opt-in)</option>
                    <option value="include_raw">Include raw (opt-in)</option>
                  </select>
                </div>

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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40"
                >
                  <Download className="w-3 h-3 text-zinc-500" />
                  Promptfoo YAML
                </button>
              </div>
            </div>
          )}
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
                      {`${staleCases.length} stale (>${staleDays}d)`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setStaleReviewOpen((prev) => !prev)}
                      title="Review each unused rule with its last-fired date and choose Keep or Drop (nothing deletes silently)"
                      className="inline-flex items-center gap-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <Clock className="w-3 h-3" />
                      {staleReviewOpen ? 'Hide Stale Review' : `Review Stale (${staleCases.length})`}
                    </button>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    <Clock className="w-3 h-3" />
                    {`All active (0 stale >${staleDays}d)`}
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
            <div
              role="status"
              className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
            >
              {pruneNotice}
            </div>
          )}

          {ciReplayReport && (
            <div
              role="status"
              className={`rounded-xl border p-4 space-y-3 text-xs ${
                ciReplayReport.passed
                  ? 'border-emerald-500/35 bg-emerald-50/70 dark:bg-emerald-500/[0.08] text-emerald-950 dark:text-emerald-200'
                  : 'border-rose-500/45 bg-rose-50/70 dark:bg-rose-500/[0.08] text-rose-950 dark:text-rose-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  {ciReplayReport.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  )}
                  <span>
                    {ciReplayReport.passed
                      ? `CI Replay Gate PASS: ${ciReplayReport.passedCasesCount}/${ciReplayReport.replayedCasesCount} stored drafts deterministic (safe to gate merges)`
                      : `CI Replay Gate FAIL: ${ciReplayReport.failedCasesCount}/${ciReplayReport.replayedCasesCount} case(s) drifted or failed replay`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {(ciReplayReport.pinDriftCount > 0 || ciReplayReport.unpinnedCount > 0) && (
                    <button
                      type="button"
                      disabled={repining}
                      onClick={() => void handleRepinDataset()}
                      className="rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white px-2.5 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {repining ? 'Re-pinning...' : 'Pin to Current Engine'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCiReplayReport(null)}
                    className="text-[11px] underline cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 font-mono text-[10.5px]">
                <span className="rounded bg-white/80 dark:bg-zinc-900 border border-current/15 px-2 py-0.5">
                  {`Engine: ${ciReplayReport.enginePinHash}`}
                </span>
                <span className="rounded bg-white/80 dark:bg-zinc-900 border border-current/15 px-2 py-0.5">
                  {`Dataset: ${ciReplayReport.datasetHash}`}
                </span>
                <span className="rounded bg-white/80 dark:bg-zinc-900 border border-current/15 px-2 py-0.5">
                  {ciReplayReport.versions.redactor}
                </span>
                <span className="rounded bg-white/80 dark:bg-zinc-900 border border-current/15 px-2 py-0.5">
                  {ciReplayReport.versions.diffEngine}
                </span>
              </div>

              <div className="space-y-1.5">
                {ciReplayReport.caseResults.map((res) => (
                  <div
                    key={res.caseId}
                    className="rounded-lg bg-white dark:bg-[#161618] border border-current/15 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                        {`Case #${res.caseNumber}`}
                      </span>
                      <span className="font-mono text-[10px] text-zinc-600 dark:text-zinc-300">
                        {`Rule v${res.ruleVersion} · ${res.ruleHash}`}
                      </span>
                      <span className="font-mono text-[10px] text-zinc-500 dark:text-zinc-400">
                        {res.diffHash}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          res.pinStatus === 'matched'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : res.pinStatus === 'drift'
                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                              : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {res.pinStatus === 'matched'
                          ? 'pin matched'
                          : res.pinStatus === 'drift'
                            ? 'pin drift'
                            : 'legacy unpinned'}
                      </span>
                    </div>
                    <span
                      className={`font-mono font-semibold ${
                        res.passed
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {res.passed
                        ? 'PASS · 2x replay identical'
                        : res.failures[0] || 'FAIL'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {staleCases.length > 0 && staleReviewOpen && activeDataset && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-50/70 dark:bg-amber-500/[0.08] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h3 className="text-xs font-semibold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    {`Stale Rule Review (${staleCases.length})`}
                  </h3>
                  <p className="text-[11px] text-amber-900/80 dark:text-amber-200/80">
                    Nothing is deleted silently. Choose <strong>Keep</strong> for rare-case
                    guardrails or <strong>Drop</strong> to remove outdated policies.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStaleReviewOpen(false)}
                  className="text-[11px] font-medium text-amber-800 dark:text-amber-300 underline cursor-pointer"
                >
                  Close
                </button>
              </div>

              <div className="space-y-2">
                {staleCases.map(({ evalCase, index, freshness }) => (
                  <div
                    key={evalCase.id}
                    className="rounded-lg border border-amber-500/30 bg-white dark:bg-[#161618] p-3 flex flex-wrap items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-semibold">{`Case #${index + 1}`}</span>
                        <span className="rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:text-zinc-400">
                          {formatRuleScopeLabel(evalCase.scope)}
                        </span>
                        <span className="font-mono text-[11px] text-amber-800 dark:text-amber-300">
                          {`Last fired ${freshness.lastFiredLabel} (${freshness.daysSinceFired}d ago) · matched ${evalCase.matchCount ?? 1}x`}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-700 dark:text-zinc-300">
                        {evalCase.qaNote || evalCase.expectedHumanOutput}
                      </p>
                      {(evalCase.rubric.mustContain.length > 0 ||
                        evalCase.rubric.mustNotContain.length > 0) && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5 text-[10px] font-mono">
                          {evalCase.rubric.mustContain.map((p) => (
                            <span
                              key={`req-${p}`}
                              className="rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-800 dark:text-emerald-300"
                            >
                              {`Must include: "${p}"`}
                            </span>
                          ))}
                          {evalCase.rubric.mustNotContain.map((p) => (
                            <span
                              key={`ban-${p}`}
                              className="rounded border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 text-rose-800 dark:text-rose-300"
                            >
                              {`Must not say: "${p}"`}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={staleActionId === evalCase.id}
                        onClick={() => void handleKeepCase(evalCase.id, index + 1)}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-600/40 bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-800 dark:text-emerald-300 px-2.5 py-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Keep
                      </button>
                      <button
                        type="button"
                        disabled={staleActionId === evalCase.id}
                        onClick={() => void handleDropStaleCase(evalCase.id, index + 1)}
                        className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 px-2.5 py-1 text-[11px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <Trash2 className="w-3 h-3" />
                        Drop
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {driftingOverrideCases.length > 0 && (
            <div
              role="status"
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-1.5 font-medium text-[11px]">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  {`Override drift: ${driftingOverrideCases
                    .map((item) => `Case #${item.caseNumber} (${item.evalCase.overrideLog?.length}x)`)
                    .join(', ')} overridden repeatedly. Review whether these rules are outdated or too broad.`}
                </span>
              </div>
            </div>
          )}

          {datasetConflicts.length > 0 && (
            <div
              role="alert"
              className={`rounded-lg border px-3.5 py-2.5 text-xs space-y-1.5 ${
                datasetConflicts.some((c) => c.severity === 'blocking')
                  ? 'border-rose-500/40 bg-rose-500/[0.08] text-rose-950 dark:text-rose-200'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold text-[11px]">
                <AlertTriangle
                  className={`w-3.5 h-3.5 shrink-0 ${
                    datasetConflicts.some((c) => c.severity === 'blocking')
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-500'
                  }`}
                />
                <span>
                  {`${datasetConflicts.length} internal rule conflict${
                    datasetConflicts.length === 1 ? '' : 's'
                  } detected in this test set`}
                </span>
              </div>
              <ul className="space-y-1 text-[11px]">
                {datasetConflicts.map((c, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span
                      className={`mt-0.5 rounded px-1.5 py-0.25 font-mono text-[9.5px] font-semibold uppercase shrink-0 ${
                        c.severity === 'blocking'
                          ? 'bg-rose-600 text-white'
                          : 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      {c.severity === 'blocking' ? 'Blocking' : 'Warning'}
                    </span>
                    <span>{c.summary}</span>
                  </li>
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
                dpoUngroundedMode={dpoUngroundedMode}
                justSaved={savedCaseId === evalCase.id}
                onSave={(patch) => void handleUpdateCase(evalCase.id, patch)}
                onKeep={() => void handleKeepCase(evalCase.id, index + 1)}
                onClearOverrideLog={() => void handleClearOverrideLog(evalCase.id, index + 1)}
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
  dpoUngroundedMode,
  justSaved,
  onSave,
  onKeep,
  onClearOverrideLog,
  onRemove,
}: {
  evalCase: EvalCase;
  index: number;
  freshness: RuleFreshnessInfo;
  dpoUngroundedMode: DpoUngroundedMode;
  justSaved: boolean;
  onSave: (patch: { rubric: Partial<EvalCase['rubric']>; scope?: RuleScope; tier?: RuleTier }) => void;
  onKeep: () => void;
  onClearOverrideLog: () => void;
  onRemove: () => void;
}) {
  const [mustContain, setMustContain] = useState(evalCase.rubric.mustContain.join(', '));
  const [mustNotContain, setMustNotContain] = useState(evalCase.rubric.mustNotContain.join(', '));
  const [scope, setScope] = useState<RuleScope>(evalCase.scope ?? 'customer_replies');
  const [tier, setTier] = useState<RuleTier>(inferRuleTier(evalCase.tags, evalCase.tier));
  const [regexMustMatch, setRegexMustMatch] = useState(evalCase.rubric.regexMustMatch ?? '');
  const [maxWords, setMaxWords] = useState(
    evalCase.rubric.maxWords ? String(evalCase.rubric.maxWords) : '',
  );
  const [advancedOpen, setAdvancedOpen] = useState(
    Boolean(evalCase.rubric.regexMustMatch || evalCase.rubric.maxWords),
  );
  const [overrideLogOpen, setOverrideLogOpen] = useState(false);

  const ruleVersion = getCaseRuleVersion(evalCase);
  const ruleHash = evalCase.ruleHash || computeCaseRuleHash(evalCase);
  const overrideLog = evalCase.overrideLog ?? [];

  useEffect(() => {
    setMustContain(evalCase.rubric.mustContain.join(', '));
    setMustNotContain(evalCase.rubric.mustNotContain.join(', '));
    setScope(evalCase.scope ?? 'customer_replies');
    setTier(inferRuleTier(evalCase.tags, evalCase.tier));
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

  const groundingReport = useMemo(
    () =>
      detectUngroundedFacts(
        evalCase.inputContext,
        evalCase.badAiOutput,
        evalCase.expectedHumanOutput,
      ),
    [evalCase.inputContext, evalCase.badAiOutput, evalCase.expectedHumanOutput],
  );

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
          <span
            title={`Pinned per-case rule version and hash (${ruleHash}). Increments when rubric or scope changes so CI separates rule edits from model regressions.`}
            className="rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap"
          >
            {`Rule v${ruleVersion}`}
          </span>
          {freshness.isStale ? (
            <span
              title={`Last fired ${freshness.lastFiredLabel} (${freshness.daysSinceFired} days ago). Choose Keep for rare guardrails or Drop to remove.`}
              className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-mono text-amber-700 dark:text-amber-300 whitespace-nowrap"
            >
              {`Stale · fired ${freshness.lastFiredLabel} (${freshness.daysSinceFired}d)`}
            </span>
          ) : freshness.keptAt ? (
            <span
              title={`Kept manually as a rare-case guardrail. Last fired ${freshness.lastFiredLabel}.`}
              className="inline-flex items-center gap-1 rounded border border-[#0071e3]/30 bg-[#e8f1fc] dark:bg-[#0071e3]/20 px-1.5 py-0.5 text-[10px] font-mono text-[#0066cc] dark:text-[#66b2ff] whitespace-nowrap"
            >
              {`Kept · fired ${freshness.lastFiredLabel}`}
            </span>
          ) : (
            <span
              title={`Rule fired on ${freshness.lastFiredLabel}.`}
              className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-mono text-emerald-700 dark:text-emerald-400 whitespace-nowrap"
            >
              {`Active · fired ${freshness.lastFiredLabel}${
                evalCase.matchCount && evalCase.matchCount > 1 ? ` (${evalCase.matchCount}x)` : ''
              }`}
            </span>
          )}
          <select
            aria-label={`Priority tier for Case ${index + 1}`}
            title="Rule priority: P1 Facts & Policy outranks P2 Voice & Tone, which outranks P3 Brevity & Format."
            value={tier}
            onChange={(e) => {
              const nextTier = e.target.value as RuleTier;
              setTier(nextTier);
              onSave({ tier: nextTier, rubric: {} });
            }}
            className="rounded bg-[#e8f1fc] dark:bg-[#0071e3]/20 border border-[#0071e3]/30 px-1.5 py-0.5 text-[10px] font-medium text-[#0066cc] dark:text-[#66b2ff] cursor-pointer"
          >
            {RULE_TIER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.shortLabel}
              </option>
            ))}
          </select>
          <select
            aria-label={`Scope for Case ${index + 1}`}
            value={scope}
            onChange={(e) => {
              const nextScope = e.target.value as RuleScope;
              setScope(nextScope);
              onSave({ scope: nextScope, rubric: {} });
            }}
            className="rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-700 dark:text-zinc-300 cursor-pointer"
          >
            {RULE_SCOPE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.shortLabel}
              </option>
            ))}
          </select>
          {evalCase.tags.map((t) => (
            <span
              key={t}
              className="rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-400"
            >
              {formatErrorTagLabel(t)}
            </span>
          ))}
          {overrideLog.length > 0 && (
            <button
              type="button"
              onClick={() => setOverrideLogOpen((prev) => !prev)}
              title="Inspect logged conflict overrides for this rule"
              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer whitespace-nowrap ${
                overrideLog.length >= 2
                  ? 'border-rose-500/45 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
              }`}
            >
              {overrideLog.length >= 2
                ? `Overridden ${overrideLog.length}x · Review`
                : `Overridden ${overrideLog.length}x`}
            </button>
          )}
          {groundingReport.hasUngroundedFacts && (
            <span
              title={`${groundingReport.summary} Controlled by the DPO ungrounded selector in the export bar above.`}
              className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300"
            >
              {dpoUngroundedMode === 'skip'
                ? 'Ungrounded fact · skipped in DPO'
                : dpoUngroundedMode === 'ask_for_info'
                  ? 'Ungrounded fact · Ask/Lookup in DPO'
                  : 'Ungrounded fact · raw in DPO'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {freshness.isStale && (
            <>
              <button
                type="button"
                onClick={onKeep}
                title="Keep this rare-case guardrail active for another cycle"
                className="inline-flex items-center gap-1 rounded-md border border-emerald-600/40 bg-emerald-600/10 px-2 py-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-600/20 cursor-pointer whitespace-nowrap shrink-0"
              >
                Keep
              </button>
              <button
                type="button"
                onClick={onRemove}
                title="Drop this unused stale rule from the test set"
                className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer whitespace-nowrap shrink-0"
              >
                Drop
              </button>
            </>
          )}
          <button
            type="button"
            disabled={Boolean(regexError)}
            onClick={() => {
              const parsedMaxWords = Number(maxWords.trim());
              onSave({
                scope,
                tier,
                rubric: {
                  mustContain: splitCommaList(mustContain),
                  mustNotContain: splitCommaList(mustNotContain),
                  regexMustMatch: regexMustMatch.trim() || undefined,
                  maxWords:
                    maxWords.trim() && Number.isFinite(parsedMaxWords) && parsedMaxWords > 0
                      ? Math.floor(parsedMaxWords)
                      : undefined,
                },
              });
            }}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-800 px-2.5 py-1 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Save className="w-3 h-3 shrink-0" />
            {justSaved ? 'Saved' : 'Save Rules'}
          </button>

          <button
            type="button"
            title="Remove this rule from the test set anytime"
            aria-label={`Remove case ${index + 1} from dataset`}
            onClick={onRemove}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-800 px-2 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-500/35 hover:bg-rose-500/10 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3 h-3 shrink-0" />
            <span className="hidden sm:inline">Remove</span>
          </button>
        </div>
      </div>

      {overrideLogOpen && overrideLog.length > 0 && (
        <div className="rounded-lg border border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/[0.08] p-3 space-y-2 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-amber-950 dark:text-amber-200">
              {`Override Audit Log (${overrideLog.length})`}
            </span>
            <button
              type="button"
              onClick={() => {
                onClearOverrideLog();
                setOverrideLogOpen(false);
              }}
              className="rounded border border-amber-600/35 bg-white dark:bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-zinc-800 cursor-pointer"
            >
              Mark Reviewed (Clear Log)
            </button>
          </div>
          <ul className="space-y-1.5">
            {overrideLog.map((entry) => (
              <li
                key={entry.id}
                className="rounded border border-amber-500/20 bg-white dark:bg-zinc-950 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded px-1.5 py-0.25 font-mono text-[9.5px] font-semibold uppercase ${
                      entry.severity === 'blocking'
                        ? 'bg-rose-600 text-white'
                        : 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                    }`}
                  >
                    {entry.severity}
                  </span>
                  <span className="text-zinc-800 dark:text-zinc-200 font-medium">
                    {entry.reason}
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    {`(${formatRuleScopeLabel(entry.newRuleScope)})`}
                  </span>
                </div>
                <span className="font-mono text-[10px] text-zinc-400">
                  {formatRelativeTime(entry.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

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
