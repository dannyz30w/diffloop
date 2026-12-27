import { useEffect } from 'react';
import {
  ArrowRight,
  BookOpen,
  Chrome,
  ExternalLink,
  ShieldCheck,
  X,
} from 'lucide-react';
import { appRoute } from '../core/routes';

export type WorkbenchTabKey = 'review' | 'datasets' | 'regression' | 'settings';

interface HowToUseModalProps {
  open: boolean;
  onClose: () => void;
  onNavigateTab: (tab: WorkbenchTabKey) => void;
}

export function HowToUseModal({ open, onClose, onNavigateTab }: HowToUseModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  function goTo(tab: WorkbenchTabKey): void {
    onNavigateTab(tab);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="diffloop-howto-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] p-5 shadow-xl space-y-3.5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 pb-2.5 border-b border-zinc-200 dark:border-zinc-800">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500">
              <BookOpen className="w-3.5 h-3.5" />
              Quick Start Guide
            </div>
            <h2 id="diffloop-howto-title" className="text-base font-bold tracking-tight">
              How to use DiffLoop
            </h2>
            <p className="text-xs text-zinc-500 leading-relaxed">
              Whenever AI writes a flawed reply and you fix it before sending, DiffLoop saves what
              you changed so you can turn your edits into clear rules and tests that stop the AI
              from making the same mistake again.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Two Ways to Capture Edits */}
        <div className="space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            First: Where do captured edits come from?
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg border border-stone-200 dark:border-zinc-800 bg-stone-50/70 dark:bg-zinc-900/40 p-3 space-y-1.5">
              <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                Try it right now (no install)
              </div>
              <p className="text-[11px] text-zinc-500 leading-relaxed">
                Open the <strong>Practice Sandbox</strong>, click{' '}
                <strong>1. Generate AI Draft</strong>, edit the mistake (or click{' '}
                <strong>2. Fill Sample Fix</strong>), and click <strong>3. Send Reply</strong>. Your
                edit shows up here automatically.
              </p>
              <a
                href={appRoute('sandbox')}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-900 dark:text-zinc-100 underline"
              >
                Open Practice Sandbox
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <div className="rounded-lg border border-stone-200 dark:border-zinc-800 bg-stone-50/70 dark:bg-zinc-900/40 p-3 space-y-1.5">
              <div className="font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                <Chrome className="w-3.5 h-3.5 text-zinc-500" />
                Use on Gmail, Zendesk, Gorgias, Freshdesk &amp; Front
              </div>
              <p className="text-[11px] text-zinc-500 leading-relaxed">
                Install{' '}
                <a
                  href="https://chromewebstore.google.com/detail/jgegmdfhnbcalfcbdjdkidafjfgmheaj"
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-zinc-900 dark:text-zinc-100 underline"
                >
                  DiffLoop on the Chrome Web Store
                </a>
                , open your email or support tab, click the DiffLoop icon, and click{' '}
                <strong>Enable DiffLoop on this site</strong> once. Works with both native AI drafts
                and drafts pasted from ChatGPT or Claude.
              </p>
            </div>
          </div>
        </div>

        {/* Step-by-Step Workbench Workflow */}
        <div className="space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            Then: Follow the 3 tabs in order
          </h3>
          <ol className="space-y-1.5 text-xs">
            {[
              {
                num: '1',
                tab: 'review' as const,
                title: '1. Review Edits',
                desc: 'Check the red/green comparison with personal details already hidden. Hide any leftover name, see live conflict checks against existing rules, mark rare calls as One-Off (No Rule), or click Approve & Add to Test Set.',
                cta: 'Open Review Edits',
              },
              {
                num: '2',
                tab: 'datasets' as const,
                title: '2. Test Sets & Export',
                desc: 'Tune auto-derived check rules, spot internal conflicts, prune unused rules older than 30 days in 1 click, and copy Generated Prompt Rules into ChatGPT, Claude, or your support bot.',
                cta: 'Open Test Sets',
              },
              {
                num: '3',
                tab: 'regression' as const,
                title: '3. Test Prompts',
                desc: 'Run offline quick checks, batch-check multiple pasted AI drafts at once with local PII masking, verify One-Off negative controls stay untouched, or compare Old vs. New prompts via Ollama, OpenAI, Anthropic, or Gemini.',
                cta: 'Open Test Prompts',
              },
            ].map((item) => (
              <li
                key={item.num}
                className="rounded-lg border border-stone-200 dark:border-zinc-800 p-3 flex items-start justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    {item.num}
                  </span>
                  <div className="space-y-0.5">
                    <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                      {item.title}
                    </div>
                    <p className="text-[11px] text-zinc-500 leading-relaxed">{item.desc}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => goTo(item.tab)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-800 px-2.5 py-1.5 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer shrink-0"
                >
                  {item.cta}
                  <ArrowRight className="w-3 h-3" />
                </button>
              </li>
            ))}
          </ol>
        </div>

        {/* Footer */}
        <div className="pt-2.5 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Private by default: stored locally, with optional free Team Sync in Settings.</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white px-4 py-2 text-xs font-medium cursor-pointer"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
