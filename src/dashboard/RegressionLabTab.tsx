import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Play,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { runEvalSuite } from '../core/evalRunner';
import { exportSopRulesMarkdown } from '../core/exporters';
import { saveEvalRun } from '../core/storage';
import type {
  CapturedDiff,
  EvalDataset,
  EvalRunResult,
  WorkspaceSettings,
} from '../core/types';

interface RegressionLabTabProps {
  datasets: EvalDataset[];
  captures: CapturedDiff[];
  evalRuns: EvalRunResult[];
  settings: WorkspaceSettings;
  onRefresh: () => Promise<void>;
}

export function RegressionLabTab({
  datasets,
  captures,
  evalRuns,
  settings,
  onRefresh,
}: RegressionLabTabProps) {
  const [datasetId, setDatasetId] = useState<string>('');
  const [mode, setMode] = useState<EvalRunResult['mode']>('offline_rubric');
  const [baselinePrompt, setBaselinePrompt] = useState(
    'You are a polite customer support assistant. Answer concisely based on standard policies.',
  );
  const [candidatePrompt, setCandidatePrompt] = useState(
    'You are a customer support assistant. Follow our updated 30-day return policy, avoid robotic refusals, and include concrete resolution timelines.',
  );
  const [running, setRunning] = useState(false);
  const [activeRun, setActiveRun] = useState<EvalRunResult | null>(null);
  const [expandedCaseId, setExpandedCaseId] = useState<string | null>(null);

  useEffect(() => {
    if (datasets.length > 0 && (!datasetId || !datasets.some((d) => d.id === datasetId))) {
      setDatasetId(datasets[0].id);
    }
  }, [datasets, datasetId]);

  useEffect(() => {
    if (!activeRun && evalRuns.length > 0) {
      setActiveRun(evalRuns[0]);
    }
  }, [evalRuns, activeRun]);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === datasetId) ?? null,
    [datasets, datasetId],
  );

  async function handleRunEval(): Promise<void> {
    if (!activeDataset || activeDataset.cases.length === 0 || running) return;
    setRunning(true);
    try {
      const result = await runEvalSuite(activeDataset, {
        mode,
        baselineSystemPrompt: baselinePrompt,
        candidateSystemPrompt: candidatePrompt,
        byok: settings.byokKeys,
      });
      await saveEvalRun(result);
      setActiveRun(result);
      await onRefresh();
    } finally {
      setRunning(false);
    }
  }

  function handleInjectSopRules(): void {
    const sop = exportSopRulesMarkdown(captures);
    setCandidatePrompt(sop);
  }

  return (
    <div className="space-y-6">
      {/* Config Panel */}
      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                Eval Dataset
              </label>
              <select
                value={datasetId}
                onChange={(e) => setDatasetId(e.target.value)}
                className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs min-w-[220px]"
              >
                {datasets.length === 0 && <option value="">No datasets available</option>}
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.version}) — {d.cases.length} cases
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                Runner Mode
              </label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as EvalRunResult['mode'])}
                className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs"
              >
                <option value="offline_rubric">Offline Rubric Simulator ($0 / Zero Network)</option>
                <option value="ollama">Local Ollama ($0 / localhost:11434)</option>
                <option value="openai">BYOK OpenAI</option>
                <option value="anthropic">BYOK Anthropic</option>
                <option value="gemini">BYOK Gemini</option>
              </select>
            </div>
          </div>

          <button
            type="button"
            disabled={!activeDataset || activeDataset.cases.length === 0 || running}
            onClick={() => void handleRunEval()}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-40"
          >
            <Play className="w-3.5 h-3.5" />
            {running ? 'Running Eval...' : 'Run Eval'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Baseline System Prompt (Before)
            </label>
            <textarea
              rows={4}
              value={baselinePrompt}
              onChange={(e) => setBaselinePrompt(e.target.value)}
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent p-3 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-zinc-400"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Candidate System Prompt (After SOP Rules)
              </label>
              <button
                type="button"
                onClick={handleInjectSopRules}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                <Sparkles className="w-3 h-3" />
                Insert Compiled SOP Rules
              </button>
            </div>
            <textarea
              rows={4}
              value={candidatePrompt}
              onChange={(e) => setCandidatePrompt(e.target.value)}
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent p-3 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-zinc-400"
            />
          </div>
        </div>
      </div>

      {/* Scorecard Results */}
      {!activeRun ? (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-10 text-center text-xs text-zinc-500">
          Select an approved dataset and click <strong>Run Eval</strong> to compare Baseline vs.
          Candidate pass rates.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Top KPI Scorecard */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5">
              <div className="text-xs text-zinc-500 mb-1">{activeRun.baselineLabel}</div>
              <div className="text-3xl font-bold font-mono text-rose-600 dark:text-rose-400">
                {activeRun.baselinePassRate}%
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">
                {activeRun.baselineResults.filter((r) => r.passed).length}/
                {activeRun.baselineResults.length} cases passed
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5">
              <div className="text-xs text-zinc-500 mb-1">{activeRun.candidateLabel}</div>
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
                Regression Delta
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
                Mode: <span className="font-mono">{activeRun.mode}</span> •{' '}
                {activeRun.datasetVersion}
              </div>
            </div>
          </div>

          {/* Per-Case Breakdown */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 divide-y divide-zinc-100 dark:divide-zinc-900">
            {activeRun.candidateResults.map((candRes, idx) => {
              const baseRes = activeRun.baselineResults[idx];
              const isOpen = expandedCaseId === candRes.caseId;
              return (
                <div key={candRes.caseId} className="p-4">
                  <button
                    type="button"
                    onClick={() => setExpandedCaseId(isOpen ? null : candRes.caseId)}
                    className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 text-zinc-400" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-zinc-400" />
                      )}
                      <span className="text-xs font-mono font-semibold">Case #{idx + 1}</span>
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          baseRes?.passed
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        Baseline: {baseRes?.passed ? 'PASS' : 'FAIL'} ({baseRes?.score ?? 0}%)
                      </span>
                      <span className="text-zinc-400 text-xs">→</span>
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          candRes.passed
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        Candidate: {candRes.passed ? 'PASS' : 'FAIL'} ({candRes.score}%)
                      </span>
                    </div>

                    {candRes.error && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {candRes.error}
                      </span>
                    )}
                  </button>

                  {isOpen && (
                    <div className="mt-3 pt-3 border-t border-zinc-100 dark:border-zinc-900 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-3 space-y-2">
                        <div className="font-semibold text-rose-600 dark:text-rose-400">
                          Baseline Output
                        </div>
                        <p className="text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
                          {baseRes?.candidateOutput || '(No output)'}
                        </p>
                        {baseRes && baseRes.failedChecks.length > 0 && (
                          <ul className="list-disc pl-4 text-[11px] text-rose-600 dark:text-rose-400 space-y-0.5">
                            {baseRes.failedChecks.map((fc, i) => (
                              <li key={i}>{fc}</li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 space-y-2">
                        <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                          Candidate Output
                        </div>
                        <p className="text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
                          {candRes.candidateOutput || '(No output)'}
                        </p>
                        {candRes.failedChecks.length > 0 && (
                          <ul className="list-disc pl-4 text-[11px] text-rose-600 dark:text-rose-400 space-y-0.5">
                            {candRes.failedChecks.map((fc, i) => (
                              <li key={i}>{fc}</li>
                            ))}
                          </ul>
                        )}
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
  );
}
