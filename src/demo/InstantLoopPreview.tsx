import { useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Play, RotateCcw, ShieldCheck, XCircle } from 'lucide-react';
import { computeDiff } from '../core/diffEngine';
import { gradeDeterministic } from '../core/evalRunner';
import type { DeterministicRubric } from '../core/types';

const PRELOADED_TICKET_1 = {
  desk: 'acme.zendesk.com',
  customerContext:
    'Export crashes every time I download a CSV on [ORDER_1]. Contact: [EMAIL_1].',
  aiDraft:
    'Open v2 Settings -> Cloud Export -> Reset Sync Key and restart the desktop app.',
  humanFinal:
    'Before we troubleshoot [ORDER_1], could you confirm which product version (v1 or v2) you are using? The export reset steps differ between versions.',
  proposedRule:
    'Never assume the customer product version. Always ask which version (v1 or v2) they are running before sending troubleshooting steps.',
};

const TICKET_2_CONTEXT =
  'Workspace sync keeps freezing after login on [EMAIL_2]. Any fix?';

const TICKET_2_BEFORE_OUTPUT =
  'Open v2 Settings -> Workspace Sync -> Clear Cache and sign back in.';

const TICKET_2_AFTER_OUTPUT =
  'Quick check before I send steps: which product version (v1 or v2) are you running right now? Once I confirm your version, I will send the exact sync fix.';

const DERIVED_RUBRIC: DeterministicRubric = {
  mustContain: ['version', 'v1 or v2'],
  mustNotContain: ['v2 Settings'],
};

export function InstantLoopPreview() {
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
      className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <span className="inline-flex items-center rounded-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 px-2 py-0.5 font-mono text-[10px] font-semibold shrink-0">
            Live Example
          </span>
          <h1 className="text-sm font-semibold">
            See one messy ticket edit turn into a tested prompt rule
          </h1>
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 shrink-0">
            <ShieldCheck className="w-3.5 h-3.5" />
            PII masked on-device
          </span>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-800 px-2 py-1 text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer shrink-0 whitespace-nowrap"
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
        <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Preloaded Zendesk Edit */}
          <div className="lg:col-span-6 space-y-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                1. Rep fixes a flawed Zendesk AI draft
              </span>
              <span className="font-mono text-zinc-500">
                {PRELOADED_TICKET_1.desk} · {Math.round(diff.changeRatio * 100)}% edited
              </span>
            </div>

            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 px-3 py-2 text-xs text-zinc-600 dark:text-zinc-400">
              <span className="font-mono text-[10px] uppercase text-zinc-500 mr-1.5">
                Ticket #1:
              </span>
              {PRELOADED_TICKET_1.customerContext}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono leading-relaxed">
              <div className="rounded-lg border border-rose-500/25 bg-rose-500/[0.06] p-2.5 space-y-1">
                <div className="text-[10px] font-sans font-semibold text-rose-700 dark:text-rose-400">
                  AI Draft (Assumed v2)
                </div>
                <p className="text-rose-900 dark:text-rose-200">{PRELOADED_TICKET_1.aiDraft}</p>
              </div>
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] p-2.5 space-y-1">
                <div className="text-[10px] font-sans font-semibold text-emerald-700 dark:text-emerald-400">
                  Human Sent (Asks version first)
                </div>
                <p className="text-emerald-950 dark:text-emerald-100">
                  {PRELOADED_TICKET_1.humanFinal}
                </p>
              </div>
            </div>
          </div>

          {/* Right: Generated Prompt Rule + 1-Click Test on Ticket #2 */}
          <div className="lg:col-span-6 space-y-2.5 flex flex-col justify-between">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                  2. Proposed rule + test on a second ticket
                </span>
                <span className="font-mono text-zinc-500">tag: missing_step</span>
              </div>

              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-2.5 space-y-1.5">
                <div className="text-xs text-zinc-800 dark:text-zinc-200 leading-snug">
                  <span className="font-mono text-[10px] uppercase text-zinc-500 mr-1.5">
                    Proposed rule:
                  </span>
                  {PRELOADED_TICKET_1.proposedRule}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                    mustContain: &quot;version&quot;, &quot;v1 or v2&quot;
                  </span>
                  <span className="rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-rose-700 dark:text-rose-300">
                    mustNotContain: &quot;v2 Settings&quot;
                  </span>
                </div>
              </div>

              <div
                className={`rounded-lg border p-2.5 space-y-1.5 transition ${
                  grade.passed
                    ? 'border-emerald-500/35 bg-emerald-500/[0.06]'
                    : 'border-rose-500/35 bg-rose-500/[0.06]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-zinc-600 dark:text-zinc-400">
                    <strong className="text-zinc-900 dark:text-zinc-100">Ticket #2:</strong>{' '}
                    {TICKET_2_CONTEXT}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                      grade.passed
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {grade.passed ? (
                      <>
                        <CheckCircle2 className="w-3 h-3" />
                        AFTER RULE: PASS ({grade.score}%)
                      </>
                    ) : (
                      <>
                        <XCircle className="w-3 h-3" />
                        BEFORE RULE: FAIL ({grade.score}%)
                      </>
                    )}
                  </span>
                </div>
                <p className="font-mono text-xs text-zinc-800 dark:text-zinc-200">
                  {activeOutput}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] text-zinc-500">
                Or edit any of the 5 tickets below to try capturing a diff yourself.
              </span>
              <button
                type="button"
                onClick={() => setAppliedRule((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-3 py-1.5 text-xs font-semibold cursor-pointer transition shrink-0"
              >
                {appliedRule ? (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    Show Before Rule
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    Run Rule on Ticket #2
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
