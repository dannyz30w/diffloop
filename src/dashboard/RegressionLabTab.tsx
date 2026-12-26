import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  DatabaseZap,
  FileText,
  GitCompareArrows,
  History,
  Info,
  Layers,
  Play,
  Scale,
  ShieldCheck,
  Square,
  Trash2,
  TrendingUp,
  Upload,
  Wand2,
  XCircle,
} from 'lucide-react';
import {
  compareEvalRuns,
  rewriteDraftWithProvider,
  runEvalSuite,
  type LiveProviderMode,
} from '../core/evalRunner';
import { exportSopRulesMarkdown } from '../core/exporters';
import {
  applyOfflineBatchRuleFixes,
  buildOfflineRuleAppliedDraft,
  checkOneOffNegativeControls,
  describeAppliedRuleFix,
  formatRuleTierLabel,
  runBatchDraftCheck,
  SAMPLE_BATCH_DRAFTS,
  splitBatchDraftsInput,
  type BatchDraftCheckSummary,
} from '../core/ruleHealth';
import { seedSampleWorkspace } from '../core/sampleWorkspace';
import { deleteEvalRun, recordRuleMatchActivity, saveEvalRun } from '../core/storage';
import type {
  CapturedDiff,
  EvalDataset,
  EvalProgressUpdate,
  EvalRunResult,
  WorkspaceSettings,
} from '../core/types';
import { copyTextToClipboard, formatRelativeTime } from '../shared/uiUtils';

interface RegressionLabTabProps {
  datasets: EvalDataset[];
  captures: CapturedDiff[];
  evalRuns: EvalRunResult[];
  settings: WorkspaceSettings;
  onRefresh: () => Promise<void>;
  onJumpToSettings: () => void;
}

const MODE_LABELS: Record<EvalRunResult['mode'], string> = {
  offline_rubric: 'Quick Check',
  ollama: 'Ollama',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
};

