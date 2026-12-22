import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  DatabaseZap,
  Eraser,
  ExternalLink,
  Inbox,
  Keyboard,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { seedSampleWorkspace } from '../core/sampleWorkspace';
import {
  approveCaptureToDataset,
  deleteCapture,
  detectCandidateNamesInCapture,
  manualScrubCaptureTerm,
  saveCapture,
} from '../core/storage';
import type { CapturedDiff, ErrorTag, EvalDataset } from '../core/types';
import { DiffViewer } from '../shared/DiffViewer';
import { ERROR_TAG_META, formatRelativeTime } from '../shared/uiUtils';

interface ReviewQueueTabProps {
  captures: CapturedDiff[];
  datasets: EvalDataset[];
  onRefresh: () => Promise<void>;
  onJumpToDatasets: () => void;
}

export function ReviewQueueTab({
  captures,
  datasets,
  onRefresh,
  onJumpToDatasets,
}: ReviewQueueTabProps) {
  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'archived' | 'all'>(
    'pending',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [domainFilter, setDomainFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState<'all' | ErrorTag>('all');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedTags, setSelectedTags] = useState<ErrorTag[]>(['wrong_policy']);
  const [customTag, setCustomTag] = useState('');
  const [qaNote, setQaNote] = useState('');
  const [targetDatasetId, setTargetDatasetId] = useState<string>('');
  const [newDatasetName, setNewDatasetName] = useState('Support QA Suite');

  const [manualScrubInput, setManualScrubInput] = useState('');
  const [manualScrubKind, setManualScrubKind] = useState<'NAME' | 'ADDRESS' | 'TERM'>('NAME');
  const [addScrubToBlocklist, setAddScrubToBlocklist] = useState(false);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirmDeleteCap, setConfirmDeleteCap] = useState(false);

  const availableDomains = useMemo(
    () => Array.from(new Set(captures.map((c) => c.sourceDomain))).sort(),
    [captures],
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return captures.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (domainFilter !== 'all' && c.sourceDomain !== domainFilter) return false;
      if (tagFilter !== 'all' && !c.tags.includes(tagFilter)) return false;
      if (q) {
        const hay = `${c.customerContext}\n${c.aiDraft}\n${c.humanFinal}\n${c.qaNote ?? ''}\n${c.sourceDomain}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [captures, statusFilter, domainFilter, tagFilter, searchQuery]);

  useEffect(() => {
    if (filtered.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !filtered.some((c) => c.id === selectedId)) {
      setSelectedId(filtered[0].id);
    }
  }, [filtered, selectedId]);

  const activeCapture = useMemo(
    () => filtered.find((c) => c.id === selectedId) ?? null,
    [filtered, selectedId],
  );

  const detectedNames = useMemo(
    () => (activeCapture ? detectCandidateNamesInCapture(activeCapture) : []),
    [activeCapture],
  );

  useEffect(() => {
    setConfirmDeleteCap(false);
    if (!activeCapture) return;
    setSelectedTags(activeCapture.tags.length > 0 ? activeCapture.tags : ['wrong_policy']);
    setCustomTag(activeCapture.customTag ?? '');
    setQaNote(activeCapture.qaNote ?? '');
    if (activeCapture.datasetId && datasets.some((d) => d.id === activeCapture.datasetId)) {
      setTargetDatasetId(activeCapture.datasetId);
    } else if (datasets.length > 0) {
      setTargetDatasetId(datasets[0].id);
    } else {
      setTargetDatasetId('__new__');
    }
  }, [activeCapture?.id, datasets]);

  function toggleTag(tag: ErrorTag): void {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  }

  async function handleSeedSampleWorkspace(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const seeded = await seedSampleWorkspace();
      setFeedback(
        `Loaded ${seeded.totalCaptures} sample captures (${seeded.pendingCaptures} pending in queue, ${seeded.approvedCases} compiled into Support QA Suite v1.0).`,
      );
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleManualScrub(
    termToScrub: string,
    explicitKind?: 'NAME' | 'ADDRESS' | 'TERM',
  ): Promise<void> {
    if (!activeCapture || !termToScrub.trim() || busy) return;
    const kindToUse = explicitKind ?? manualScrubKind;
    setBusy(true);
    try {
      const updated = await manualScrubCaptureTerm(
        activeCapture.id,
        termToScrub.trim(),
        kindToUse,
        addScrubToBlocklist,
      );
      const matchedCount =
        updated.redactionReport.totalRedacted - activeCapture.redactionReport.totalRedacted;
      if (matchedCount === 0) {
        setFeedback(`No occurrences of "${termToScrub.trim()}" found in this capture.`);
        return;
      }
      setManualScrubInput('');
      setFeedback(
        `Redacted "${termToScrub.trim()}" (${matchedCount} match${matchedCount === 1 ? '' : 'es'}) -> [${kindToUse}_*] (${updated.redactionReport.totalRedacted} total redacted).`,
      );
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove(): Promise<void> {
    if (!activeCapture || busy) return;
    setBusy(true);
    try {
      const { dataset } = await approveCaptureToDataset(activeCapture.id, {
        datasetId: targetDatasetId === '__new__' ? undefined : targetDatasetId,
        newDatasetName:
          targetDatasetId === '__new__' ? newDatasetName.trim() || 'Support QA Suite' : undefined,
        tags: selectedTags.length > 0 ? selectedTags : ['wrong_policy'],
        customTag,
        qaNote,
      });
      setFeedback(`Approved into ${dataset.name} (${dataset.version})`);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleArchive(): Promise<void> {
    if (!activeCapture || busy) return;
    setBusy(true);
    try {
      await saveCapture({ ...activeCapture, status: 'archived' });
      setFeedback('Archived capture.');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(): Promise<void> {
    if (!activeCapture || busy) return;
    setBusy(true);
    try {
      await deleteCapture(activeCapture.id);
      setConfirmDeleteCap(false);
      setFeedback('Deleted capture.');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  // Keyboard triage: J/K next/prev, 1-6 toggle tags, Enter approve (outside inputs).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTyping || !activeCapture) return;

      const lower = e.key.toLowerCase();
      if (lower === 'j' || lower === 'k') {
        e.preventDefault();
        const idx = filtered.findIndex((c) => c.id === activeCapture.id);
        if (idx === -1) return;
        const nextIdx =
          lower === 'j'
            ? Math.min(filtered.length - 1, idx + 1)
            : Math.max(0, idx - 1);
        setSelectedId(filtered[nextIdx].id);
        return;
      }

      if (['1', '2', '3', '4', '5', '6'].includes(e.key)) {
        const meta = ERROR_TAG_META[Number(e.key) - 1];
        if (meta) {
          e.preventDefault();
          toggleTag(meta.id);
        }
        return;
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void handleApprove();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeCapture, filtered, selectedTags, targetDatasetId, newDatasetName, customTag, qaNote, busy]);

  const counts = useMemo(
    () => ({
      pending: captures.filter((c) => c.status === 'pending').length,
      approved: captures.filter((c) => c.status === 'approved').length,
      archived: captures.filter((c) => c.status === 'archived').length,
      all: captures.length,
    }),
    [captures],
  );

  if (captures.length === 0) {
    return (
      <div className="max-w-2xl mx-auto rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-6 sm:p-8 space-y-6">
        <div className="space-y-2">
          <div className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900">
            <Inbox className="w-4 h-4 text-zinc-600 dark:text-zinc-400" />
          </div>
          <h2 className="text-base font-semibold tracking-tight">
            No captured edits in local storage yet
          </h2>
          <p className="text-xs text-zinc-500 leading-relaxed">
            DiffLoop stores captured AI draft edits, redacts structured PII in the browser, and
            compiles approved examples into regression tests. Load 5 sample tickets to explore
            immediately or test the capture flow in the Helpdesk Sandbox.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3 space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              1. Capture
            </div>
            <div className="font-medium">Edit an AI draft</div>
            <p className="text-[11px] text-zinc-500">
              Use the Chrome extension or Sandbox to record diffs on send.
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3 space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              2. Review
            </div>
            <div className="font-medium">Redact &amp; classify</div>
            <p className="text-[11px] text-zinc-500">
              Inspect word diffs, scrub names, tag failure types, and approve.
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3 space-y-1">
            <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
              3. Evaluate
            </div>
            <div className="font-medium">Export &amp; test</div>
            <p className="text-[11px] text-zinc-500">
              Export JSONL/YAML or run offline &amp; live prompt regressions.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSeedSampleWorkspace()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-4 py-2 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
          >
            <DatabaseZap className="w-3.5 h-3.5" />
            Load Sample Dataset (5 cases)
          </button>
          <a
            href="./demo.html"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3.5 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            Open Sandbox
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left Queue Sidebar */}
      <aside className="lg:col-span-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex flex-col overflow-hidden">
        <div className="p-3 border-b border-zinc-200 dark:border-zinc-800 space-y-2.5">
          <div className="flex flex-wrap gap-1.5">
            {(['pending', 'approved', 'archived', 'all'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium capitalize transition cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900'
                }`}
              >
                {tab} ({counts[tab]})
              </button>
            ))}
          </div>

          {captures.length > 0 && (
            <div className="space-y-1.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search captures, context, notes..."
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60 pl-8 pr-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-zinc-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <select
                  aria-label="Filter by domain"
                  value={domainFilter}
                  onChange={(e) => setDomainFilter(e.target.value)}
                  className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2 py-1 text-[11px]"
                >
                  <option value="all">All Domains</option>
                  {availableDomains.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by error tag"
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value as 'all' | ErrorTag)}
                  className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2 py-1 text-[11px]"
                >
                  <option value="all">All Tags</option>
                  {ERROR_TAG_META.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>

        <div className="divide-y divide-zinc-100 dark:divide-zinc-900 max-h-[680px] overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              {captures.length === 0 ? (
                <>
                  <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                    No captures in local storage
                  </p>
                  <p className="text-xs text-zinc-500">
                    Load 5 sample tickets and an initial dataset, or test draft capture in the
                    Sandbox.
                  </p>
                  <div className="flex flex-col gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSeedSampleWorkspace()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-2 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                    >
                      <DatabaseZap className="w-3.5 h-3.5" />
                      Load Sample Dataset (5 cases)
                    </button>
                    <a
                      href="./demo.html"
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900"
                    >
                      Open Sandbox
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </>
              ) : statusFilter === 'pending' &&
                counts.pending === 0 &&
                !searchQuery.trim() &&
                domainFilter === 'all' &&
                tagFilter === 'all' ? (
                <>
                  <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                    Pending queue clear
                  </p>
                  <p className="text-xs text-zinc-500">
                    All captured diffs have been triaged. Inspect approved cases or export your
                    dataset next.
                  </p>
                  <div className="flex flex-col gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setStatusFilter('approved')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
                    >
                      View Approved ({counts.approved})
                    </button>
                    <button
                      type="button"
                      onClick={onJumpToDatasets}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                    >
                      Open Datasets &amp; Exports
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                    No captures match current filters
                  </p>
                  <p className="text-xs text-zinc-500">
                    Clear your search query or switch status/domain filters above.
                  </p>
                </>
              )}
            </div>
          ) : (
            filtered.map((item) => {
              const isSelected = item.id === activeCapture?.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`w-full text-left p-3.5 transition cursor-pointer ${
                    isSelected
                      ? 'bg-zinc-100 dark:bg-zinc-900/90 border-l-2 border-l-emerald-500'
                      : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="inline-flex items-center rounded bg-zinc-200/80 dark:bg-zinc-800 px-1.5 py-0.5 text-[11px] font-mono text-zinc-700 dark:text-zinc-300">
                      {item.sourceDomain}
                    </span>
                    <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                      {Math.round(item.changeRatio * 100)}% diff
                    </span>
                  </div>
                  <p className="text-xs text-zinc-800 dark:text-zinc-200 line-clamp-2 font-medium">
                    {item.customerContext || item.humanFinal}
                  </p>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
                    <span>{formatRelativeTime(item.createdAt)}</span>
                    <span>
                      {item.redactionReport.totalRedacted > 0
                        ? `${item.redactionReport.totalRedacted} PII scrubbed`
                        : 'No PII detected'}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Inspection & Triage Pane */}
      <section className="lg:col-span-8 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-5">
        {!activeCapture ? (
          <div className="py-16 text-center space-y-2.5">
            <Inbox className="w-6 h-6 mx-auto text-zinc-400" />
            <h2 className="text-sm font-semibold">No capture selected</h2>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Switch status tabs or clear filters on the left to inspect captured diffs.
            </p>
          </div>
        ) : (
          <>
            {/* Header + PII Shield Badge */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-zinc-200 dark:border-zinc-800">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {activeCapture.redactionReport.totalRedacted} PII item
                  {activeCapture.redactionReport.totalRedacted === 1 ? '' : 's'} scrubbed locally
                </span>
                <span className="text-xs font-mono text-zinc-500">
                  {activeCapture.sourceUrlRedacted}
                </span>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                <Keyboard className="w-3.5 h-3.5" />
                <span>J/K nav • 1-6 tags • Enter approve</span>
              </div>
            </div>

            {feedback && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
                <span>{feedback}</span>
                <button
                  type="button"
                  onClick={onJumpToDatasets}
                  className="underline font-medium cursor-pointer shrink-0"
                >
                  View Dataset
                </button>
              </div>
            )}

            {/* Manual Name / Address Redaction Bar */}
            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="inline-flex items-center gap-1 font-medium text-zinc-600 dark:text-zinc-400">
                  <Eraser className="w-3.5 h-3.5 text-emerald-500" />
                  Manual Redaction:
                </span>
                {detectedNames.map((name) => (
                  <button
                    key={name}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleManualScrub(name, 'NAME')}
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 font-mono hover:bg-emerald-500/20 cursor-pointer"
                    title={`Replace all occurrences of "${name}" with [NAME_*]`}
                  >
                    Scrub &quot;{name}&quot; → [NAME]
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  value={manualScrubInput}
                  onChange={(e) => setManualScrubInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && manualScrubInput.trim()) {
                      e.preventDefault();
                      void handleManualScrub(manualScrubInput);
                    }
                  }}
                  placeholder="Name or street address..."
                  className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2 py-1 text-xs w-40 focus:outline-none focus:ring-1 focus:ring-zinc-400"
                />
                <select
                  aria-label="Placeholder type"
                  value={manualScrubKind}
                  onChange={(e) =>
                    setManualScrubKind(e.target.value as 'NAME' | 'ADDRESS' | 'TERM')
                  }
                  className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-1.5 py-1 text-[11px] font-mono"
                >
                  <option value="NAME">[NAME]</option>
                  <option value="ADDRESS">[ADDRESS]</option>
                  <option value="TERM">[TERM]</option>
                </select>
                <label className="inline-flex items-center gap-1 text-[11px] text-zinc-500 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={addScrubToBlocklist}
                    onChange={(e) => setAddScrubToBlocklist(e.target.checked)}
                  />
                  <span>Blocklist</span>
                </label>
                <button
                  type="button"
                  disabled={!manualScrubInput.trim() || busy}
                  onClick={() => void handleManualScrub(manualScrubInput)}
                  className="rounded-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 px-2.5 py-1 text-[11px] font-semibold cursor-pointer disabled:opacity-40"
                >
                  Scrub
                </button>
              </div>
            </div>

            {/* Customer Context */}
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Customer Context (Redacted)
              </h3>
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-3 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
                {activeCapture.customerContext}
              </div>
            </div>

            {/* Word-Level Semantic Diff */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  AI Draft → Human Final Sent Diff
                </h3>
                <span className="text-xs font-mono text-zinc-500">
                  Change Ratio: {(activeCapture.changeRatio * 100).toFixed(1)}%
                </span>
              </div>
              <DiffViewer
                hunks={activeCapture.diffHunks}
                changeRatio={activeCapture.changeRatio}
                captureId={activeCapture.id}
              />
            </div>

            {/* Error Classification Pills */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Error Classification
              </h3>
              <div className="flex flex-wrap gap-2">
                {ERROR_TAG_META.map((tag) => {
                  const active = selectedTags.includes(tag.id);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      title={tag.description}
                      onClick={() => toggleTag(tag.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                        active
                          ? 'bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100'
                          : 'border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600'
                      }`}
                    >
                      {active && <Check className="w-3 h-3" />}
                      <span>{tag.label}</span>
                      <kbd className="text-[10px] opacity-60 font-mono">[{tag.shortcut}]</kbd>
                    </button>
                  );
                })}
              </div>

              {selectedTags.includes('custom') && (
                <input
                  type="text"
                  value={customTag}
                  onChange={(e) => setCustomTag(e.target.value)}
                  placeholder="Custom error label (e.g., VIP Escalation)"
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-zinc-400"
                />
              )}
            </div>

            {/* QA Note + Dataset Target */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  QA Note / Rule Context (Optional)
                </label>
                <input
                  type="text"
                  value={qaNote}
                  onChange={(e) => setQaNote(e.target.value)}
                  placeholder="e.g., Policy updated to 30-day full refunds"
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-zinc-400"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  Target Eval Dataset
                </label>
                <select
                  value={targetDatasetId}
                  onChange={(e) => setTargetDatasetId(e.target.value)}
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-zinc-400"
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.version}) · {d.cases.length} cases
                    </option>
                  ))}
                  <option value="__new__">+ Create New Dataset</option>
                </select>
                {targetDatasetId === '__new__' && (
                  <input
                    type="text"
                    value={newDatasetName}
                    onChange={(e) => setNewDatasetName(e.target.value)}
                    placeholder="New dataset name"
                    className="mt-1.5 w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-zinc-400"
                  />
                )}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleArchive()}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-50"
                >
                  <Archive className="w-3.5 h-3.5" />
                  Archive
                </button>
                {!confirmDeleteCap ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteCap(true)}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs">
                    <span className="text-rose-700 dark:text-rose-300 font-medium">Delete?</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDelete()}
                      className="rounded bg-rose-600 hover:bg-rose-500 text-white px-2 py-0.5 font-semibold cursor-pointer"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteCap(false)}
                      className="rounded border border-zinc-300 dark:border-zinc-700 px-2 py-0.5 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleApprove()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-4 py-2 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                Approve to Dataset
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
