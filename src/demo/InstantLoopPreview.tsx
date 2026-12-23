import { useMemo, useState } from 'react';
import {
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
  desk: 'acme.zendesk.com',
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
      className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#101114] overflow-hidden shadow-xs"
    >
      <div className="px-6 py-4 border-b border-zinc-200/80 dark:border-white/[0.07] flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <span className="inline-flex items-center rounded-full bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 px-2.5 py-0.5 text-[11px] font-semibold shrink-0">
            Live Example
          </span>
          <h1 className="text-[15px] font-semibold tracking-tight">
            See one messy ticket edit turn into a tested prompt rule
          </h1>
          <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400 shrink-0">
            <ShieldCheck className="w-3.5 h-3.5" />
            PII masked on-device
          </span>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-full border border-zinc-200 dark:border-white/[0.1] px-3 py-1 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer shrink-0 whitespace-nowrap transition"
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
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200/80 dark:divide-white/[0.07]">
          {/* Left: Preloaded Zendesk Edit */}
          <div className="lg:col-span-6 p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                1. Rep fixes a flawed Zendesk draft
              </span>
              <span className="font-mono text-zinc-500">
                {PRELOADED_TICKET_1.desk} · {Math.round(diff.changeRatio * 100)}% edited
              </span>
            </div>

            <div className="rounded-xl bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.06] px-4 py-3 text-[13.5px] text-zinc-700 dark:text-zinc-300 leading-relaxed">
              <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500 mr-2">
                Ticket #1
              </span>
              {PRELOADED_TICKET_1.customerContext}
            </div>

            <div className="space-y-2.5 text-[13.5px] leading-relaxed">
              <div className="rounded-xl border border-rose-500/20 bg-rose-500/[0.05] px-4 py-3 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-400">
                  AI Draft (Assumed v2)
                </div>
                <p className="text-rose-950 dark:text-rose-100">{PRELOADED_TICKET_1.aiDraft}</p>
              </div>
              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] px-4 py-3 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                  Human Sent (Asks version first)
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
                <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                  2. Proposed rule + test on Ticket #2
                </span>
                <span className="font-mono text-zinc-500">missing_step</span>
              </div>

              <div className="rounded-xl bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/70 dark:border-white/[0.06] p-4 space-y-2.5">
                <p className="text-[13.5px] text-zinc-900 dark:text-zinc-100 leading-relaxed">
                  {PRELOADED_TICKET_1.proposedRule}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                    include: &quot;version&quot;, &quot;v1 or v2&quot;
                  </span>
                  <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-rose-700 dark:text-rose-300">
                    avoid: &quot;v2 Settings&quot;
                  </span>
                </div>
              </div>

              <div
                className={`rounded-xl border p-4 space-y-2 transition ${
                  grade.passed
                    ? 'border-emerald-500/35 bg-emerald-500/[0.06]'
                    : 'border-rose-500/35 bg-rose-500/[0.06]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-zinc-600 dark:text-zinc-400">
                    <strong className="text-zinc-900 dark:text-zinc-100">Ticket #2:</strong>{' '}
                    {TICKET_2_CONTEXT}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                      grade.passed
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {grade.passed ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        AFTER RULE: PASS ({grade.score}%)
                      </>
                    ) : (
                      <>
                        <XCircle className="w-3.5 h-3.5" />
                        BEFORE RULE: FAIL ({grade.score}%)
                      </>
                    )}
                  </span>
                </div>
                <p className="text-[13.5px] text-zinc-900 dark:text-zinc-100 leading-relaxed">
                  {activeOutput}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-xs text-zinc-500">
                Or edit any of the 5 practice tickets below.
              </span>
              <button
                type="button"
                onClick={() => setAppliedRule((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-4 py-2 text-xs font-semibold cursor-pointer transition shrink-0"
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
