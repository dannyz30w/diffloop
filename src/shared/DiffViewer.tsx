import type { DiffHunk } from '../core/types';

interface DiffViewerProps {
  hunks: DiffHunk[];
  compact?: boolean;
}

export function DiffViewer({ hunks, compact = false }: DiffViewerProps) {
  if (!hunks || hunks.length === 0) {
    return (
      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 text-xs text-zinc-500">
        No word-level changes recorded.
      </div>
    );
  }

  return (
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
  );
}
