import { useCallback, useEffect, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ExternalLink,
  Moon,
  Power,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  getSettings,
  listCaptures,
  saveSettings,
  subscribeWorkspaceSync,
} from '../core/storage';
import type { CapturedDiff, WorkspaceSettings } from '../core/types';
import { applyThemeClass, formatRelativeTime } from '../shared/uiUtils';

export function SidepanelApp() {
  const [settings, setSettings] = useState<WorkspaceSettings | null>(null);
  const [recentCaptures, setRecentCaptures] = useState<CapturedDiff[]>([]);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [cfg, caps] = await Promise.all([getSettings(), listCaptures()]);
    setSettings(cfg);
    setRecentCaptures(caps.slice(0, 5));
    applyThemeClass(cfg.theme);
  }, []);

  useEffect(() => {
    void loadData();
    return subscribeWorkspaceSync(() => {
      void loadData();
    });
  }, [loadData]);

  async function toggleCapture(): Promise<void> {
    if (!settings) return;
    await saveSettings({ captureEnabled: !settings.captureEnabled });
    await loadData();
  }

  async function toggleTheme(): Promise<void> {
    if (!settings) return;
    const next = settings.theme === 'dark' ? 'light' : 'dark';
    applyThemeClass(next);
    await saveSettings({ theme: next });
    await loadData();
  }

  async function sendToActiveTab(
    type: 'DIFFLOOP_TRIGGER_SNAPSHOT' | 'DIFFLOOP_TRIGGER_CAPTURE',
  ): Promise<void> {
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
      setActionMsg('Extension tab messaging unavailable in standalone preview.');
      return;
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      setActionMsg('No active browser tab found.');
      return;
    }
    try {
      const response = await chrome.tabs.sendMessage(tab.id, { type });
      if (response?.ok) {
        setActionMsg(
          type === 'DIFFLOOP_TRIGGER_SNAPSHOT'
            ? 'Snapshotted AI draft from active tab.'
            : 'Captured edit & scrubbed PII locally.',
        );
        await loadData();
      } else {
        setActionMsg('No editable AI draft found on active tab (check allowlist).');
      }
    } catch {
      setActionMsg('Content agent not injected on this tab. Grant host permission first.');
    }
  }

  function openWorkbench(): void {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create && chrome.runtime?.getURL) {
      void chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
      return;
    }
    window.open('./dashboard.html', '_blank', 'noopener');
  }

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-100 p-4 space-y-4">
      <header className="flex items-center justify-between pb-3 border-b border-zinc-200 dark:border-zinc-800">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center font-mono text-[11px] font-bold">
            ΔL
          </div>
          <span className="text-sm font-bold tracking-tight">DiffLoop</span>
        </div>

        <button
          type="button"
          onClick={() => void toggleTheme()}
          className="rounded-md border border-zinc-200 dark:border-zinc-800 p-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
        >
          {settings?.theme === 'dark' ? (
            <Sun className="w-3.5 h-3.5" />
          ) : (
            <Moon className="w-3.5 h-3.5" />
          )}
        </button>
      </header>

      {/* Capture Toggle & PII Shield Status */}
      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold">Passive Capture</span>
          <button
            type="button"
            onClick={() => void toggleCapture()}
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition ${
              settings?.captureEnabled
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
            }`}
          >
            <Power className="w-3 h-3" />
            {settings?.captureEnabled ? 'ON' : 'OFF'}
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-emerald-700 dark:text-emerald-300">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>On-Device PII Redaction Shield Active</span>
        </div>
      </div>

      {/* Quick Triggers */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => void sendToActiveTab('DIFFLOOP_TRIGGER_SNAPSHOT')}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
        >
          <Camera className="w-3.5 h-3.5" />
          Snapshot AI Draft
        </button>
        <button
          type="button"
          onClick={() => void sendToActiveTab('DIFFLOOP_TRIGGER_CAPTURE')}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-2 text-xs font-semibold cursor-pointer"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          Capture Now
        </button>
      </div>

      {actionMsg && (
        <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 px-3 py-2 text-[11px]">
          {actionMsg}
        </div>
      )}

      <button
        type="button"
        onClick={openWorkbench}
        className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 px-3 py-2.5 text-xs font-semibold cursor-pointer"
      >
        Open Full QA Workbench
        <ExternalLink className="w-3.5 h-3.5" />
      </button>

      {/* Last 5 Captures */}
      <div className="space-y-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
          Recent Captures ({recentCaptures.length})
        </h2>
        {recentCaptures.length === 0 ? (
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-4 text-center text-[11px] text-zinc-500">
            No captures yet. Use Alt+Shift+D on an AI draft, edit it, and hit Send.
          </div>
        ) : (
          <div className="space-y-2">
            {recentCaptures.map((cap) => (
              <div
                key={cap.id}
                className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 p-2.5 space-y-1"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-mono text-zinc-600 dark:text-zinc-400">
                    {cap.sourceDomain}
                  </span>
                  <span className="font-mono text-emerald-600 dark:text-emerald-400">
                    {Math.round(cap.changeRatio * 100)}% • {formatRelativeTime(cap.createdAt)}
                  </span>
                </div>
                <p className="text-xs line-clamp-2 text-zinc-800 dark:text-zinc-200">
                  {cap.humanFinal}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
