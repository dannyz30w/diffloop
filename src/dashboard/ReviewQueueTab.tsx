import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Ban,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardPaste,
  DatabaseZap,
  Eraser,
  ExternalLink,
  Inbox,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { detectUngroundedFacts } from '../core/grounding';
import { appRoute } from '../core/routes';
import { checkApproveConflicts, RULE_SCOPE_OPTIONS } from '../core/ruleHealth';
import { seedSampleWorkspace } from '../core/sampleWorkspace';
import {
  approveCaptureToDataset,
  deleteCapture,
  deriveRubricFromCapture,
  detectCandidateNamesInCapture,
  manualScrubCaptureTerm,
  markCaptureAsOneOff,
  mergeIncomingCaptures,
  saveCapture,
  saveSettings,
} from '../core/storage';
import { isTeamSyncConfigured, pullCapturesFromTeam } from '../core/teamSync';
import type {
  CapturedDiff,
  ErrorTag,
  EvalDataset,
  RuleScope,
  WorkspaceSettings,
} from '../core/types';
import { DiffViewer } from '../shared/DiffViewer';
import { ERROR_TAG_META, formatRelativeTime } from '../shared/uiUtils';

interface ReviewQueueTabProps {
  captures: CapturedDiff[];
  datasets: EvalDataset[];
  settings: WorkspaceSettings;
  onRefresh: () => Promise<void>;
  onJumpToDatasets: () => void;
  onJumpToSettings: () => void;
  onOpenGuide: () => void;
}