export function RegressionLabTab({
  datasets,
  captures,
  evalRuns,
  settings,
  onRefresh,
  onJumpToSettings,
}: RegressionLabTabProps) {
  const [labMode, setLabMode] = useState<'suite' | 'batch'>('suite');
  const [datasetId, setDatasetId] = useState<string>('');
  const [mode, setMode] = useState<EvalRunResult['mode']>('offline_rubric');
  const [useLlmJudge, setUseLlmJudge] = useState(true);
  const [baselinePrompt, setBaselinePrompt] = useState(
    'You are a polite customer support assistant. Answer concisely based on standard policies.',
  );
  const [candidatePrompt, setCandidatePrompt] = useState(
    'You are a customer support assistant. Follow our updated 30-day return policy, avoid robotic refusals, and include concrete resolution timelines.',
  );
  const [customDraftsOpen, setCustomDraftsOpen] = useState(false);
  const [offlineCandidateDrafts, setOfflineCandidateDrafts] = useState<Record<string, string>>({});
  const [batchInput, setBatchInput] = useState('');
  const [lastCheckedBatchInput, setLastCheckedBatchInput] = useState('');
  const [batchSummary, setBatchSummary] = useState<BatchDraftCheckSummary | null>(null);
  const [batchCopied, setBatchCopied] = useState(false);
  const [batchDraftsCopied, setBatchDraftsCopied] = useState(false);
  const [batchRewriting, setBatchRewriting] = useState(false);
  const [batchActionNotice, setBatchActionNotice] = useState<string | null>(null);
  const [appliedTraces, setAppliedTraces] = useState<Record<number, string>>({});
  const [showOneOffDetails, setShowOneOffDetails] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<EvalProgressUpdate | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [compareRunId, setCompareRunId] = useState<string>('none');
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const batchFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingDatasetIdRef = useRef<string | null>(null);
  const pendingRunIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (
      pendingDatasetIdRef.current &&
      datasets.some((d) => d.id === pendingDatasetIdRef.current)
    ) {
      setDatasetId(pendingDatasetIdRef.current);
      pendingDatasetIdRef.current = null;
      return;
    }
    if (datasets.length > 0 && (!datasetId || !datasets.some((d) => d.id === datasetId))) {
      setDatasetId(datasets[0].id);
    }
  }, [datasets, datasetId]);

  useEffect(() => {
    if (evalRuns.length === 0) {
      setSelectedRunId(null);
      pendingRunIdRef.current = null;
      return;
    }
    if (pendingRunIdRef.current && evalRuns.some((r) => r.id === pendingRunIdRef.current)) {
      setSelectedRunId(pendingRunIdRef.current);
      pendingRunIdRef.current = null;
      return;
    }
    if (!selectedRunId || !evalRuns.some((r) => r.id === selectedRunId)) {
      setSelectedRunId(evalRuns[0].id);
    }
  }, [evalRuns, selectedRunId]);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === datasetId) ?? null,
    [datasets, datasetId],
  );

  const parsedBatchDrafts = useMemo(() => splitBatchDraftsInput(batchInput), [batchInput]);

  const oneOffCaptures = useMemo(
    () => captures.filter((c) => c.status === 'one_off'),
    [captures],
  );

  const oneOffControlReport = useMemo(
    () => checkOneOffNegativeControls(oneOffCaptures, activeDataset),
    [oneOffCaptures, activeDataset],
  );

  const batchInputChangedSinceCheck = Boolean(
    batchSummary && batchInput.trim() !== lastCheckedBatchInput.trim(),
  );

  const activeRun = useMemo(
    () => evalRuns.find((r) => r.id === selectedRunId) ?? null,
    [evalRuns, selectedRunId],
  );

  const comparedRun = useMemo(
    () =>
      compareRunId !== 'none' && compareRunId !== activeRun?.id
        ? evalRuns.find((r) => r.id === compareRunId) ?? null
        : null,
    [evalRuns, compareRunId, activeRun?.id],
  );

  const comparisonStats = useMemo(() => {
    if (!activeRun || !comparedRun) return null;
    return compareEvalRuns(activeRun, comparedRun);
  }, [activeRun, comparedRun]);

  const hasCustomOfflineDrafts = useMemo(
    () => Object.values(offlineCandidateDrafts).some((v) => v.trim().length > 0),
    [offlineCandidateDrafts],
  );

  const missingCloudKey = useMemo(() => {
    if (mode === 'openai') return !settings.byokKeys.openaiApiKey.trim();
    if (mode === 'anthropic') return !settings.byokKeys.anthropicApiKey.trim();
    if (mode === 'gemini') return !settings.byokKeys.geminiApiKey.trim();
    return false;
  }, [mode, settings.byokKeys]);

  const configuredLiveProvider: LiveProviderMode | null = useMemo(() => {
    if (mode !== 'offline_rubric' && !missingCloudKey) return mode;
    if (settings.byokKeys.openaiApiKey.trim()) return 'openai';
    if (settings.byokKeys.anthropicApiKey.trim()) return 'anthropic';
    if (settings.byokKeys.geminiApiKey.trim()) return 'gemini';
    return null;
  }, [mode, missingCloudKey, settings.byokKeys]);

  const activeProviderModel = useMemo(() => {
    if (mode === 'ollama') return settings.byokKeys.ollamaModel || 'llama3.2';
    if (mode === 'openai') return settings.byokKeys.openaiModel || 'gpt-4o-mini';
    if (mode === 'anthropic') return settings.byokKeys.anthropicModel || 'claude-3-5-haiku-latest';
    if (mode === 'gemini') return settings.byokKeys.geminiModel || 'gemini-2.5-flash';
    return null;
  }, [mode, settings.byokKeys]);

  async function handleSeedSample(): Promise<void> {
    if (seeding) return;
    setSeeding(true);
    try {
      const seeded = await seedSampleWorkspace();
      pendingDatasetIdRef.current = seeded.datasetId;
      await onRefresh();
    } finally {
      setSeeding(false);
    }
  }

  async function handleRunEval(): Promise<void> {
    if (!activeDataset || activeDataset.cases.length === 0 || running) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setProgress({
      completedCases: 0,
      totalCases: activeDataset.cases.length,
      currentCaseId: activeDataset.cases[0].id,
    });

    try {
      const cleanOverrides: Record<string, string> = {};
      if (mode === 'offline_rubric') {
        for (const [k, v] of Object.entries(offlineCandidateDrafts)) {
          if (v.trim()) cleanOverrides[k] = v.trim();
        }
      }

      const result = await runEvalSuite(activeDataset, {
        mode,
        useLlmJudge: mode !== 'offline_rubric' ? useLlmJudge : false,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
        baselineLabel:
          mode === 'offline_rubric' ? 'Original AI Drafts' : 'Old Prompt (Before)',
        candidateLabel:
          mode === 'offline_rubric'
            ? Object.keys(cleanOverrides).length > 0
              ? 'Your Pasted Replies'
              : 'Approved Human Replies'
            : 'New Prompt (After)',
        baselineSystemPrompt: baselinePrompt,
        candidateSystemPrompt: candidatePrompt,
        offlineCandidateOutputs:
          Object.keys(cleanOverrides).length > 0 ? cleanOverrides : undefined,
        byok: settings.byokKeys,
      });

      if (result.candidateResults.length > 0) {
        await saveEvalRun(result);
        await recordRuleMatchActivity(
          activeDataset.id,
          result.candidateResults.map((r) => r.caseId),
        );
        pendingRunIdRef.current = result.id;
        await onRefresh();
      }
    } finally {
      setRunning(false);
      setProgress(null);
      abortRef.current = null;
    }
  }

  function handleCancelRun(): void {
    abortRef.current?.abort();
  }

  async function handleDeleteRun(runId: string): Promise<void> {
    await deleteEvalRun(runId);
    if (compareRunId === runId) setCompareRunId('none');
    await onRefresh();
  }

  function handleInjectSopRules(): void {
    const sop = exportSopRulesMarkdown(captures, { dataset: activeDataset });
    setCandidatePrompt(sop);
  }

  async function handleRunBatchCheck(): Promise<void> {
    if (!activeDataset || activeDataset.cases.length === 0 || parsedBatchDrafts.length === 0) {
      return;
    }
    const summary = runBatchDraftCheck(parsedBatchDrafts, activeDataset, {
      customTerms: settings.customRedactionTerms,
      piiToggles: settings.piiToggles,
    });
    setBatchSummary(summary);
    setLastCheckedBatchInput(batchInput);
    setBatchActionNotice(null);
    setAppliedTraces({});
    if (summary.matchedCaseIds.length > 0) {
      await recordRuleMatchActivity(activeDataset.id, summary.matchedCaseIds);
      await onRefresh();
    }
  }

  async function handleApplyOfflineFixes(singleIndex?: number): Promise<void> {
    if (!batchSummary || !activeDataset) return;
    const nextTraces: Record<number, string> = { ...appliedTraces };
    for (const item of batchSummary.results) {
      if (typeof singleIndex === 'number' && item.index !== singleIndex) continue;
      const trace = describeAppliedRuleFix(item);
      if (trace) nextTraces[item.index] = trace;
    }

    const fixedDrafts =
      typeof singleIndex === 'number'
        ? batchSummary.results.map((item) =>
            item.index === singleIndex ? buildOfflineRuleAppliedDraft(item) : item.redactedDraft,
          )
        : applyOfflineBatchRuleFixes(batchSummary);

    const nextText = fixedDrafts.join('\n---\n');
    setBatchInput(nextText);
    const rechecked = runBatchDraftCheck(fixedDrafts, activeDataset, {
      customTerms: settings.customRedactionTerms,
      piiToggles: settings.piiToggles,
    });
    setBatchSummary(rechecked);
    setAppliedTraces(nextTraces);
    setLastCheckedBatchInput(nextText);
    setBatchActionNotice(
      typeof singleIndex === 'number'
        ? `Applied rule fix to Draft #${singleIndex + 1} and re-checked (${rechecked.passedDrafts}/${rechecked.totalDrafts} passing).`
        : `Applied rule fixes to all flagged drafts and re-checked (${rechecked.passedDrafts}/${rechecked.totalDrafts} passing).`,
    );
    if (rechecked.matchedCaseIds.length > 0) {
      await recordRuleMatchActivity(activeDataset.id, rechecked.matchedCaseIds);
      await onRefresh();
    }
  }

  async function handleAiRewriteFlagged(): Promise<void> {
    if (!batchSummary || !activeDataset || !configuredLiveProvider || batchRewriting) return;
    setBatchRewriting(true);
    setBatchActionNotice(null);
    try {
      const compiledSop = exportSopRulesMarkdown(captures, { dataset: activeDataset });
      const nextDrafts: string[] = [];
      let rewrittenCount = 0;

      for (const item of batchSummary.results) {
        if (item.passed || item.violations.length === 0) {
          nextDrafts.push(item.redactedDraft);
          continue;
        }
        try {
          const rewritten = await rewriteDraftWithProvider(
            item.redactedDraft,
            item.violations.map((v) => `${v.reason} (${v.ruleLabel})`),
            compiledSop,
            configuredLiveProvider,
            settings.byokKeys,
          );
          nextDrafts.push(rewritten || buildOfflineRuleAppliedDraft(item));
          rewrittenCount += 1;
        } catch {
          nextDrafts.push(item.redactedDraft);
        }
      }

      const nextText = nextDrafts.join('\n---\n');
      setBatchInput(nextText);
      const rechecked = runBatchDraftCheck(nextDrafts, activeDataset, {
        customTerms: settings.customRedactionTerms,
        piiToggles: settings.piiToggles,
      });
      setBatchSummary(rechecked);
      setLastCheckedBatchInput(nextText);
      setBatchActionNotice(
        `AI rewrote ${rewrittenCount} flagged draft${rewrittenCount === 1 ? '' : 's'} via ${MODE_LABELS[configuredLiveProvider]} and re-checked (${rechecked.passedDrafts}/${rechecked.totalDrafts} passing).`,
      );
    } finally {
      setBatchRewriting(false);
    }
  }

  async function handleCopyCleanDrafts(): Promise<void> {
    if (!batchSummary) return;
    const text = batchSummary.results.map((r) => r.redactedDraft).join('\n---\n');
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setBatchDraftsCopied(true);
      window.setTimeout(() => setBatchDraftsCopied(false), 2000);
    }
  }

  async function handleImportBatchFile(file: File): Promise<void> {
    const content = await file.text();
    setBatchInput(content);
    setBatchSummary(null);
    setBatchActionNotice(`Loaded drafts from ${file.name}. Click Check to run your rules.`);
  }

  async function handleCopyBatchReport(): Promise<void> {
    if (!batchSummary || !activeDataset) return;
    const lines: string[] = [
      `# DiffLoop Batch Draft Check (${activeDataset.name} ${activeDataset.version})`,
      `Passed: ${batchSummary.passedDrafts}/${batchSummary.totalDrafts} (${batchSummary.passRate}%)`,
      `PII Masked Locally: ${batchSummary.totalPiiRedacted}`,
      '',
    ];
    for (const item of batchSummary.results) {
      lines.push(`## Draft #${item.index + 1}: ${item.passed ? 'PASS' : 'FAIL'}`);
      lines.push(item.redactedDraft);
      if (item.violations.length > 0) {
        for (const v of item.violations) {
          lines.push(`- Violation (Case #${v.caseNumber}): ${v.reason}`);
        }
      }
      lines.push('');
    }
    const ok = await copyTextToClipboard(lines.join('\n').trim());
    if (ok) {
      setBatchCopied(true);
      window.setTimeout(() => setBatchCopied(false), 2000);
    }
  }

  return (
    <div className="space-y-6">
      {/* Spacious Page Header + Mode Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Test Prompts</h1>
          <p className="text-sm text-zinc-500 mt-1">
            {labMode === 'suite'
              ? 'Verify saved rules offline or compare an old vs. updated prompt so past mistakes stay fixed.'
              : 'Paste multiple AI drafts at once to mask PII locally, check rules, and apply fixes in one click.'}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Test mode"
          className="inline-flex items-center rounded-md border border-stone-300 dark:border-stone-700 bg-stone-100 dark:bg-stone-900 p-0.5 text-xs shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={labMode === 'suite'}
            onClick={() => setLabMode('suite')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-medium transition cursor-pointer ${
              labMode === 'suite'
                ? 'bg-white text-stone-950 shadow-xs dark:bg-stone-800 dark:text-stone-100'
                : 'text-stone-600 dark:text-stone-400 hover:text-stone-950 dark:hover:text-stone-100'
            }`}
          >
            <Play className="w-3 h-3" />
            Prompt Regression Suite
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={labMode === 'batch'}
            onClick={() => setLabMode('batch')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-medium transition cursor-pointer ${
              labMode === 'batch'
                ? 'bg-white text-stone-950 shadow-xs dark:bg-stone-800 dark:text-stone-100'
                : 'text-stone-600 dark:text-stone-400 hover:text-stone-950 dark:hover:text-stone-100'
            }`}
          >
            <Layers className="w-3 h-3" />
            Batch Check &amp; Apply Rules
          </button>
        </div>
      </div>

      {labMode === 'batch' ? (
        <div className="space-y-6">
          <div className="rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] p-6 space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                  Check Against Test Set
                </label>
                <select
                  aria-label="Select test set for batch check"
                  value={datasetId}
                  onChange={(e) => {
                    setDatasetId(e.target.value);
                    setBatchSummary(null);
                  }}
                  className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs min-w-[240px]"
                >
                  {datasets.length === 0 && <option value="">No test sets available</option>}
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.version}) · {d.cases.length} rules
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={batchFileInputRef}
                  type="file"
                  accept=".txt,.md,text/plain,text/markdown"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportBatchFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => batchFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-zinc-500" />
                  Import .txt
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBatchInput(SAMPLE_BATCH_DRAFTS);
                    setBatchSummary(null);
                    setBatchActionNotice(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-zinc-500" />
                  Load 3 Sample Drafts
                </button>

                <button
                  type="button"
                  disabled={
                    !activeDataset ||
                    activeDataset.cases.length === 0 ||
                    parsedBatchDrafts.length === 0
                  }
                  onClick={() => void handleRunBatchCheck()}
                  className="inline-flex items-center gap-2 rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white disabled:bg-zinc-200 disabled:text-zinc-500 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-400 disabled:cursor-not-allowed px-4 py-2 text-xs font-medium transition cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  {`Check ${parsedBatchDrafts.length > 0 ? parsedBatchDrafts.length : 'All'} Draft${
                    parsedBatchDrafts.length === 1 ? '' : 's'
                  }`}
                </button>
              </div>
            </div>

            {datasets.length === 0 ? (
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-6 text-center space-y-3">
                <p className="text-xs text-zinc-500">
                  No test sets yet. Load the 5-ticket sample workspace first to test batch checking.
                </p>
                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => void handleSeedSample()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <DatabaseZap className="w-4 h-4" />
                  Load Sample Dataset (5 cases)
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                  <span>
                    Paste multiple AI drafts separated by{' '}
                    <code className="font-mono text-zinc-700 dark:text-zinc-300">---</code> on its
                    own line (or blank lines). PII is masked locally before checking.
                  </span>
                  <span className="font-mono">
                    {parsedBatchDrafts.length} draft{parsedBatchDrafts.length === 1 ? '' : 's'} ready
                  </span>
                </div>
                <textarea
                  rows={7}
                  value={batchInput}
                  onChange={(e) => setBatchInput(e.target.value)}
                  placeholder={`Paste Draft #1 here...\n---\nPaste Draft #2 here...\n---\nPaste Draft #3 here...`}
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent p-3 text-xs font-mono leading-relaxed"
                />
              </div>
            )}
          </div>

          {batchSummary && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5">
                  <div className="text-xs text-zinc-500 mb-1">Drafts Passed</div>
                  <div className="text-3xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
                    {batchSummary.passedDrafts}/{batchSummary.totalDrafts}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-1">
                    {batchSummary.passRate}% clean against compiled guardrails
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5">
                  <div className="text-xs text-zinc-500 mb-1">Flagged Violations</div>
                  <div
                    className={`text-3xl font-bold font-mono ${
                      batchSummary.failedDrafts > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {batchSummary.failedDrafts}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-1">
                    draft{batchSummary.failedDrafts === 1 ? '' : 's'} need revision before sending
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5">
                  <div className="text-xs text-zinc-500 mb-1 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                    PII Masked Locally
                  </div>
                  <div className="text-3xl font-bold font-mono">
                    {batchSummary.totalPiiRedacted}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-1">
                    item{batchSummary.totalPiiRedacted === 1 ? '' : 's'} scrubbed on-device
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
                <div className="px-4 py-3 border-b border-zinc-100 dark:border-zinc-900 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-xs font-semibold text-zinc-600 dark:text-zinc-400">
                      Per-Draft Guardrail Report ({batchSummary.results.length})
                    </h2>
                    {batchInputChangedSinceCheck && (
                      <span className="rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                        Input edited, click Check to refresh
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {batchSummary.failedDrafts > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleApplyOfflineFixes()}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white px-2.5 py-1 text-[11px] font-medium cursor-pointer"
                      >
                        <Wand2 className="w-3 h-3" />
                        {`Apply Rule Fixes (${batchSummary.failedDrafts})`}
                      </button>
                    )}
                    {batchSummary.failedDrafts > 0 && configuredLiveProvider && (
                      <button
                        type="button"
                        disabled={batchRewriting}
                        onClick={() => void handleAiRewriteFlagged()}
                        className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-50"
                      >
                        <Wand2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                        {batchRewriting
                          ? 'Rewriting...'
                          : `AI Rewrite (${MODE_LABELS[configuredLiveProvider]})`}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCopyCleanDrafts()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 px-2.5 py-1 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      {batchDraftsCopied ? 'Copied Drafts!' : 'Copy Clean Drafts'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyBatchReport()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 px-2.5 py-1 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      {batchCopied ? 'Copied!' : 'Copy Report'}
                    </button>
                  </div>
                </div>

                {batchActionNotice && (
                  <div className="px-4 py-2 border-b border-zinc-100 dark:border-zinc-900 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300">
                    {batchActionNotice}
                  </div>
                )}

                <div className="divide-y divide-zinc-100 dark:divide-zinc-900">
                  {batchSummary.results.map((item) => (
                    <div key={item.index} className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-mono font-semibold">
                            Draft #{item.index + 1}
                          </span>
                          {item.passed ? (
                            <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3 h-3" />
                              PASS
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold bg-rose-500/15 text-rose-600 dark:text-rose-400">
                              <XCircle className="w-3 h-3" />
                              FAIL ({item.violations.length}{' '}
                              {item.violations.length === 1 ? 'rule' : 'rules'})
                            </span>
                          )}
                          {item.redactedCount > 0 && (
                            <span className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                              <ShieldCheck className="w-3 h-3" />
                              {item.redactedCount} PII hidden
                            </span>
                          )}
                        </div>

                        {!item.passed && (
                          <button
                            type="button"
                            onClick={() => void handleApplyOfflineFixes(item.index)}
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-300 dark:border-zinc-700 px-2.5 py-1 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
                          >
                            <Wand2 className="w-3 h-3" />
                            Apply Rule Fix
                          </button>
                        )}
                      </div>

                      <p className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-3 text-xs text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap leading-relaxed">
                        {item.redactedDraft}
                      </p>

                      {appliedTraces[item.index] && (
                        <div className="rounded-md border border-[#0071e3]/30 bg-[#e8f1fc]/70 dark:bg-[#0071e3]/15 px-2.5 py-1.5 text-[11px] text-[#005bb5] dark:text-[#7cc0ff]">
                          {appliedTraces[item.index]}
                        </div>
                      )}

                      {item.violations.length > 0 ? (
                        <ul className="space-y-1 text-xs">
                          {item.violations.map((v, vi) => (
                            <li
                              key={`${v.caseId}-${vi}`}
                              className="rounded-md border border-rose-500/25 bg-rose-500/5 px-2.5 py-1.5 text-rose-700 dark:text-rose-300"
                            >
                              <span className="mr-1.5 rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                                {formatRuleTierLabel(v.tier, true)}
                              </span>
                              <strong className="font-mono">Case #{v.caseNumber}:</strong>{' '}
                              {v.reason}{' '}
                              <span className="text-zinc-500 dark:text-zinc-400">
                                ({v.ruleLabel})
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                          Clean against all guardrails in {activeDataset?.name}.
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {oneOffControlReport.totalControls > 0 && activeDataset && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs space-y-2 ${
                oneOffControlReport.allUntouched
                  ? 'border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-800 dark:text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  {oneOffControlReport.allUntouched ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                  )}
                  <span>
                    {oneOffControlReport.allUntouched
                      ? `Negative Controls: ${oneOffControlReport.untouchedCount}/${oneOffControlReport.totalControls} saved One-Off exception${oneOffControlReport.totalControls === 1 ? '' : 's'} left untouched by ${activeDataset.name} (no overfitting).`
                      : `Overfitting check: ${oneOffControlReport.flaggedCount}/${oneOffControlReport.totalControls} saved One-Off exception${oneOffControlReport.totalControls === 1 ? '' : 's'} triggered a rule in ${activeDataset.name}.`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowOneOffDetails((prev) => !prev)}
                  className="text-[11px] underline font-medium cursor-pointer shrink-0"
                >
                  {showOneOffDetails ? 'Hide details' : 'Inspect One-Offs'}
                </button>
              </div>
              {oneOffControlReport.violations.length > 0 && (
                <ul className="list-disc pl-6 space-y-0.5 text-[11px] opacity-90">
                  {oneOffControlReport.violations.map((v, idx) => (
                    <li key={`${v.captureId}-${idx}`}>
                      One-Off on <span className="font-mono">{v.sourceDomain}</span> flagged by
                      Case #{v.caseNumber}: {v.reason}
                    </li>
                  ))}
                </ul>
              )}
              {showOneOffDetails && (
                <div className="pt-2 border-t border-current/15 space-y-1.5">
                  {oneOffCaptures.map((cap) => {
                    const capViolations = oneOffControlReport.violations.filter(
                      (v) => v.captureId === cap.id,
                    );
                    return (
                      <div
                        key={cap.id}
                        className="rounded-lg bg-white/70 dark:bg-zinc-950/60 border border-current/15 p-2.5 text-[11px] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-zinc-600 dark:text-zinc-400">
                            {cap.sourceDomain}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              capViolations.length === 0
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/20 text-amber-800 dark:text-amber-200'
                            }`}
                          >
                            {capViolations.length === 0
                              ? 'PASS · Left Untouched'
                              : `FLAGGED (${capViolations.length})`}
                          </span>
                        </div>
                        <p className="text-zinc-700 dark:text-zinc-300">{cap.humanFinal}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
      {/* Config Panel */}
      <div className="rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] p-6 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] font-medium text-zinc-500 mb-1">Test Set</label>
              <select
                value={datasetId}
                onChange={(e) => setDatasetId(e.target.value)}
                className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs min-w-[220px]"
              >
                {datasets.length === 0 && <option value="">No test sets available</option>}
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.version}) · {d.cases.length} cases
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                How to Test
              </label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as EvalRunResult['mode'])}
                className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs"
              >
                <option value="offline_rubric">Quick Check (Offline, no AI key needed)</option>
                <option value="ollama">Local AI (Ollama on this computer)</option>
                <option value="openai">OpenAI API</option>
                <option value="anthropic">Anthropic API</option>
                <option value="gemini">Gemini API</option>
              </select>
            </div>

            {mode !== 'offline_rubric' && (
              <label
                title="Use the same AI model to score tone and valid paraphrases from 1 to 5 alongside exact phrase checks"
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={useLlmJudge}
                  onChange={(e) => setUseLlmJudge(e.target.checked)}
                />
                <Scale className="w-3.5 h-3.5 text-zinc-500" />
                <span>AI Grader (1-5)</span>
              </label>
            )}
          </div>

          <div className="flex items-center gap-2">
            {running && (
              <button
                type="button"
                onClick={handleCancelRun}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400 px-3 py-2 text-xs font-semibold hover:bg-rose-500/20 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            )}

            <button
              type="button"
              disabled={!activeDataset || activeDataset.cases.length === 0 || running || missingCloudKey}
              onClick={() => void handleRunEval()}
              className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-4 py-2 text-xs font-semibold transition cursor-pointer disabled:opacity-40"
            >
              <Play className="w-3.5 h-3.5" />
              {running
                ? `Testing (${progress?.completedCases ?? 0}/${progress?.totalCases ?? 0})...`
                : mode === 'offline_rubric'
                  ? 'Run Quick Check'
                  : 'Run Live Test'}
            </button>
          </div>
        </div>

        {/* Live Progress Bar */}
        {running && progress && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500">
              <span>
                Running {MODE_LABELS[mode]}
                {mode !== 'offline_rubric' && useLlmJudge ? ' + AI Grader' : ''}:{' '}
                {progress.completedCases} / {progress.totalCases} cases
              </span>
              <span>
                {Math.round((progress.completedCases / Math.max(progress.totalCases, 1)) * 100)}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
              <div
                className="h-full bg-zinc-900 dark:bg-zinc-100 transition-all duration-200"
                style={{
                  width: `${Math.round(
                    (progress.completedCases / Math.max(progress.totalCases, 1)) * 100,
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Mode-Specific Guide */}
        {mode === 'offline_rubric' ? (
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-3.5 space-y-3">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-start gap-2 text-xs text-zinc-600 dark:text-zinc-300 max-w-2xl">
                <Info className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
                <div>
                  <strong className="text-zinc-900 dark:text-zinc-100">
                    Offline Quick Check:
                  </strong>{' '}
                  Tests your saved pass/fail phrases instantly with no AI API key. It confirms your
                  rules catch the original bad AI replies and pass{' '}
                  {hasCustomOfflineDrafts
                    ? 'the custom replies you pasted below.'
                    : 'your approved replies (or paste any new AI reply below to test it).'}
                </div>
              </div>

              {activeDataset && activeDataset.cases.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCustomDraftsOpen((prev) => !prev)}
                  className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
                >
                  {customDraftsOpen ? 'Hide Custom Replies' : 'Test Your Own Replies'}
                </button>
              )}
            </div>

            {customDraftsOpen && activeDataset && (
              <div className="space-y-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                {activeDataset.cases.map((c, idx) => (
                  <div key={c.id} className="space-y-1">
                    <label className="block text-[11px] font-medium text-zinc-500">
                      Case #{idx + 1} reply to test (leave blank to use approved answer)
                    </label>
                    <textarea
                      rows={2}
                      value={offlineCandidateDrafts[c.id] ?? ''}
                      onChange={(e) =>
                        setOfflineCandidateDrafts((prev) => ({
                          ...prev,
                          [c.id]: e.target.value,
                        }))
                      }
                      placeholder={`Paste an AI reply for: "${c.inputContext.slice(0, 85)}..."`}
                      className="w-full rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-2 text-xs font-mono"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {missingCloudKey && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Add your <strong className="uppercase">{mode}</strong> API key in Settings before
                  running live tests.
                </span>
                <button
                  type="button"
                  onClick={onJumpToSettings}
                  className="rounded-md bg-amber-600 hover:bg-amber-500 text-white px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                >
                  Open Settings
                </button>
              </div>
            )}

            {mode === 'ollama' && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>Local Ollama setup:</strong> start Ollama with{' '}
                  <code className="font-mono">OLLAMA_ORIGINS=&quot;*&quot; ollama serve</code> to
                  connect to <code className="font-mono">{settings.byokKeys.ollamaEndpoint}</code>{' '}
                  ({activeProviderModel}).
                </span>
                <button
                  type="button"
                  onClick={onJumpToSettings}
                  className="underline font-medium cursor-pointer shrink-0"
                >
                  Configure in Settings
                </button>
              </div>
            )}

            {mode !== 'ollama' && !missingCloudKey && activeProviderModel && (
              <div className="flex items-center justify-between text-[11px] text-zinc-500">
                <span>
                  Using model:{' '}
                  <code className="font-mono text-zinc-700 dark:text-zinc-300">
                    {activeProviderModel}
                  </code>
                </span>
                <button
                  type="button"
                  onClick={onJumpToSettings}
                  className="underline hover:text-zinc-700 dark:hover:text-zinc-300 cursor-pointer"
                >
                  Change in Settings
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  Old Prompt (Before)
                </label>
                <textarea
                  rows={4}
                  value={baselinePrompt}
                  onChange={(e) => setBaselinePrompt(e.target.value)}
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent p-3 text-xs font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    New Prompt (After)
                  </label>
                  <button
                    type="button"
                    onClick={handleInjectSopRules}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-700 dark:text-zinc-300 hover:underline cursor-pointer"
                  >
                    <FileText className="w-3 h-3" />
                    Paste Generated Rules
                  </button>
                </div>
                <textarea
                  rows={4}
                  value={candidatePrompt}
                  onChange={(e) => setCandidatePrompt(e.target.value)}
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent p-3 text-xs font-mono"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Previous Runs Switcher + Comparison */}
      {evalRuns.length > 0 && (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-zinc-600 dark:text-zinc-400 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" />
              Test History ({evalRuns.length})
            </h2>

            {evalRuns.length >= 2 && (
              <div className="flex items-center gap-2 text-xs">
                <GitCompareArrows className="w-3.5 h-3.5 text-zinc-400" />
                <span className="text-[11px] text-zinc-500">Compare with:</span>
                <select
                  aria-label="Compare against previous run"
                  value={compareRunId}
                  onChange={(e) => setCompareRunId(e.target.value)}
                  className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2 py-1 text-[11px]"
                >
                  <option value="none">None</option>
                  {evalRuns
                    .filter((r) => r.id !== activeRun?.id)
                    .map((r) => {
                      const runNumber = evalRuns.length - evalRuns.findIndex((x) => x.id === r.id);
                      return (
                        <option key={r.id} value={r.id}>
                          Run #{runNumber} ({MODE_LABELS[r.mode]} · {r.candidatePassRate}% pass)
                        </option>
                      );
                    })}
                </select>
              </div>
            )}
          </div>

          <div className="flex gap-2 overflow-x-auto pb-1">
            {evalRuns.map((run, i) => {
              const dsName = datasets.find((d) => d.id === run.datasetId)?.name || 'Test Set';
              const isSelected = run.id === activeRun?.id;
              return (
                <div
                  key={run.id}
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs shrink-0 transition ${
                    isSelected
                      ? 'border-zinc-900 dark:border-zinc-100 bg-zinc-50 dark:bg-zinc-900'
                      : 'border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-900/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedRunId(run.id)}
                    className="text-left cursor-pointer rounded"
                  >
                    <div className="font-semibold flex items-center gap-1.5">
                      <span className="font-mono text-[11px] text-zinc-500">
                        #{evalRuns.length - i}
                      </span>
                      <span>
                        {dsName} ({run.datasetVersion})
                      </span>
                      <span
                        className={`font-mono ${
                          run.delta >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {run.delta >= 0 ? `+${run.delta}%` : `${run.delta}%`}
                      </span>
                    </div>
                    <div className="text-[10px] text-zinc-500 dark:text-zinc-400 font-mono">
                      {`${MODE_LABELS[run.mode]}${run.useLlmJudge ? ' + AI Grader' : ''} · ${
                        run.baselinePassRate
                      }% -> ${run.candidatePassRate}% · ${formatRelativeTime(run.createdAt)}`}
                    </div>
                  </button>
                  <button
                    type="button"
                    title="Delete run"
                    onClick={() => void handleDeleteRun(run.id)}
                    className="text-zinc-400 hover:text-rose-500 p-1 rounded cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>

          {comparisonStats && comparedRun && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-900 text-xs">
              <span className="text-zinc-500">Changes vs. compared run:</span>
              <span className="rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 font-mono font-medium">
                +{comparisonStats.fixedCount} Fixed (FAIL → PASS)
              </span>
              <span className="rounded-md bg-rose-500/15 text-rose-700 dark:text-rose-300 px-2 py-0.5 font-mono font-medium">
                {comparisonStats.regressedCount} Model Regressions (PASS → FAIL)
              </span>
              {comparisonStats.ruleEditedCount > 0 && (
                <span
                  title="These cases had their pinned rule version or rubric edited between runs, so outcome changes reflect rule edits rather than model drift."
                  className="rounded-md bg-amber-500/15 text-amber-800 dark:text-amber-300 px-2 py-0.5 font-mono font-medium"
                >
                  {comparisonStats.ruleEditedCount} Rule Edited (not model drift)
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Results Scorecard */}
      {!activeRun ? (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-10 text-center space-y-3">
          <p className="text-xs text-zinc-500">
            {datasets.length === 0
              ? 'No test sets yet. Load the 5-ticket sample workspace below to try testing immediately.'
              : `Pick a test set above and click ${
                  mode === 'offline_rubric' ? 'Run Quick Check' : 'Run Live Test'
                } to see your pass-rate scorecard.`}
          </p>
          {datasets.length === 0 && (
            <button
              type="button"
              disabled={seeding}
              onClick={() => void handleSeedSample()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <DatabaseZap className="w-4 h-4" />
              Load Sample Dataset (5 cases)
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Top KPI Scorecard */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5">
              <div className="text-xs text-zinc-500 mb-1">Before · {activeRun.baselineLabel}</div>
              <div className="text-3xl font-bold font-mono text-rose-600 dark:text-rose-400">
                {activeRun.baselinePassRate}%
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">
                {activeRun.baselineResults.filter((r) => r.passed).length}/
                {activeRun.baselineResults.length} cases passed
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5">
              <div className="text-xs text-zinc-500 mb-1">After · {activeRun.candidateLabel}</div>
              <div className="text-3xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
                {activeRun.candidatePassRate}%
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">
                {activeRun.candidateResults.filter((r) => r.passed).length}/
                {activeRun.candidateResults.length} cases passed
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 flex flex-col justify-between">
              <div className="text-xs text-zinc-500 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" />
                Improvement
              </div>
              <div
                className={`text-3xl font-bold font-mono ${
                  activeRun.delta >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {activeRun.delta >= 0 ? `+${activeRun.delta}%` : `${activeRun.delta}%`}
              </div>
              <div className="text-[11px] text-zinc-500">
                {MODE_LABELS[activeRun.mode]}
                {activeRun.useLlmJudge ? ' + AI Grader' : ''} · {activeRun.datasetVersion}
                {activeRun.aborted ? ' (Stopped)' : ''}
              </div>
            </div>
          </div>

          {oneOffControlReport.totalControls > 0 && activeDataset && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs space-y-2 ${
                oneOffControlReport.allUntouched
                  ? 'border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-800 dark:text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  {oneOffControlReport.allUntouched ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                  )}
                  <span>
                    {oneOffControlReport.allUntouched
                      ? `Negative Controls: ${oneOffControlReport.untouchedCount}/${oneOffControlReport.totalControls} saved One-Off exception${oneOffControlReport.totalControls === 1 ? '' : 's'} left untouched by ${activeDataset.name} (no overfitting).`
                      : `Overfitting check: ${oneOffControlReport.flaggedCount}/${oneOffControlReport.totalControls} saved One-Off exception${oneOffControlReport.totalControls === 1 ? '' : 's'} triggered a rule in ${activeDataset.name}.`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowOneOffDetails((prev) => !prev)}
                  className="text-[11px] underline font-medium cursor-pointer shrink-0"
                >
                  {showOneOffDetails ? 'Hide details' : 'Inspect One-Offs'}
                </button>
              </div>
              {oneOffControlReport.violations.length > 0 && (
                <ul className="list-disc pl-6 space-y-0.5 text-[11px] opacity-90">
                  {oneOffControlReport.violations.map((v, idx) => (
                    <li key={`${v.captureId}-${idx}`}>
                      One-Off on <span className="font-mono">{v.sourceDomain}</span> flagged by
                      Case #{v.caseNumber}: {v.reason}
                    </li>
                  ))}
                </ul>
              )}
              {showOneOffDetails && (
                <div className="pt-2 border-t border-current/15 space-y-1.5">
                  {oneOffCaptures.map((cap) => {
                    const capViolations = oneOffControlReport.violations.filter(
                      (v) => v.captureId === cap.id,
                    );
                    return (
                      <div
                        key={cap.id}
                        className="rounded-lg bg-white/70 dark:bg-zinc-950/60 border border-current/15 p-2.5 text-[11px] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-zinc-600 dark:text-zinc-400">
                            {cap.sourceDomain}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              capViolations.length === 0
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/20 text-amber-800 dark:text-amber-200'
                            }`}
                          >
                            {capViolations.length === 0
                              ? 'PASS · Left Untouched'
                              : `FLAGGED (${capViolations.length})`}
                          </span>
                        </div>
                        <p className="text-zinc-700 dark:text-zinc-300">{cap.humanFinal}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Per-Case Breakdown */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 divide-y divide-zinc-100 dark:divide-zinc-900">
            {activeRun.candidateResults.map((candRes, idx) => {
              const baseRes = activeRun.baselineResults[idx];
              const isOpen = expandedCaseId === candRes.caseId;
              const transition = comparisonStats?.transitions.get(candRes.caseId);

              return (
                <div key={candRes.caseId} className="p-4">
                  <button
                    type="button"
                    onClick={() => setExpandedCaseId(isOpen ? null : candRes.caseId)}
                    className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 flex-wrap">
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-zinc-400" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-zinc-400" />
                      )}
                      <span className="text-xs font-mono font-semibold">Case #{idx + 1}</span>
                      <span
                        title={
                          candRes.ruleHash
                            ? `Pinned rule hash: ${candRes.ruleHash}`
                            : 'Pinned rule version'
                        }
                        className="rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-mono text-zinc-600 dark:text-zinc-400"
                      >
                        {`Rule v${candRes.ruleVersion ?? 1}`}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          baseRes?.passed
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        Before: {baseRes?.passed ? 'PASS' : 'FAIL'} ({baseRes?.score ?? 0}%)
                      </span>
                      <span className="text-zinc-400 text-xs">→</span>
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          candRes.passed
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        After: {candRes.passed ? 'PASS' : 'FAIL'} ({candRes.score}%)
                      </span>

                      {typeof candRes.llmJudgeScore === 'number' && (
                        <span className="rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-2 py-0.5 text-[11px] font-mono">
                          AI Grade: {candRes.llmJudgeScore}/5
                        </span>
                      )}

                      {transition?.kind === 'fixed' && (
                        <span className="rounded bg-emerald-600 text-white px-2 py-0.5 text-[10px] font-semibold">
                          Fixed
                        </span>
                      )}
                      {transition?.kind === 'regressed' && (
                        <span className="rounded bg-rose-600 text-white px-2 py-0.5 text-[10px] font-semibold">
                          Regressed
                        </span>
                      )}
                      {transition?.kind === 'rule_edited' && (
                        <span
                          title={`Rule version changed from v${transition.prevRuleVersion} to v${transition.currRuleVersion} since the compared run.`}
                          className="rounded bg-amber-600 text-white px-2 py-0.5 text-[10px] font-semibold"
                        >
                          {`Rule Edited (v${transition.prevRuleVersion} -> v${transition.currRuleVersion})`}
                        </span>
                      )}
                    </div>

                    {candRes.error ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {candRes.error}
                      </span>
                    ) : (
                      <span className="text-[11px] text-zinc-400 hidden sm:inline">
                        {isOpen ? 'Hide details' : 'Show details'}
                      </span>
                    )}
                  </button>

                  {isOpen && (
                    <div className="mt-3 pt-3 border-t border-zinc-100 dark:border-zinc-900 space-y-3 text-xs">
                      {transition?.kind === 'rule_edited' && (
                        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-950 dark:text-amber-200">
                          {`Rule changed between runs (v${transition.prevRuleVersion}${
                            transition.prevRuleHash ? ` ${transition.prevRuleHash}` : ''
                          } -> v${transition.currRuleVersion}${
                            transition.currRuleHash ? ` ${transition.currRuleHash}` : ''
                          }). Pass/fail difference reflects the updated rule rather than model drift.`}
                        </div>
                      )}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div
                        className={`rounded-lg border p-3 space-y-2 ${
                          baseRes?.passed
                            ? 'border-emerald-500/25 bg-emerald-500/5'
                            : 'border-rose-500/25 bg-rose-500/5'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span
                            className={`font-semibold ${
                              baseRes?.passed
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            Before Output ({baseRes?.passed ? 'PASS' : 'FAIL'})
                          </span>
                          {typeof baseRes?.llmJudgeScore === 'number' && (
                            <span className="font-mono text-[11px] text-zinc-500">
                              AI Grade: {baseRes.llmJudgeScore}/5
                            </span>
                          )}
                        </div>
                        <p className="text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
                          {baseRes?.candidateOutput || '(No output)'}
                        </p>
                        {baseRes?.llmJudgeRationale && (
                          <p className="text-[11px] italic text-zinc-600 dark:text-zinc-400">
                            Grader note: {baseRes.llmJudgeRationale}
                          </p>
                        )}
                        {baseRes && baseRes.failedChecks.length > 0 && (
                          <ul className="list-disc pl-4 text-[11px] text-rose-600 dark:text-rose-400 space-y-0.5">
                            {baseRes.failedChecks.map((fc, i) => (
                              <li key={i}>{fc}</li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div
                        className={`rounded-lg border p-3 space-y-2 ${
                          candRes.passed
                            ? 'border-emerald-500/25 bg-emerald-500/5'
                            : 'border-rose-500/25 bg-rose-500/5'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span
                            className={`font-semibold ${
                              candRes.passed
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            After Output ({candRes.passed ? 'PASS' : 'FAIL'})
                          </span>
                          {typeof candRes.llmJudgeScore === 'number' && (
                            <span className="font-mono text-[11px] text-zinc-500">
                              AI Grade: {candRes.llmJudgeScore}/5
                            </span>
                          )}
                        </div>
                        <p className="text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
                          {candRes.candidateOutput || '(No output)'}
                        </p>
                        {candRes.llmJudgeRationale && (
                          <p className="text-[11px] italic text-zinc-600 dark:text-zinc-400">
                            Grader note: {candRes.llmJudgeRationale}
                          </p>
                        )}
                        {candRes.failedChecks.length > 0 && (
                          <ul className="list-disc pl-4 text-[11px] text-rose-600 dark:text-rose-400 space-y-0.5">
                            {candRes.failedChecks.map((fc, i) => (
                              <li key={i}>{fc}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
        </div>
      )}
    </div>
  );
}
