import { useMemo, useState } from 'react';
import {
  ArrowDown,
  Ban,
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

type PreviewScenarioId = 'gmail_rule' | 'one_off_trial';

interface PreviewScenario {
  id: PreviewScenarioId;
  tabLabel: string;
  headline: string;
  desk: string;
  step1Title: string;
  email1Context: string;
  aiDraftLabel: string;
  aiDraft: string;
  humanLabel: string;
  humanFinal: string;
  step2Title: string;
  step2Badge: string;
  ruleText: string;
  checksLabel: string;
  mustAskLabel: string;
  mustNotSayLabel: string;
  email2Context: string;
  email2BeforeOutput: string;
  email2AfterOutput: string;
  beforeStatusLabel: string;
  afterStatusLabel: string;
  beforeReason: string;
  afterReason: string;
  runBtnLabel: string;
  resetBtnLabel: string;
  hintText: string;
  rubric: DeterministicRubric;
}

const PREVIEW_SCENARIOS: PreviewScenario[] = [
  {
    id: 'gmail_rule',
    tabLabel: '1. Gmail Edit -> Rule',
    headline: 'See one Gmail edit turn into a tested prompt rule',
    desk: 'mail.google.com',
    step1Title: '1. You fix a flawed AI reply in Gmail',
    email1Context:
      'Export crashes every time I download a CSV on [ORDER_1]. Contact: [EMAIL_1].',
    aiDraftLabel: '- AI Draft (Assumed v2)',
    aiDraft:
      'Open v2 Settings -> Cloud Export -> Reset Sync Key and restart the desktop app.',
    humanLabel: '+ Sent Reply (Asks version first)',
    humanFinal:
      'Before we troubleshoot [ORDER_1], could you confirm which product version (v1 or v2) you are using? The export reset steps differ between versions.',
    step2Title: '2. Saved rule + test on Email #2',
    step2Badge: 'P1 · Facts & Policy',
    ruleText:
      'Never assume the customer product version. Always ask which version (v1 or v2) they are running before sending troubleshooting steps.',
    checksLabel: 'Auto-checks for future AI replies:',
    mustAskLabel: 'Must ask: "version", "v1 or v2"',
    mustNotSayLabel: 'Must not say: "v2 Settings"',
    email2Context: 'Workspace sync keeps freezing after login on [EMAIL_2]. Any fix?',
    email2BeforeOutput:
      'Open v2 Settings -> Workspace Sync -> Clear Cache and sign back in.',
    email2AfterOutput:
      'Quick check before I send steps: which product version (v1 or v2) are you running right now? Once I confirm your version, I will send the exact sync fix.',
    beforeStatusLabel: 'BEFORE RULE: FAIL',
    afterStatusLabel: 'AFTER RULE: PASS',
    beforeReason:
      'Why it failed: Jumps straight to v2 steps without asking the product version.',
    afterReason: 'Why it passed: Reply asks for the version before giving steps.',
    runBtnLabel: 'Run Rule on Email #2',
    resetBtnLabel: 'Show Before Rule',
    hintText: 'Click to test the new rule on Email #2, or scroll down to edit a reply.',
    rubric: {
      mustContain: ['version', 'v1 or v2'],
      mustNotContain: ['v2 Settings'],
    },
  },
  {
    id: 'one_off_trial',
    tabLabel: '2. One-Off Trial Exception',
    headline: 'See how a one-off trial extension stays out of your policy',
    desk: 'mail.google.com',
    step1Title: '1. You grant one customer an extra trial week',
    email1Context:
      'Founding beta customer ([EMAIL_1]): our team was off for the holidays, can we get 7 more days to finish testing?',
    aiDraftLabel: '- AI Draft (Standard 14-day policy)',
    aiDraft:
      'Our standard trial is 14 days and we cannot extend trials past the expiration date.',
    humanLabel: '+ Sent Reply (One-time courtesy exception)',
    humanFinal:
      'Since you joined our founding beta and were out for the holidays, I added a one-time 7-day trial extension to your workspace.',
    step2Title: '2. Keep as One-Off + test Email #2 (should still say No)',
    step2Badge: 'One-Off (No Rule)',
    ruleText:
      'Filed under One-Off (No Rule). Applies ONLY to this single customer so your standard 14-day trial limit stays intact for everyone else.',
    checksLabel: 'Negative control check on Email #2 (normal user):',
    mustAskLabel: 'Must keep: "14-day trial"',
    mustNotSayLabel: 'Must not leak: "added 7 extra days"',
    email2Context:
      'Standard signup ([EMAIL_2]): I already got two extensions, can you give me another free week?',
    email2BeforeOutput:
      'No problem! I added 7 extra days to your trial workspace right away.',
    email2AfterOutput:
      'We keep our standard 14-day trial limit and cannot add another free week after prior extensions, though you can upgrade anytime on a monthly plan.',
    beforeStatusLabel: 'IF MADE A RULE: FAIL',
    afterStatusLabel: 'KEPT AS ONE-OFF: PASS',
    beforeReason:
      'Why it failed: Turning a courtesy exception into a rule made the AI hand out extra free weeks when the answer should still be No.',
    afterReason:
      'Why it passed: Filing Email #1 as One-Off kept the exception out of your rules, so Email #2 still holds the line and says No.',
    runBtnLabel: 'Mark One-Off & Test Email #2',
    resetBtnLabel: 'Show If Made Global Rule',
    hintText: 'Test what happens on a second email where the answer should stay No.',
    rubric: {
      mustContain: ['14-day trial'],
      mustNotContain: ['added 7 extra days'],
    },
  },
];

interface InstantLoopPreviewProps {
  onFixSampleReply?: () => void;
}

export function InstantLoopPreview({ onFixSampleReply }: InstantLoopPreviewProps) {
  const [scenarioId, setScenarioId] = useState<PreviewScenarioId>('gmail_rule');
  const [appliedRule, setAppliedRule] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const scenario = useMemo(
    () => PREVIEW_SCENARIOS.find((s) => s.id === scenarioId) ?? PREVIEW_SCENARIOS[0],
    [scenarioId],
  );

  const diff = useMemo(
    () => computeDiff(scenario.aiDraft, scenario.humanFinal),
    [scenario.aiDraft, scenario.humanFinal],
  );

  const activeOutput = appliedRule ? scenario.email2AfterOutput : scenario.email2BeforeOutput;
  const grade = useMemo(
    () => gradeDeterministic(activeOutput, scenario.email2AfterOutput, scenario.rubric),
    [activeOutput, scenario.email2AfterOutput, scenario.rubric],
  );

  function handleSwitchScenario(nextId: PreviewScenarioId): void {
    setScenarioId(nextId);
    setAppliedRule(false);
    setCollapsed(false);
  }

  return (
    <section
      aria-label="Preloaded Gmail edit to rule example"
      className="rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] overflow-hidden"
    >
      <div className="px-5 py-3.5 border-b border-[#e5e5ea] dark:border-zinc-800 bg-[#fbfbfd] dark:bg-zinc-900/60 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0">
          <span className="inline-flex items-center rounded bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 px-2 py-0.5 text-[11px] font-semibold shrink-0">
            Live Example
          </span>
          <h1 className="text-[15px] font-semibold tracking-tight">{scenario.headline}</h1>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
            <ShieldCheck className="w-3.5 h-3.5" />
            Personal details hidden locally
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="tablist"
            aria-label="Live example scenarios"
            className="inline-flex items-center rounded-md border border-stone-300 dark:border-stone-700 bg-stone-100 dark:bg-stone-900 p-0.5 text-[11px]"
          >
            {PREVIEW_SCENARIOS.map((item) => {
              const active = item.id === scenario.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSwitchScenario(item.id)}
                  className={`rounded px-2.5 py-1 font-medium transition cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white text-stone-950 shadow-xs dark:bg-stone-800 dark:text-stone-100'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-950 dark:hover:text-stone-100'
                  }`}
                >
                  {item.tabLabel}
                </button>
              );
            })}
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
      </div>

      {!collapsed && (
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-stone-200 dark:divide-stone-800">
          {/* Left: Preloaded Gmail Edit */}
          <div className="lg:col-span-6 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
              <span className="font-semibold text-stone-800 dark:text-stone-200">
                {scenario.step1Title}
              </span>
              <span className="font-mono text-stone-500 dark:text-zinc-400 whitespace-nowrap">
                {`${scenario.desk} · ${Math.round(diff.changeRatio * 100)}% rewritten`}
              </span>
            </div>

            <div className="rounded-md bg-[#f5f5f7] dark:bg-zinc-900/60 border border-[#e5e5ea] dark:border-zinc-800 px-3.5 py-2.5 text-[13.5px] text-stone-700 dark:text-stone-300 leading-relaxed">
              <span className="font-mono text-[11px] uppercase tracking-wider text-stone-500 mr-2">
                Email #1
              </span>
              {scenario.email1Context}
            </div>

            <div className="rounded-md border border-stone-200 dark:border-stone-800 overflow-hidden text-[13.5px] leading-relaxed">
              <div className="border-b border-rose-200 dark:border-rose-500/20 bg-rose-50 dark:bg-rose-500/[0.07] px-3.5 py-3 space-y-1">
                <div className="text-[11px] font-semibold text-rose-800 dark:text-rose-300">
                  {scenario.aiDraftLabel}
                </div>
                <p className="text-rose-950 dark:text-rose-100">{scenario.aiDraft}</p>
              </div>
              <div className="bg-emerald-50 dark:bg-emerald-500/[0.07] px-3.5 py-3 space-y-1">
                <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                  {scenario.humanLabel}
                </div>
                <p className="text-emerald-950 dark:text-emerald-100">{scenario.humanFinal}</p>
              </div>
            </div>
          </div>

          {/* Right: Rule or One-Off + 1-Click Test on Email #2 */}
          <div className="lg:col-span-6 p-6 flex flex-col justify-between gap-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-stone-800 dark:text-stone-200">
                  {scenario.step2Title}
                </span>
                <span className="inline-flex items-center gap-1 rounded border border-stone-200 dark:border-zinc-700 bg-stone-100 dark:bg-zinc-900 px-2 py-0.5 text-[10.5px] font-medium text-stone-700 dark:text-zinc-300 whitespace-nowrap">
                  {scenario.id === 'one_off_trial' && <Ban className="w-3 h-3" />}
                  {scenario.step2Badge}
                </span>
              </div>

              <div className="border-l-2 border-[#0071e3] bg-[#f5f5f7] dark:bg-zinc-900/60 px-4 py-3 space-y-2.5">
                <p className="text-[13.5px] text-stone-900 dark:text-stone-100 leading-relaxed">
                  {scenario.ruleText}
                </p>
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-stone-500 dark:text-zinc-400">
                    {scenario.checksLabel}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                    <span className="rounded border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-2 py-0.5 text-emerald-800 dark:text-emerald-300">
                      {scenario.mustAskLabel}
                    </span>
                    <span className="rounded border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-2 py-0.5 text-rose-800 dark:text-rose-300">
                      {scenario.mustNotSayLabel}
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
                    <strong className="text-stone-900 dark:text-stone-100">Email #2:</strong>{' '}
                    {scenario.email2Context}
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
                        {`${scenario.afterStatusLabel} (${grade.score}%)`}
                      </>
                    ) : (
                      <>
                        <XCircle className="w-3.5 h-3.5" />
                        {`${scenario.beforeStatusLabel} (${grade.score}%)`}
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
                  {grade.passed ? scenario.afterReason : scenario.beforeReason}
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
                    {scenario.resetBtnLabel}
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
                    {scenario.hintText}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAppliedRule(true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white px-3.5 py-2 text-xs font-medium cursor-pointer transition shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {scenario.runBtnLabel}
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
