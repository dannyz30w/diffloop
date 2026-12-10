import { useEffect, useState } from 'react';
import { Columns2, Rows2 } from 'lucide-react';
import type { DiffHunk } from '../core/types';

interface DiffViewerProps {
  hunks: DiffHunk[];
  changeRatio?: number;
  captureId?: string;
  compact?: boolean;
  showViewToggle?: boolean;
}

export function DiffViewer({
  hunks,
  changeRatio,
  captureId,
  compact = false,
  showViewToggle,
}: DiffViewerProps) {
  const defaultMode: 'inline' | 'split' =
    typeof changeRatio === 'number' && changeRatio > 0.65 ? 'split' : 'inline';

  const [viewMode, setViewMode] = useState<'inline' | 'split'>(defaultMode);

  useEffect(() => {
    setViewMode(typeof changeRatio === 'number' && changeRatio > 0.65 ? 'split' : 'inline');
  }, [captureId, changeRatio]);

  if (!hunks || hunks.length === 0) {
    return (
      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 text-xs text-zinc-500">
        No word-level changes recorded.
      </div>
    );
  }

  const canToggle = showViewToggle ?? !compact;

  return (
    <div className="space-y-2">
      {canToggle && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-zinc-500">
            {typeof changeRatio === 'number' && changeRatio > 0.65 && viewMode === 'split'
              ? 'Heavy rewrite (>65%) — showing Side-by-Side view'
              : viewMode === 'split'
                ? 'Side-by-Side comparison'
                : 'Inline word-level diff'}
          </span>

          <div
            role="group"
            aria-label="Diff view mode"
            className="inline-flex items-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900 p-0.5 text-[11px]"
          >
            <button
              type="button"
              onClick={() => setViewMode('inline')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500 ${
                viewMode === 'inline'
                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              <Rows2 className="w-3 h-3" />
              Inline
            </button>
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500 ${
                viewMode === 'split'
                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              <Columns2 className="w-3 h-3" />
              Side-by-Side
            </button>
          </div>
        </div>
      )}

      {viewMode === 'inline' ? (
        <div
          className={`rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60 font-mono whitespace-pre-wrap leading-relaxed ${
            compact ? 'p-2.5 text-xs' : 'p-4 text-[13px]'
          }`}
        >
          {hunks.map((hunk, idx) => {
            if (hunk.added) {
              return (
                <ins
                  key={idx}
                  className="no-underline rounded px-0.5 bg-emerald-500/20 text-emerald-900 dark:text-emerald-200 border-b border-emerald-500/50"
                >
                  {hunk.value}
                </ins>
              );
            }
            if (hunk.removed) {
              return (
                <del
                  key={idx}
                  className="rounded px-0.5 bg-rose-500/20 text-rose-900 dark:text-rose-200 line-through decoration-rose-500/70"
                >
                  {hunk.value}
                </del>
              );
            }
            return (
              <span key={idx} className="text-zinc-700 dark:text-zinc-300">
                {hunk.value}
              </span>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Left Pane: Original AI Draft */}
          <div className="rounded-lg border border-rose-500/25 bg-rose-500/[0.03] dark:bg-rose-500/[0.04] overflow-hidden flex flex-col">
            <div className="px-3 py-1.5 border-b border-rose-500/20 bg-rose-500/[0.06] text-[11px] font-semibold text-rose-700 dark:text-rose-300">
              AI Draft (Before)
            </div>
            <div
              className={`font-mono whitespace-pre-wrap leading-relaxed flex-1 ${
                compact ? 'p-2.5 text-xs' : 'p-3.5 text-[13px]'
              }`}
            >
              {hunks.map((hunk, idx) => {
                if (hunk.added) return null;
                if (hunk.removed) {
                  return (
                    <del
                      key={idx}
                      className="rounded px-0.5 bg-rose-500/20 text-rose-900 dark:text-rose-200 line-through decoration-rose-500/60"
                    >
                      {hunk.value}
                    </del>
                  );
                }
                return (
                  <span key={idx} className="text-zinc-700 dark:text-zinc-300">
                    {hunk.value}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Right Pane: Human Final Sent */}
          <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.03] dark:bg-emerald-500/[0.04] overflow-hidden flex flex-col">
            <div className="px-3 py-1.5 border-b border-emerald-500/20 bg-emerald-500/[0.06] text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              Human Final Sent (After)
            </div>
            <div
              className={`font-mono whitespace-pre-wrap leading-relaxed flex-1 ${
                compact ? 'p-2.5 text-xs' : 'p-3.5 text-[13px]'
              }`}
            >
              {hunks.map((hunk, idx) => {
                if (hunk.removed) return null;
                if (hunk.added) {
                  return (
                    <ins
                      key={idx}
                      className="no-underline rounded px-0.5 bg-emerald-500/20 text-emerald-900 dark:text-emerald-200 border-b border-emerald-500/50"
                    >
                      {hunk.value}
                    </ins>
                  );
                }
                return (
                  <span key={idx} className="text-zinc-700 dark:text-zinc-300">
                    {hunk.value}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