export function ReviewQueueTab({
  captures,
  datasets,
  settings,
  onRefresh,
  onJumpToDatasets,
  onJumpToSettings,
  onOpenGuide,
}: ReviewQueueTabProps) {
  const [statusFilter, setStatusFilter] = useState<
    'pending' | 'approved' | 'one_off' | 'archived' | 'all'
  >('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [domainFilter, setDomainFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState<'all' | ErrorTag>('all');
  const [showFilters, setShowFilters] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedTags, setSelectedTags] = useState<ErrorTag[]>(['wrong_policy']);
  const [customTag, setCustomTag] = useState('');
  const [qaNote, setQaNote] = useState('');
  const [selectedScope, setSelectedScope] = useState<RuleScope>('customer_replies');
  const [overrideBlockingConflict, setOverrideBlockingConflict] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [targetDatasetId, setTargetDatasetId] = useState<string>('');
  const [newDatasetName, setNewDatasetName] = useState('Support QA Suite');

  const [customRedactOpen, setCustomRedactOpen] = useState(false);
  const [manualScrubInput, setManualScrubInput] = useState('');
  const [manualScrubKind, setManualScrubKind] = useState<'NAME' | 'ADDRESS' | 'TERM'>('NAME');
  const [addScrubToBlocklist, setAddScrubToBlocklist] = useState(false);

  const [busy, setBusy] = useState(false);
  const [syncingTeam, setSyncingTeam] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirmDeleteCapId, setConfirmDeleteCapId] = useState<string | null>(null);

  const teamSyncReady = isTeamSyncConfigured(settings.teamSync);

  const availableDomains = useMemo(
    () => Array.from(new Set(captures.map((c) => c.sourceDomain))).sort(),
    [captures],
  );

  const domainCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of captures) {
      map.set(c.sourceDomain, (map.get(c.sourceDomain) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [captures]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return captures.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (domainFilter !== 'all' && c.sourceDomain !== domainFilter) return false;
      if (tagFilter !== 'all' && !(c.tags ?? []).includes(tagFilter)) return false;
      if (q) {
        const hay = `${c.customerContext}\n${c.aiDraft}\n${c.humanFinal}\n${c.qaNote ?? ''}\n${c.sourceDomain}\n${c.capturedBy ?? ''}`.toLowerCase();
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
  const confirmDeleteCap = Boolean(activeCapture && confirmDeleteCapId === activeCapture.id);

  const detectedNames = useMemo(
    () => (activeCapture ? detectCandidateNamesInCapture(activeCapture) : []),
    [activeCapture],
  );

  const oneOffCaptures = useMemo(
    () => captures.filter((c) => c.status === 'one_off'),
    [captures],
  );

  const selectedTargetDataset = useMemo(
    () =>
      targetDatasetId && targetDatasetId !== '__new__'
        ? datasets.find((d) => d.id === targetDatasetId) ?? null
        : null,
    [datasets, targetDatasetId],
  );

  const conflictReport = useMemo(() => {
    if (!activeCapture) return null;
    const proposedRubric = deriveRubricFromCapture(activeCapture);
    return checkApproveConflicts(
      activeCapture,
      proposedRubric,
      selectedTargetDataset,
      oneOffCaptures,
      selectedScope,
    );
  }, [activeCapture, selectedTargetDataset, oneOffCaptures, selectedScope]);

  const groundingReport = useMemo(
    () =>
      activeCapture
        ? detectUngroundedFacts(
            activeCapture.customerContext,
            activeCapture.aiDraft,
            activeCapture.humanFinal,
          )
        : null,
    [activeCapture],
  );

  const isApprovalBlocked = Boolean(
    conflictReport?.hasBlockingConflicts &&
      (!overrideBlockingConflict || overrideReason.trim().length === 0),
  );

  useEffect(() => {
    setOverrideBlockingConflict(false);
    setOverrideReason('');
  }, [activeCapture?.id, selectedScope, targetDatasetId]);

  useEffect(() => {
    setCustomRedactOpen(false);
    if (!activeCapture) return;
    const existingTags = Array.isArray(activeCapture.tags) ? activeCapture.tags : [];
    setSelectedTags(existingTags.length > 0 ? existingTags : ['wrong_policy']);
    setCustomTag(activeCapture.customTag ?? '');
    setQaNote(activeCapture.qaNote ?? '');
    setSelectedScope(activeCapture.scope ?? 'customer_replies');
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

  async function handleSyncTeamInbox(): Promise<void> {
    if (syncingTeam) return;
    if (!teamSyncReady) {
      onJumpToSettings();
      return;
    }
    setSyncingTeam(true);
    try {
      const existingIds = new Set(captures.map((c) => c.id));
      const res = await pullCapturesFromTeam(settings.teamSync, existingIds);
      if (!res.ok) {
        setFeedback(res.message);
        return;
      }
      if (res.captures.length > 0) {
        await mergeIncomingCaptures(res.captures);
      }
      await saveSettings({
        teamSync: { ...settings.teamSync, lastSyncedAt: new Date().toISOString() },
      });
      setFeedback(res.message);
      await onRefresh();
    } finally {
      setSyncingTeam(false);
    }
  }

  async function handleSeedSampleWorkspace(): Promise<void> {
    if (busy) return;
    setBusy(true);
    try {
      const seeded = await seedSampleWorkspace();
      setFeedback(
        `Loaded ${seeded.totalCaptures} sample edits (${seeded.pendingCaptures} in Inbox, ${seeded.approvedCases} saved rules including ${seeded.staleCases} stale >30d, and ${seeded.oneOffCaptures} One-Off control).`,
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
        setFeedback(`No occurrences of "${termToScrub.trim()}" found in this edit.`);
        return;
      }
      setManualScrubInput('');
      setCustomRedactOpen(false);
      setFeedback(
        `Hid "${termToScrub.trim()}" (${matchedCount} match${matchedCount === 1 ? '' : 'es'}) as [${kindToUse}_*].`,
      );
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove(): Promise<void> {
    if (!activeCapture || busy || isApprovalBlocked) return;
    setBusy(true);
    try {
      const overriddenRules: Array<{
        existingCaseId: string;
        severity: 'blocking' | 'warning';
      }> = [];
      if (conflictReport) {
        for (const item of conflictReport.contradictions) {
          overriddenRules.push({
            existingCaseId: item.existingCaseId,
            severity: item.severity,
          });
        }
        for (const item of conflictReport.goldenRegressions) {
          overriddenRules.push({
            existingCaseId: item.existingCaseId,
            severity: item.severity,
          });
        }
      }

      const { dataset } = await approveCaptureToDataset(activeCapture.id, {
        datasetId: targetDatasetId === '__new__' ? undefined : targetDatasetId,
        newDatasetName:
          targetDatasetId === '__new__' ? newDatasetName.trim() || 'Support QA Suite' : undefined,
        tags: selectedTags.length > 0 ? selectedTags : ['wrong_policy'],
        customTag,
        qaNote,
        scope: selectedScope,
        overrideReason: overrideReason.trim() || undefined,
        overriddenRules: overriddenRules.length > 0 ? overriddenRules : undefined,
      });
      setOverrideBlockingConflict(false);
      setOverrideReason('');
      const uniqueOverriddenCount = new Set(overriddenRules.map((r) => r.existingCaseId)).size;
      setFeedback(
        uniqueOverriddenCount > 0
          ? `Saved to ${dataset.name} (${dataset.version}) and logged override on ${uniqueOverriddenCount} rule${uniqueOverriddenCount === 1 ? '' : 's'}.`
          : `Saved to ${dataset.name} (${dataset.version}).`,
      );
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
      setFeedback('Moved edit to Archive.');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkOneOff(): Promise<void> {
    if (!activeCapture || busy) return;
    setBusy(true);
    try {
      await markCaptureAsOneOff(activeCapture.id, qaNote);
      setFeedback(
        'Saved as One-Off exception (excluded from prompt rules and test sets to avoid overfitting).',
      );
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
      setConfirmDeleteCapId(null);
      setFeedback('Deleted captured edit.');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  // Keyboard triage: J/K next/prev, 1-6 toggle tags, Enter approve (outside inputs).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInteractiveTarget =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'BUTTON' ||
          target.tagName === 'A' ||
          target.isContentEditable ||
          Boolean(target.closest('[role="dialog"]')));
      const dialogOpen = Boolean(document.querySelector('[role="dialog"]'));
      if (isInteractiveTarget || dialogOpen || !activeCapture) return;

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
        if (!isApprovalBlocked) {
          void handleApprove();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeCapture,
    filtered,
    selectedTags,
    targetDatasetId,
    newDatasetName,
    customTag,
    qaNote,
    selectedScope,
    isApprovalBlocked,
    busy,
  ]);

  const counts = useMemo(
    () => ({
      pending: captures.filter((c) => c.status === 'pending').length,
      approved: captures.filter((c) => c.status === 'approved').length,
      one_off: captures.filter((c) => c.status === 'one_off').length,
      archived: captures.filter((c) => c.status === 'archived').length,
      all: captures.length,
    }),
    [captures],
  );

  if (captures.length === 0) {
    return (
      <div className="max-w-3xl mx-auto rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] p-8 sm:p-9 space-y-6">
        <div className="space-y-2.5">
          <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50 dark:bg-white/[0.04]">
            <Inbox className="w-5 h-5 text-zinc-600 dark:text-zinc-300" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight">
            Welcome to DiffLoop Workbench
          </h1>
          <p className="text-sm text-zinc-500 leading-relaxed">
            No captured edits yet. Load 5 realistic sample desks to explore right away, or try
            capturing a live edit in the Practice Sandbox.
          </p>
        </div>

        <ol className="divide-y divide-stone-200 dark:divide-zinc-800 border-y border-stone-200 dark:border-zinc-800 text-xs">
          <li className="py-3 grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-4">
            <div className="sm:col-span-4 font-semibold text-stone-900 dark:text-stone-100">
              <span className="font-mono text-stone-400 mr-2">1.</span>Check AI edits
            </div>
            <p className="sm:col-span-8 text-stone-600 dark:text-stone-400">
              See what changed, hide any leftover names, and pick why the AI got it wrong.
            </p>
          </li>
          <li className="py-3 grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-4">
            <div className="sm:col-span-4 font-semibold text-stone-900 dark:text-stone-100">
              <span className="font-mono text-stone-400 mr-2">2.</span>Save &amp; export rules
            </div>
            <p className="sm:col-span-8 text-stone-600 dark:text-stone-400">
              Turn approved fixes into paste-ready AI rules, CSV spreadsheets, or test files.
            </p>
          </li>
          <li className="py-3 grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-4">
            <div className="sm:col-span-4 font-semibold text-stone-900 dark:text-stone-100">
              <span className="font-mono text-stone-400 mr-2">3.</span>Verify improvements
            </div>
            <p className="sm:col-span-8 text-stone-600 dark:text-stone-400">
              Batch-check drafts offline or compare prompts with Ollama / OpenAI.
            </p>
          </li>
        </ol>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSeedSampleWorkspace()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white px-3.5 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <DatabaseZap className="w-3.5 h-3.5 shrink-0" />
            Load Sample Dataset (5 Desks)
          </button>
          <a
            href={appRoute('sandbox')}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#d2d2d7] dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs font-medium hover:bg-[#f5f5f7] dark:hover:bg-zinc-800 transition whitespace-nowrap"
          >
            Practice Sandbox
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          </a>
          <button
            type="button"
            disabled={syncingTeam}
            onClick={() => void handleSyncTeamInbox()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#d2d2d7] dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-xs font-medium text-[#1d1d1f] dark:text-zinc-200 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800 cursor-pointer transition whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncingTeam ? 'animate-spin' : ''}`} />
            {teamSyncReady ? 'Pull Team Inbox' : 'Free Team Sync'}
          </button>
          <button
            type="button"
            onClick={onOpenGuide}
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium text-[#6e6e73] dark:text-zinc-400 hover:text-[#1d1d1f] dark:hover:text-zinc-100 cursor-pointer whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            30-Second Guide
          </button>
        </div>
      </div>
    );
  }

  const activeFilterCount = (domainFilter !== 'all' ? 1 : 0) + (tagFilter !== 'all' ? 1 : 0);

  return (
    <div className="space-y-6">
      {/* Spacious Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Review Captured Edits</h1>
          <p className="text-sm text-zinc-500 mt-1">
            Inspect what changed, hide any leftover names, and turn recurring fixes into prompt
            rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={syncingTeam}
            onClick={() => void handleSyncTeamInbox()}
            title={
              teamSyncReady
                ? 'Pull redacted edits from your connected Team Sync inbox'
                : 'Connect a free Google Sheet, Webhook, or private GitHub repo in Settings'
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 px-3 py-1.5 text-xs font-medium hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer disabled:opacity-50 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-stone-500 ${syncingTeam ? 'animate-spin' : ''}`} />
            {syncingTeam
              ? 'Syncing...'
              : teamSyncReady
                ? 'Sync Team Inbox'
                : 'Team Sync'}
          </button>

          {feedback && (
            <div className="rounded-md border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-3.5 py-1.5 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-3">
              <span>{feedback}</span>
              <button
                type="button"
                onClick={onJumpToDatasets}
                className="underline font-semibold cursor-pointer shrink-0"
              >
                Go to Test Sets
              </button>
              <button
                type="button"
                aria-label="Dismiss message"
                onClick={() => setFeedback(null)}
                className="opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Queue Sidebar */}
        <aside className="lg:col-span-4 rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] flex flex-col overflow-hidden">
          <div className="p-3.5 border-b border-zinc-200/80 dark:border-white/[0.07] space-y-3">
            <div className="flex flex-wrap items-center gap-1 bg-[#f5f5f7] dark:bg-white/[0.04] p-1 rounded-lg">
              {(
                [
                  { id: 'pending', label: 'Inbox' },
                  { id: 'approved', label: 'Saved' },
                  { id: 'one_off', label: 'One-Off' },
                  { id: 'archived', label: 'Archive' },
                  { id: 'all', label: 'All' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`flex-1 min-w-fit px-2 py-1.5 rounded-md text-[11px] font-medium transition cursor-pointer text-center whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-white text-[#1d1d1f] shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                      : 'text-[#6e6e73] dark:text-zinc-400 hover:text-[#1d1d1f] dark:hover:text-zinc-200'
                  }`}
                >
                  {`${tab.label} (${counts[tab.id]})`}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search edits..."
                  className="w-full rounded-xl border border-zinc-200/90 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.03] pl-8 pr-3 py-2 text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowFilters((prev) => !prev)}
                aria-expanded={showFilters}
                title="Filter by website or mistake category"
                className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-medium transition cursor-pointer shrink-0 ${
                  showFilters || activeFilterCount > 0
                    ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                    : 'border-zinc-200/90 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.05]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                {activeFilterCount > 0 && <span className="font-mono text-[10px]">{activeFilterCount}</span>}
              </button>
            </div>

            {showFilters && (
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <select
                  aria-label="Filter by website"
                  value={domainFilter}
                  onChange={(e) => setDomainFilter(e.target.value)}
                  className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Websites ({domainCounts.length})</option>
                  {availableDomains.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by mistake type"
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value as 'all' | ErrorTag)}
                  className="rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Categories</option>
                  {ERROR_TAG_META.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="divide-y divide-zinc-100 dark:divide-white/[0.05] max-h-[680px] overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="p-6 text-center space-y-3">
                {statusFilter === 'pending' &&
                counts.pending === 0 &&
                !searchQuery.trim() &&
                domainFilter === 'all' &&
                tagFilter === 'all' ? (
                  <>
                    <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                      Inbox clear
                    </p>
                    <p className="text-xs text-zinc-500">
                      All captured edits have been reviewed. View your saved examples or export your
                      test set next.
                    </p>
                    <div className="flex flex-col gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setStatusFilter('approved')}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
                      >
                        View Saved ({counts.approved})
                      </button>
                      <button
                        type="button"
                        onClick={onJumpToDatasets}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                      >
                        Go to Test Sets &amp; Export
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                      No matching edits
                    </p>
                    <p className="text-xs text-zinc-500">
                      Try clearing your search or switching filters above.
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
                        ? 'bg-zinc-100 dark:bg-zinc-900/90 border-l-2 border-l-zinc-900 dark:border-l-zinc-100'
                        : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="inline-flex items-center rounded bg-zinc-200/80 dark:bg-zinc-800 px-1.5 py-0.5 text-[11px] font-mono text-zinc-700 dark:text-zinc-300">
                        {item.sourceDomain}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-500">
                        {`Rewrote ${Math.round(item.changeRatio * 100)}%`}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-800 dark:text-zinc-200 line-clamp-2 font-medium">
                      {item.customerContext || item.humanFinal}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                      <span className="truncate">
                        {item.capturedBy ? `${item.capturedBy} · ` : ''}
                        {formatRelativeTime(item.createdAt)}
                      </span>
                      <span className="text-emerald-600 dark:text-emerald-400 shrink-0">
                        {item.redactionReport.totalRedacted > 0
                          ? `${item.redactionReport.totalRedacted} details hidden`
                          : 'Clean'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Inspection & Approval Pane */}
        <section className="lg:col-span-8 rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] p-6 sm:p-7 space-y-6">
          {!activeCapture ? (
            <div className="py-16 text-center space-y-2">
              <Inbox className="w-6 h-6 mx-auto text-zinc-400" />
              <h2 className="text-sm font-semibold">Select an edit on the left</h2>
              <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                Pick any captured message to inspect what changed and approve it into a test set.
              </p>
            </div>
          ) : (
            <>
              {/* Compact Header & Privacy Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-zinc-200/80 dark:border-white/[0.07]">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-300 dark:border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {activeCapture.redactionReport.totalRedacted} personal detail
                    {activeCapture.redactionReport.totalRedacted === 1 ? '' : 's'} auto-hidden
                  </span>
                  <span className="text-[11px] font-mono text-zinc-500">
                    {activeCapture.sourceDomain} · {formatRelativeTime(activeCapture.createdAt)}
                  </span>
                  {activeCapture.capturedBy && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-700 dark:text-zinc-300">
                      <User className="w-3 h-3 text-zinc-500" />
                      {activeCapture.capturedBy}
                    </span>
                  )}
                  {activeCapture.captureSource === 'pasted_draft' && (
                    <span
                      title="Captured from an AI draft pasted into the composer (works even when agents draft in ChatGPT or Claude)"
                      className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-600 dark:text-zinc-400"
                    >
                      <ClipboardPaste className="w-3 h-3" />
                      Pasted AI Draft
                    </span>
                  )}
                </div>

                {/* Quick Name Scrub Chips + Progressive Disclosure Toggle */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {detectedNames.map((name) => (
                    <button
                      key={name}
                      type="button"
                      disabled={busy}
                      onClick={() => void handleManualScrub(name, 'NAME')}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-2 py-1 text-[11px] font-medium hover:bg-emerald-500/20 cursor-pointer"
                      title={`Replace "${name}" with [NAME_*] everywhere in this capture`}
                    >
                      <Eraser className="w-3 h-3" />
                      Hide &quot;{name}&quot;
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setCustomRedactOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-800 px-2 py-1 text-[11px] text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Hide custom word
                  </button>
                </div>
              </div>

              {/* Optional Custom Redaction Drawer (collapsed by default for clean UI) */}
              {customRedactOpen && (
                <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-3 flex flex-wrap items-center gap-2">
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
                    placeholder="Type a name, street address, or secret..."
                    className="flex-1 min-w-[180px] rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-xs"
                  />
                  <select
                    aria-label="Replacement label"
                    value={manualScrubKind}
                    onChange={(e) =>
                      setManualScrubKind(e.target.value as 'NAME' | 'ADDRESS' | 'TERM')
                    }
                    className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2 py-1.5 text-xs font-mono"
                  >
                    <option value="NAME">[NAME]</option>
                    <option value="ADDRESS">[ADDRESS]</option>
                    <option value="TERM">[TERM]</option>
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={addScrubToBlocklist}
                      onChange={(e) => setAddScrubToBlocklist(e.target.checked)}
                    />
                    <span>Always hide</span>
                  </label>
                  <button
                    type="button"
                    disabled={!manualScrubInput.trim() || busy}
                    onClick={() => void handleManualScrub(manualScrubInput)}
                    className="rounded-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-40"
                  >
                    Hide
                  </button>
                </div>
              )}

              {/* 1. Customer Message */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                    Customer Message
                  </h2>
                  {activeCapture.customerContext.includes('[Latest message]') && (
                    <span className="inline-flex items-center rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:text-zinc-300">
                      {`Thread context (${
                        (activeCapture.customerContext.match(/\[(?:Earlier #\d+|Latest message)\]/g)
                          ?.length ?? 2)
                      } messages)`}
                    </span>
                  )}
                </div>
                <div className="rounded-xl border border-zinc-200/70 dark:border-white/[0.06] bg-zinc-50/70 dark:bg-white/[0.025] p-4 text-sm leading-relaxed text-zinc-700 dark:text-zinc-200 whitespace-pre-wrap">
                  {activeCapture.customerContext}
                </div>
              </div>

              {/* 2. Word-Level Diff */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                    {`What Changed (Rewrote ${Math.round(activeCapture.changeRatio * 100)}% of draft)`}
                  </h2>
                </div>
                <DiffViewer
                  hunks={activeCapture.diffHunks}
                  changeRatio={activeCapture.changeRatio}
                  captureId={activeCapture.id}
                />

                {groundingReport?.hasUngroundedFacts && (
                  <div
                    role="status"
                    className="rounded-lg border border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/[0.08] px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-200 space-y-1"
                  >
                    <div className="font-semibold flex items-center gap-1.5 text-[11px]">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>
                        External lookup detail added (skipped from fine-tuning exports by default)
                      </span>
                    </div>
                    <p className="text-[11px] opacity-90 leading-relaxed">
                      {groundingReport.summary} This edit still compiles into prompt rules, while
                      fine-tuning exports skip it by default so AI models do not learn to guess
                      external lookup numbers.
                    </p>
                  </div>
                )}
              </div>

              {/* 3. Classify & Save (Clean Hairline Section instead of heavy nested box) */}
              <div className="pt-6 border-t border-zinc-200/80 dark:border-white/[0.08] space-y-5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      Why did the AI get this wrong?
                    </h2>
                    <span className="text-[11px] text-zinc-500 hidden sm:inline">
                      Keys: J/K next · 1-6 tag · Enter save
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ERROR_TAG_META.map((tag) => {
                      const active = selectedTags.includes(tag.id);
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          title={tag.description}
                          onClick={() => toggleTag(tag.id)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                            active
                              ? 'bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100'
                              : 'bg-white dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 dark:hover:border-zinc-600'
                          }`}
                        >
                          {active && <Check className="w-3 h-3" />}
                          <span>{tag.label}</span>
                          <span
                            className={`text-[10px] font-mono ${
                              active
                                ? 'text-zinc-300 dark:text-zinc-600'
                                : 'text-zinc-400 dark:text-zinc-500'
                            }`}
                          >
                            {tag.shortcut}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {selectedTags.includes('custom') && (
                    <input
                      type="text"
                      value={customTag}
                      onChange={(e) => setCustomTag(e.target.value)}
                      placeholder="Custom category (e.g., VIP Escalation)"
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs"
                    />
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                      Rule note (optional)
                    </label>
                    <input
                      type="text"
                      value={qaNote}
                      onChange={(e) => setQaNote(e.target.value)}
                      placeholder="e.g., Return window is 30 days, not 14"
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="review-rule-scope"
                      className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400"
                    >
                      Rule Scope
                    </label>
                    <select
                      id="review-rule-scope"
                      value={selectedScope}
                      onChange={(e) => setSelectedScope(e.target.value as RuleScope)}
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
                    >
                      {RULE_SCOPE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                      Save to Test Set
                    </label>
                    <select
                      value={targetDatasetId}
                      onChange={(e) => setTargetDatasetId(e.target.value)}
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
                    >
                      {datasets.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.version}) · {d.cases.length} cases
                        </option>
                      ))}
                      <option value="__new__">+ Create New Test Set</option>
                    </select>
                    {targetDatasetId === '__new__' && (
                      <input
                        type="text"
                        value={newDatasetName}
                        onChange={(e) => setNewDatasetName(e.target.value)}
                        placeholder="New test set name"
                        className="mt-1.5 w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs"
                      />
                    )}
                  </div>
                </div>

                {/* Live Rule Conflict & Golden Regression Check (Blocking vs Soft Warning) */}
                {conflictReport && (conflictReport.checkedCasesCount > 0 || conflictReport.hasIssues) && (
                  <div
                    role={conflictReport.hasBlockingConflicts ? 'alert' : 'status'}
                    className={`rounded-lg border px-3.5 py-2.5 text-xs space-y-2 ${
                      conflictReport.hasBlockingConflicts
                        ? 'border-rose-500/45 bg-rose-500/[0.08] text-rose-950 dark:text-rose-200'
                        : conflictReport.hasIssues
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                          : 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    {!conflictReport.hasIssues ? (
                      <div className="flex items-center gap-1.5 text-[11px] font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>
                          Golden check: {conflictReport.goldenPassedCount}/
                          {conflictReport.goldenTotalCount} existing golden repl
                          {conflictReport.goldenTotalCount === 1 ? 'y' : 'ies'} still pass with 0
                          conflicts in {selectedTargetDataset?.name}.
                        </span>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2 flex-wrap font-semibold text-[11px]">
                          <span className="inline-flex items-center gap-1.5">
                            {conflictReport.hasBlockingConflicts ? (
                              <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            )}
                            <span>
                              {conflictReport.hasBlockingConflicts
                                ? `Blocking conflict: ${conflictReport.blockingCount} hard conflict${
                                    conflictReport.blockingCount === 1 ? '' : 's'
                                  }${
                                    conflictReport.warningCount > 0
                                      ? ` + ${conflictReport.warningCount} warning${
                                          conflictReport.warningCount === 1 ? '' : 's'
                                        }`
                                      : ''
                                  }`
                                : `Soft warning: ${conflictReport.warningCount} warning${
                                    conflictReport.warningCount === 1 ? '' : 's'
                                  } (non-blocking)`}
                            </span>
                          </span>
                          {conflictReport.goldenTotalCount > 0 && (
                            <span className="font-mono text-[10px]">
                              Golden pass: {conflictReport.goldenPassedCount}/
                              {conflictReport.goldenTotalCount}
                            </span>
                          )}
                        </div>
                        <ul className="space-y-1 text-[11px]">
                          {conflictReport.contradictions.map((item, idx) => (
                            <li key={`c-${idx}`} className="flex items-start gap-1.5">
                              <span
                                className={`mt-0.5 rounded px-1.5 py-0.25 font-mono text-[9.5px] font-semibold uppercase shrink-0 ${
                                  item.severity === 'blocking'
                                    ? 'bg-rose-600 text-white'
                                    : 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                                }`}
                              >
                                {item.severity === 'blocking' ? 'Blocking' : 'Warning'}
                              </span>
                              <span>{item.summary}</span>
                            </li>
                          ))}
                          {conflictReport.goldenRegressions.map((item, idx) => (
                            <li key={`g-${idx}`} className="flex items-start gap-1.5">
                              <span
                                className={`mt-0.5 rounded px-1.5 py-0.25 font-mono text-[9.5px] font-semibold uppercase shrink-0 ${
                                  item.severity === 'blocking'
                                    ? 'bg-rose-600 text-white'
                                    : 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                                }`}
                              >
                                {item.severity === 'blocking' ? 'Blocking' : 'Warning'}
                              </span>
                              <span>{item.summary}</span>
                            </li>
                          ))}
                          {conflictReport.oneOffWarnings.map((item, idx) => (
                            <li key={`o-${idx}`} className="flex items-start gap-1.5">
                              <span className="mt-0.5 rounded bg-amber-500/20 px-1.5 py-0.25 font-mono text-[9.5px] font-semibold uppercase text-amber-900 dark:text-amber-200 shrink-0">
                                Warning
                              </span>
                              <span>{item.summary}</span>
                            </li>
                          ))}
                        </ul>

                        {conflictReport.hasBlockingConflicts ? (
                          <div className="pt-2 border-t border-rose-500/25 space-y-2 text-[11px]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="opacity-85">
                                Switch Rule Scope above if these belong to different channels, or
                                log an override:
                              </span>
                              <label className="inline-flex items-center gap-1.5 font-medium cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={overrideBlockingConflict}
                                  onChange={(e) => setOverrideBlockingConflict(e.target.checked)}
                                />
                                <span>Override blocking conflict</span>
                              </label>
                            </div>
                            {overrideBlockingConflict && (
                              <div className="space-y-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <input
                                    type="text"
                                    aria-label="Override reason"
                                    value={overrideReason}
                                    onChange={(e) => setOverrideReason(e.target.value)}
                                    placeholder="Required: why are you overriding this rule? (logged on overridden rule)"
                                    className="flex-1 min-w-[200px] rounded-md border border-rose-500/40 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-[11px] text-zinc-900 dark:text-zinc-100"
                                  />
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[10px] opacity-80">Quick reasons:</span>
                                  {['Policy updated', 'Temporary promo', 'VIP exception'].map(
                                    (preset) => (
                                      <button
                                        key={preset}
                                        type="button"
                                        onClick={() => setOverrideReason(preset)}
                                        className="rounded border border-rose-500/35 bg-white/80 dark:bg-zinc-950/80 px-2 py-0.5 text-[10px] font-medium hover:bg-white dark:hover:bg-zinc-900 cursor-pointer"
                                      >
                                        {preset}
                                      </button>
                                    ),
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          (conflictReport.contradictions.length > 0 ||
                            conflictReport.goldenRegressions.length > 0) && (
                            <div className="pt-2 border-t border-amber-500/25 space-y-1.5 text-[11px]">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                  type="text"
                                  aria-label="Soft override reason"
                                  value={overrideReason}
                                  onChange={(e) => setOverrideReason(e.target.value)}
                                  placeholder="Optional note: why override this cross-scope rule? (logged for drift tracking)"
                                  className="flex-1 min-w-[200px] rounded-md border border-amber-500/35 bg-white dark:bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-900 dark:text-zinc-100"
                                />
                                {['Different channel', 'Policy updated', 'VIP exception'].map(
                                  (preset) => (
                                    <button
                                      key={preset}
                                      type="button"
                                      onClick={() => setOverrideReason(preset)}
                                      className="rounded border border-amber-500/35 bg-white/80 dark:bg-zinc-950/80 px-2 py-0.5 text-[10px] font-medium hover:bg-white dark:hover:bg-zinc-900 cursor-pointer"
                                    >
                                      {preset}
                                    </button>
                                  ),
                                )}
                              </div>
                            </div>
                          )
                        )}
                      </>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleMarkOneOff()}
                      disabled={busy}
                      title="Keep as a one-off exception without turning it into a prompt rule (prevents overfitting)"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-50"
                    >
                      <Ban className="w-3.5 h-3.5 text-zinc-500" />
                      One-Off (No Rule)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleArchive()}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-50"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      Archive
                    </button>
                    {!confirmDeleteCap ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCapId(activeCapture.id)}
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs">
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
                          onClick={() => setConfirmDeleteCapId(null)}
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
                    disabled={busy || isApprovalBlocked}
                    className={`inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed ${
                      isApprovalBlocked
                        ? 'bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400'
                        : conflictReport?.hasBlockingConflicts
                          ? 'bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-50'
                          : conflictReport?.hasIssues
                            ? 'bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-50'
                            : 'bg-[#0071e3] hover:bg-[#0066cc] text-white disabled:opacity-50'
                    }`}
                  >
                    {isApprovalBlocked ? (
                      <>
                        <ShieldAlert className="w-4 h-4" />
                        {`Approval Blocked (${conflictReport?.blockingCount ?? 0})`}
                      </>
                    ) : conflictReport?.hasBlockingConflicts ? (
                      <>
                        <ShieldAlert className="w-4 h-4" />
                        {`Override & Approve (${conflictReport.blockingCount})`}
                      </>
                    ) : conflictReport?.hasIssues ? (
                      <>
                        <AlertTriangle className="w-4 h-4" />
                        {`Approve with Warning (${conflictReport.warningCount})`}
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        Approve &amp; Add to Test Set
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
