import { useMemo, useState } from 'react';
import {
  ArrowDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Play,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { computeDiff } from '../core/diffEngine';
import { gradeDeterministic } from '../core/evalRunner';
import type { DeterministicRubric } from '../core/types';

const PRELOADED_TICKET_1 = {
  desk: 'harborroast.zendesk.com',
  customerContext: 'Export crashes every time I download a CSV on [ORDER_1]. Contact: [EMAIL_1].',
  aiDraft: 'Open v2 Settings -> Cloud Export -> Reset Sync Key and restart the desktop app.',
  humanFinal:
    'Before we troubleshoot [ORDER_1], could you confirm which product version (v1 or v2) you are using? The export reset steps differ between versions.',
  proposedRule:
    'Never assume the customer product version. Always ask which version (v1 or v2) they are running before sending troubleshooting steps.',
};

const TICKET_2_CONTEXT = 'Workspace sync keeps freezing after login on [EMAIL_2]. Any fix?';

const TICKET_2_BEFORE_OUTPUT =
  'Open v2 Settings -> Workspace Sync -> Clear Cache and sign back in.';

const TICKET_2_AFTER_OUTPUT =
  'Quick check before I send steps: which product version (v1 or v2) are you running right now? Once I confirm your version, I will send the exact sync fix.';

const DERIVED_RUBRIC: DeterministicRubric = {
  mustContain: ['version', 'v1 or v2'],
  mustNotContain: ['v2 Settings'],
};

interface InstantLoopPreviewProps {
  onFixSampleReply?: () => void;
}

export function InstantLoopPreview({ onFixSampleReply }: InstantLoopPreviewProps) {
  const [appliedRule, setAppliedRule] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const diff = useMemo(
    () => computeDiff(PRELOADED_TICKET_1.aiDraft, PRELOADED_TICKET_1.humanFinal),
    [],
  );

  const activeOutput = appliedRule ? TICKET_2_AFTER_OUTPUT : TICKET_2_BEFORE_OUTPUT;
  const grade = useMemo(
    () => gradeDeterministic(activeOutput, TICKET_2_AFTER_OUTPUT, DERIVED_RUBRIC),
    [activeOutput],
  );

  return (
    <section
      aria-label="Preloaded ticket to rule example"
      className="rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] overflow-hidden"
    >
      <div className="px-5 py-3.5 border-b border-[#e5e5ea] dark:border-zinc-800 bg-[#fbfbfd] dark:bg-zinc-900/60 flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <span className="inline-flex items-center rounded bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 px-2 py-0.5 text-[11px] font-semibold shrink-0">
            Live Example
          </span>
          <h1 className="text-[15px] font-semibold tracking-tight">
            See one messy ticket edit turn into a tested prompt rule
          </h1>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
            <ShieldCheck className="w-3.5 h-3.5" />
            PII masked on-device
          </span>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 px-2.5 py-1 text-xs text-stone-600 dark:text-stone-400 hover:text-stone-950 dark:hover:text-stone-100 cursor-pointer shrink-0 whitespace-nowrap transition"
        >
          {collapsed ? (
            <>
              Show example <ChevronDown className="w-3.5 h-3.5" />
            </>
          ) : (
            <>
              Hide <ChevronUp className="w-3.5 h-3.5" />
            </>
          )}
        </button>
      </div>

      {!collapsed && (
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-stone-200 dark:divide-stone-800">
          {/* Left: Preloaded Zendesk Edit */}
          <div className="lg:col-span-6 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
              <span className="font-semibold text-stone-800 dark:text-stone-200">
                1. Rep fixes a flawed Zendesk draft
              </span>
              <span className="font-mono text-stone-500 dark:text-zinc-400 whitespace-nowrap">
                {`${PRELOADED_TICKET_1.desk} · ${Math.round(diff.changeRatio * 100)}% rewritten`}
              </span>
            </div>

            <div className="rounded-md bg-[#f5f5f7] dark:bg-zinc-900/60 border border-[#e5e5ea] dark:border-zinc-800 px-3.5 py-2.5 text-[13.5px] text-stone-700 dark:text-stone-300 leading-relaxed">
              <span className="font-mono text-[11px] uppercase tracking-wider text-stone-500 mr-2">
                Ticket #1
              </span>
              {PRELOADED_TICKET_1.customerContext}
            </div>

            <div className="rounded-md border border-stone-200 dark:border-stone-800 overflow-hidden text-[13.5px] leading-relaxed">
              <div className="border-b border-rose-200 dark:border-rose-500/20 bg-rose-50 dark:bg-rose-500/[0.07] px-3.5 py-3 space-y-1">
                <div className="text-[11px] font-semibold text-rose-800 dark:text-rose-300">
                  - AI Draft (Assumed v2)
                </div>
                <p className="text-rose-950 dark:text-rose-100">{PRELOADED_TICKET_1.aiDraft}</p>
              </div>
              <div className="bg-emerald-50 dark:bg-emerald-500/[0.07] px-3.5 py-3 space-y-1">
                <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                  + Human Sent (Asks version first)
                </div>
                <p className="text-emerald-950 dark:text-emerald-100">
                  {PRELOADED_TICKET_1.humanFinal}
                </p>
              </div>
            </div>
          </div>

          {/* Right: Generated Prompt Rule + 1-Click Test on Ticket #2 */}
          <div className="lg:col-span-6 p-6 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-stone-800 dark:text-stone-200">
                  2. Proposed rule + test on Ticket #2
                </span>
                <span className="text-[11px] font-medium text-stone-500 dark:text-zinc-400">
                  Missing step
                </span>
              </div>

              <div className="border-l-2 border-[#0071e3] bg-[#f5f5f7] dark:bg-zinc-900/60 px-4 py-3 space-y-2.5">
                <p className="text-[13.5px] text-stone-900 dark:text-stone-100 leading-relaxed">
                  {PRELOADED_TICKET_1.proposedRule}
                </p>
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-stone-500 dark:text-zinc-400">
                    Auto-checks for future AI replies:
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                    <span className="rounded border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 text-emerald-800 dark:text-emerald-300">
                      Must ask: &quot;version&quot;, &quot;v1 or v2&quot;
                    </span>
                    <span className="rounded border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-2 py-0.5 text-rose-800 dark:text-rose-300">
                      Must not say: &quot;v2 Settings&quot;
                    </span>
                  </div>
                </div>
              </div>

              <div
                className={`rounded-md border p-3.5 space-y-2 transition ${
                  grade.passed
                    ? 'border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/[0.08]'
                    : 'border-rose-300 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/[0.08]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-stone-600 dark:text-stone-400">
                    <strong className="text-stone-900 dark:text-stone-100">Ticket #2:</strong>{' '}
                    {TICKET_2_CONTEXT}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] font-semibold whitespace-nowrap ${
                      grade.passed
                        ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300'
                        : 'bg-rose-100 dark:bg-rose-500/20 text-rose-800 dark:text-rose-300'
                    }`}
                  >
                    {grade.passed ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {`AFTER RULE: PASS (${grade.score}%)`}
                      </>
                    ) : (
                      <>
                        <XCircle className="w-3.5 h-3.5" />
                        {`BEFORE RULE: FAIL (${grade.score}%)`}
                      </>
                    )}
                  </span>
                </div>
                <div
                  className={`text-xs font-medium ${
                    grade.passed
                      ? 'text-emerald-800 dark:text-emerald-300'
                      : 'text-rose-800 dark:text-rose-300'
                  }`}
                >
                  {grade.passed
                    ? 'Why it passed: Reply asks for the version before giving steps.'
                    : 'Why it failed: Jumps straight to v2 steps without asking the product version.'}
                </div>
                <p className="text-[13.5px] text-stone-900 dark:text-stone-100 leading-relaxed">
                  {activeOutput}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              {appliedRule ? (
                <>
                  <button
                    type="button"
                    onClick={() => setAppliedRule(false)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#d2d2d7] dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800 px-3 py-2 text-xs font-medium cursor-pointer transition shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Show Before Rule
                  </button>
                  <button
                    type="button"
                    onClick={onFixSampleReply}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white px-4 py-2 text-xs font-medium cursor-pointer transition shrink-0"
                  >
                    Fix a sample reply yourself
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </>
              ) : (
                <>
                  <span className="text-xs text-stone-500 dark:text-zinc-400">
                    Click to test the new rule on Ticket #2, or scroll down to edit a reply.
                  </span>
                  <button
                    type="button"
                    onClick={() => setAppliedRule(true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white px-3.5 py-2 text-xs font-medium cursor-pointer transition shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Run Rule on Ticket #2
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
