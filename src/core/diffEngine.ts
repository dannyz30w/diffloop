import { diffWordsWithSpace } from 'diff';
import type { DiffHunk } from './types';

export function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

export interface ComputedDiff {
  diffHunks: DiffHunk[];
  changeRatio: number;
  changedChars: number;
}

export function computeDiff(aiDraft: string, humanFinal: string): ComputedDiff {
  const normAi = normalizeText(aiDraft);
  const normHuman = normalizeText(humanFinal);

  if (normAi === normHuman) {
    return {
      diffHunks: normAi.length > 0 ? [{ value: normAi }] : [],
      changeRatio: 0,
      changedChars: 0,
    };
  }

  const rawChanges = diffWordsWithSpace(normAi, normHuman);
  const diffHunks: DiffHunk[] = rawChanges.map((part) => {
    const hunk: DiffHunk = { value: part.value };
    if (part.added) hunk.added = true;
    if (part.removed) hunk.removed = true;
    return hunk;
  });

  let addedChars = 0;
  let removedChars = 0;
  let hasUnchangedWord = false;
  for (const hunk of diffHunks) {
    if (hunk.added) addedChars += hunk.value.length;
    else if (hunk.removed) removedChars += hunk.value.length;
    else if (/\S/.test(hunk.value)) hasUnchangedWord = true;
  }

  const denominator = Math.max(normAi.length, normHuman.length, 1);
  if (!hasUnchangedWord) {
    return {
      diffHunks,
      changeRatio: 1,
      changedChars: denominator,
    };
  }

  const changedChars = Math.max(addedChars, removedChars);
  const ratio = Math.min(1, Math.max(0, Number((changedChars / denominator).toFixed(4))));

  return {
    diffHunks,
    changeRatio: ratio,
    changedChars,
  };
}

export function shouldCapture(
  aiDraft: string,
  humanFinal: string,
  minRatio = 0.05,
  forcePin = false,
): boolean {
  const normAi = normalizeText(aiDraft);
  const normHuman = normalizeText(humanFinal);

  if (normAi === normHuman) {
    return false;
  }
  if (forcePin) {
    return true;
  }
  const { changeRatio } = computeDiff(normAi, normHuman);
  return changeRatio >= minRatio;
}
