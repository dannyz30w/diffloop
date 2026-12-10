import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  ExternalLink,
  Keyboard,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { approveCaptureToDataset, deleteCapture, saveCapture } from '../core/storage';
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedTags, setSelectedTags] = useState<ErrorTag[]>(['wrong_policy']);
  const [customTag, setCustomTag] = useState('');
  const [qaNote, setQaNote] = useState('');
  const [targetDatasetId, setTargetDatasetId] = useState<string>('');
  const [newDatasetName, setNewDatasetName] = useState('Support QA Suite');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return captures;
    return captures.filter((c) => c.status === statusFilter);
  }, [captures, statusFilter]);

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

  useEffect(() => {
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
      setFeedback('Deleted capture.');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  // Keyboard triage: J/K next/prev, 1-5 toggle tags, Enter approve (outside inputs).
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

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left Queue Sidebar */}
      <aside className="lg:col-span-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex flex-col overflow-hidden">
        <div className="p-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap gap-1.5">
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

        <div className="divide-y divide-zinc-100 dark:divide-zinc-900 max-h-[680px] overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                No {statusFilter === 'all' ? '' : statusFilter} captures yet
              </p>
              <p className="text-xs text-zinc-500">
                Edit an AI reply in the Support Desk Simulator or on any allowlisted support tab to
                capture diffs automatically.
              </p>
              <a
                href="./demo.html"
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                Open Demo Simulator
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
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
          <div className="py-20 text-center space-y-2">
            <Sparkles className="w-7 h-7 mx-auto text-zinc-400" />
            <h2 className="text-sm font-semibold">Select a captured diff to review</h2>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Every diff is scrubbed for emails, phones, SSNs, Luhn credit cards, and order IDs
              strictly in your browser before entering this queue.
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
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
                <span>{feedback}</span>
                <button
                  type="button"
                  onClick={onJumpToDatasets}
                  className="underline font-medium cursor-pointer"
                >
                  View Dataset
                </button>
              </div>
            )}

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

            {/* 1-Click Error Taxonomy Pills */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                1-Click Error Taxonomy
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
                      {d.name} ({d.version}) — {d.cases.length} cases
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
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleApprove()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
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
