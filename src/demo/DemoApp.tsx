import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Inbox,
  Moon,
  Send,
  ShieldCheck,
  Sun,
  Wand2,
} from 'lucide-react';
import { buildCapturedDiff } from '../core/capturePipeline';
import { appRoute } from '../core/routes';
import { getSettings, saveCapture, saveSettings } from '../core/storage';
import type { CapturedDiff } from '../core/types';
import { applyThemeClass } from '../shared/uiUtils';
import { InstantLoopPreview } from './InstantLoopPreview';
import { DEMO_TICKETS } from './tickets';

export function DemoApp() {
  const [selectedTicketId, setSelectedTicketId] = useState(DEMO_TICKETS[0].id);
  const [aiDraftSnapshot, setAiDraftSnapshot] = useState('');
  const [replyText, setReplyText] = useState('');
  const [lastCaptured, setLastCaptured] = useState<{ diff: CapturedDiff; orderId: string } | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>('light');

  const ticket = DEMO_TICKETS.find((t) => t.id === selectedTicketId) ?? DEMO_TICKETS[0];

  useEffect(() => {
    void getSettings().then((s) => {
      setTheme(s.theme);
      applyThemeClass(s.theme);
    });
  }, []);

  async function toggleTheme(): Promise<void> {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    applyThemeClass(next);
    await saveSettings({ theme: next });
  }

  function selectTicket(id: string): void {
    setSelectedTicketId(id);
    setAiDraftSnapshot('');
    setReplyText('');
    setNotice(null);
  }

  function handleGenerateAiDraft(): void {
    setAiDraftSnapshot(ticket.flawedAiDraft);
    setReplyText(ticket.flawedAiDraft);
    setNotice(null);

    window.dispatchEvent(
      new CustomEvent('diffloop:ai-draft', {
        detail: {
          aiDraft: ticket.flawedAiDraft,
          customerContext: ticket.customerMessage,
        },
      }),
    );
  }

  function handleApplySuggestedFix(): void {
    if (!aiDraftSnapshot) {
      setAiDraftSnapshot(ticket.flawedAiDraft);
    }
    setReplyText(ticket.suggestedSopFix);
    setNotice(null);
  }

  async function handleSendReply(): Promise<void> {
    if (!replyText.trim()) return;
    const baselineDraft = aiDraftSnapshot || ticket.flawedAiDraft;
    const settings = await getSettings();

    const captured = buildCapturedDiff({
      customerContext: ticket.customerMessage,
      aiDraft: baselineDraft,
      humanFinal: replyText,
      sourceDomain: ticket.sourceDesk,
      sourceUrl: `https://${ticket.sourceDesk}/tickets/${ticket.id}`,
      settings,
      forcePin: false,
      capturedBy: settings.teamSync.repLabel.trim() || ticket.repLabel,
      captureSource: ticket.captureSource,
    });

    if (!captured) {
      setNotice(
        'No changes detected yet. Edit at least a few words of the AI draft (or click "Fill Sample Fix") before sending.',
      );
      return;
    }

    await saveCapture(captured);
    window.dispatchEvent(
      new CustomEvent('diffloop:demo-captured', {
        detail: captured,
      }),
    );
    setNotice(null);
    setLastCaptured({ diff: captured, orderId: ticket.orderId });
    setAiDraftSnapshot('');
    setReplyText('');
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function handleJumpToPracticeReply(): void {
    const first = DEMO_TICKETS[0];
    setSelectedTicketId(first.id);
    setAiDraftSnapshot(first.flawedAiDraft);
    setReplyText(first.flawedAiDraft);
    setNotice(null);
    window.dispatchEvent(
      new CustomEvent('diffloop:ai-draft', {
        detail: {
          aiDraft: first.flawedAiDraft,
          customerContext: first.customerMessage,
        },
      }),
    );
    window.setTimeout(() => {
      document.getElementById('practice-tickets')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const textarea = document.getElementById('demo-reply-box') as HTMLTextAreaElement | null;
      textarea?.focus({ preventScroll: true });
    }, 50);
  }

  const hasDraft = Boolean(aiDraftSnapshot);
  const hasEdited = hasDraft && replyText.trim() !== aiDraftSnapshot.trim();
  const activeStep: 1 | 2 | 3 = lastCaptured && !hasDraft ? 3 : hasEdited ? 3 : hasDraft ? 2 : 1;

  return (
    <div
      data-diffloop-self-managed="true"
      className="min-h-screen bg-[#f5f5f7] text-[#1d1d1f] dark:bg-[#0b0b0c] dark:text-[#f5f5f7]"
    >
      <header className="sticky top-0 z-20 border-b border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618]">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <a
              href={appRoute('home')}
              className="w-6 h-6 shrink-0 rounded-md bg-[#1d1d1f] dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center font-mono text-[10.5px] font-bold hover:opacity-80 transition"
              title="Back to DiffLoop overview"
            >
              ΔL
            </a>
            <div className="min-w-0">
              <span className="text-[15px] font-semibold tracking-tight whitespace-nowrap">
                DiffLoop<span className="hidden sm:inline"> Sandbox</span>
              </span>
              <span className="ml-2.5 text-xs text-[#6e6e73] dark:text-zinc-400 hidden md:inline">
                v1.4 · Multi-desk practice sandbox
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={appRoute('home')}
              className="hidden sm:inline-flex items-center rounded-md border border-[#d2d2d7] dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-medium whitespace-nowrap text-[#1d1d1f] dark:text-zinc-200 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800 transition"
            >
              Overview
            </a>
            <a
              href={appRoute('workbench')}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white px-3 sm:px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition"
            >
              <span className="hidden sm:inline">Open Workbench</span>
              <span className="sm:hidden">Workbench</span>
              <ArrowRight className="w-3.5 h-3.5 shrink-0" />
            </a>
            <a
              href="https://github.com/dannyz30w/diffloop"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center justify-center rounded-md border border-[#d2d2d7] dark:border-zinc-700 bg-white dark:bg-zinc-900 p-1.5 text-[#6e6e73] dark:text-zinc-400 hover:text-[#1d1d1f] dark:hover:text-zinc-100 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800 shrink-0 transition"
              title="View source on GitHub"
              aria-label="View source on GitHub"
            >
              <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.11.79-.25.79-.56v-2.16c-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.23 2.76.12 3.05.74.81 1.18 1.83 1.18 3.09 0 4.41-2.69 5.39-5.26 5.67.41.36.78 1.07.78 2.15v3.19c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
              </svg>
            </a>
            <button
              type="button"
              onClick={() => void toggleTheme()}
              className="rounded-md border border-[#d2d2d7] dark:border-zinc-700 bg-white dark:bg-zinc-900 p-1.5 text-[#1d1d1f] dark:text-zinc-200 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800 cursor-pointer shrink-0 transition"
              title="Toggle light/dark theme"
              aria-label="Toggle light/dark theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-5 sm:px-8 py-8 space-y-8">
        {/* Instant First-Screen Proof of the Full Loop */}
        <InstantLoopPreview onFixSampleReply={handleJumpToPracticeReply} />

        {/* Success Banner when a Diff is Captured */}
        {lastCaptured && (
          <div
            role="status"
            className="rounded-lg border border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/10 p-4 flex flex-wrap items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3 text-sm text-emerald-950 dark:text-emerald-100">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">
                  Edit captured for {lastCaptured.orderId} ({Math.round(lastCaptured.diff.changeRatio * 100)}% changed ·{' '}
                  {lastCaptured.diff.redactionReport.totalRedacted} personal details hidden)
                </div>
                <div className="text-xs opacity-85 mt-1">
                  Open the Workbench to inspect the side-by-side diff, tag the mistake, and save it
                  as a reusable rule.
                </div>
              </div>
            </div>
            <a
              href={appRoute('workbench')}
              className="inline-flex items-center gap-1.5 rounded-md bg-stone-900 hover:bg-stone-800 text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-950 px-4 py-2 text-xs font-semibold shrink-0 transition"
            >
              Review in Workbench
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {notice && (
          <div
            role="alert"
            className="rounded-lg border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200 flex items-center gap-2.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {/* Clean Borderless Section Intro + Inline Progress Steps */}
        <div id="practice-tickets" className="space-y-4 scroll-mt-20">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Practice on 5 sample support tickets
              </h2>
              <p className="text-sm text-stone-600 dark:text-stone-400 mt-0.5">
                Pick a ticket, generate a flawed AI draft, fix it, and hit Send to watch PII mask
                automatically.
              </p>
            </div>

            <ol aria-label="How to try the sandbox" className="flex flex-wrap items-center gap-2 text-xs">
              {[
                { num: 1, title: 'Generate draft', done: hasDraft || Boolean(lastCaptured) },
                { num: 2, title: 'Fix reply', done: hasEdited || Boolean(lastCaptured) },
                { num: 3, title: 'Send & capture', done: Boolean(lastCaptured) && !hasDraft },
              ].map((step) => {
                const isCurrent = activeStep === step.num && !step.done;
                return (
                  <li
                    key={step.num}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 transition ${
                      step.done
                        ? 'border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                        : isCurrent
                          ? 'border-stone-900 dark:border-stone-100 bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-950 font-semibold'
                          : 'border-stone-300 dark:border-stone-700 text-stone-500'
                    }`}
                  >
                    {step.done ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      <span className="font-mono text-[11px]">{step.num}.</span>
                    )}
                    <span>{step.title}</span>
                  </li>
                );
              })}
            </ol>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Ticket Queue */}
            <aside className="lg:col-span-4 rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#e5e5ea] dark:border-zinc-800 bg-[#fbfbfd] dark:bg-zinc-900/60 flex items-center justify-between">
                <span className="text-xs font-semibold flex items-center gap-2">
                  <Inbox className="w-3.5 h-3.5 text-stone-500" />
                  Sample Tickets ({DEMO_TICKETS.length})
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck className="w-3 h-3" />
                  PII Shield On
                </span>
              </div>

              <div className="divide-y divide-stone-200/80 dark:divide-stone-800">
                {DEMO_TICKETS.map((t) => {
                  const active = t.id === ticket.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => selectTicket(t.id)}
                      className={`w-full text-left p-4 transition cursor-pointer ${
                        active
                          ? 'bg-stone-100/90 dark:bg-stone-800/70 border-l-2 border-l-stone-900 dark:border-l-stone-100'
                          : 'hover:bg-stone-50 dark:hover:bg-stone-900/40'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] mb-1.5">
                        <span className="font-mono text-stone-500 dark:text-zinc-400">{t.orderId}</span>
                        <span className="rounded border border-stone-200 dark:border-stone-700 bg-stone-100 dark:bg-stone-800 px-1.5 py-0.5 text-[10px] text-stone-700 dark:text-stone-300">
                          {t.category}
                        </span>
                      </div>
                      <div className="text-[13.5px] font-semibold leading-snug">{t.title}</div>
                      <div className="flex items-center justify-between gap-2 text-xs text-stone-500 dark:text-zinc-400 mt-1.5">
                        <span className="truncate">{t.customerName}</span>
                        <span className="font-mono text-[11px] shrink-0">{t.sourceDesk}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Right Helpdesk Composer */}
            <section className="lg:col-span-8 rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] p-6 space-y-6">
              <div className="pb-4 border-b border-stone-200 dark:border-stone-800 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold tracking-tight">{ticket.title}</h3>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 px-2 py-0.5 font-mono text-[11px] text-stone-700 dark:text-stone-300">
                      {ticket.sourceDesk}
                    </span>
                    <span className="font-mono text-xs text-stone-500">{ticket.orderId}</span>
                  </div>
                </div>
                <p className="text-xs text-stone-500">
                  From {ticket.customerName} · {ticket.customerEmail} · {ticket.customerPhone}
                </p>
              </div>

              {/* Incoming Customer Message */}
              <div
                data-diffloop-context="true"
                className="rounded-lg bg-[#f5f5f7] dark:bg-zinc-900/60 border border-[#e5e5ea] dark:border-zinc-800 p-4 space-y-1.5"
              >
                <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                  Customer Message
                </div>
                <p className="text-sm leading-relaxed text-stone-800 dark:text-stone-200">
                  {ticket.customerMessage}
                </p>
              </div>

              {/* Composer Toolbar & Reply Box */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label
                    htmlFor="demo-reply-box"
                    className="text-sm font-semibold text-stone-800 dark:text-stone-200"
                  >
                    Your Reply
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleGenerateAiDraft}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                        !hasDraft
                          ? 'bg-stone-900 hover:bg-stone-800 text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-950'
                          : 'border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 hover:bg-stone-100 dark:hover:bg-stone-800'
                      }`}
                    >
                      <Bot className="w-3.5 h-3.5" />
                      1. Generate AI Draft
                    </button>
                    <button
                      type="button"
                      onClick={handleApplySuggestedFix}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                        hasDraft && !hasEdited
                          ? 'bg-stone-900 hover:bg-stone-800 text-white dark:bg-stone-100 dark:hover:bg-white dark:text-stone-950'
                          : 'border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 hover:bg-stone-100 dark:hover:bg-stone-800'
                      }`}
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      2. Fill Sample Fix
                    </button>
                  </div>
                </div>

                {/* Contextual Guidance Callout */}
                {hasDraft && (
                  <div
                    className={`rounded-md border px-4 py-3 text-xs flex items-start gap-2.5 leading-relaxed ${
                      hasEdited
                        ? 'border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/[0.08] text-emerald-900 dark:text-emerald-200'
                        : 'border-amber-300 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/[0.08] text-amber-950 dark:text-amber-200'
                    }`}
                  >
                    {hasEdited ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      {hasEdited ? (
                        <span>
                          <strong>Ready to capture.</strong> Click <strong>3. Send Reply</strong>{' '}
                          below to save the edit and automatically mask the email, phone, and order
                          number.
                        </span>
                      ) : (
                        <span>
                          <strong>What the AI got wrong:</strong> {ticket.flawHint} Edit the text
                          below or click <strong>2. Fill Sample Fix</strong>.
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <textarea
                  id="demo-reply-box"
                  rows={5}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder='Click "1. Generate AI Draft" above to see a flawed AI reply, then fix it before sending...'
                  className="w-full rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-950 p-3.5 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-stone-400/50"
                />

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="text-xs text-stone-500 dark:text-zinc-400">
                    Leave the fake email, phone, or order ID in the reply to see them auto-masked.
                  </span>
                  <button
                    type="button"
                    data-diffloop-send="true"
                    disabled={!replyText.trim()}
                    onClick={() => void handleSendReply()}
                    className="inline-flex items-center gap-2 rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white disabled:bg-zinc-200 disabled:text-zinc-500 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-300 disabled:cursor-not-allowed px-4 py-2 text-xs font-medium transition cursor-pointer shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    3. Send Reply
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
