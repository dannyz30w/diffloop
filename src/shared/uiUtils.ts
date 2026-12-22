import type { ErrorTag } from '../core/types';

export const ERROR_TAG_META: Array<{
  id: ErrorTag;
  label: string;
  shortcut: string;
  description: string;
}> = [
  {
    id: 'wrong_policy',
    label: 'Wrong Policy',
    shortcut: '1',
    description: 'Outdated or incorrect company rule / eligibility window',
  },
  {
    id: 'hallucinated_fact',
    label: 'Hallucinated Fact',
    shortcut: '2',
    description: 'Invented tracking info, feature, or price',
  },
  {
    id: 'wrong_tone',
    label: 'Wrong Tone',
    shortcut: '3',
    description: 'Robotic, defensive, or off-brand phrasing',
  },
  {
    id: 'missing_step',
    label: 'Missing Step',
    shortcut: '4',
    description: 'Skipped required verification, timeline, or action',
  },
  {
    id: 'formatting',
    label: 'Formatting',
    shortcut: '5',
    description: 'Wall of text, bad bullets, or broken template',
  },
  {
    id: 'custom',
    label: 'Custom',
    shortcut: '6',
    description: 'Team-specific SOP nuance',
  },
];

export function applyThemeClass(theme: 'dark' | 'light'): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback to execCommand copy below.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString();
}
