import { useCallback, useEffect, useState } from 'react';
import {
  Database,
  ExternalLink,
  FlaskConical,
  Inbox,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import {
  getSettings,
  listCaptures,
  listDatasets,
  listEvalRuns,
  saveSettings,
  subscribeWorkspaceSync,
} from '../core/storage';
import type {
  CapturedDiff,
  EvalDataset,
  EvalRunResult,
  WorkspaceSettings,
} from '../core/types';
import { applyThemeClass } from '../shared/uiUtils';
import { DatasetsTab } from './DatasetsTab';
import { RegressionLabTab } from './RegressionLabTab';
import { ReviewQueueTab } from './ReviewQueueTab';
import { SettingsTab } from './SettingsTab';

type TabKey = 'review' | 'datasets' | 'regression' | 'settings';

export function DashboardApp() {
  const [activeTab, setActiveTab] = useState<TabKey>('review');
  const [captures, setCaptures] = useState<CapturedDiff[]>([]);
  const [datasets, setDatasets] = useState<EvalDataset[]>([]);
  const [evalRuns, setEvalRuns] = useState<EvalRunResult[]>([]);
  const [settings, setSettings] = useState<WorkspaceSettings | null>(null);

  const loadAll = useCallback(async () => {
    const [caps, ds, runs, cfg] = await Promise.all([
      listCaptures(),
      listDatasets(),
      listEvalRuns(),
      getSettings(),
    ]);
    setCaptures(caps);
    setDatasets(ds);
    setEvalRuns(runs);
    setSettings(cfg);
    applyThemeClass(cfg.theme);
  }, []);

  useEffect(() => {
    void loadAll();
    return subscribeWorkspaceSync(() => {
      void loadAll();
    });
  }, [loadAll]);

  async function toggleTheme(): Promise<void> {
    if (!settings) return;
    const next = settings.theme === 'dark' ? 'light' : 'dark';
    applyThemeClass(next);
    await saveSettings({ theme: next });
    await loadAll();
  }

  const pendingCount = captures.filter((c) => c.status === 'pending').length;
  const isExtension = typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-950 dark:bg-zinc-950 dark:text-zinc-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-zinc-200 dark:border-zinc-800 bg-white/90 dark:bg-zinc-950/90 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 shrink-0">
            {isExtension ? (
              <button
                type="button"
                onClick={() => setActiveTab('review')}
                className="flex items-center gap-3 cursor-pointer"
              >
                <div className="w-7 h-7 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center font-mono text-xs font-bold">
                  ΔL
                </div>
                <span className="text-sm font-bold tracking-tight whitespace-nowrap">DiffLoop</span>
              </button>
            ) : (
              <a
                href="./index.html"
                className="flex items-center gap-3 hover:opacity-85 transition"
                title="Back to DiffLoop overview"
              >
                <div className="w-7 h-7 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center font-mono text-xs font-bold">
                  ΔL
                </div>
                <span className="text-sm font-bold tracking-tight whitespace-nowrap">DiffLoop</span>
              </a>
            )}
            <span className="hidden lg:inline-flex items-center rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] whitespace-nowrap text-zinc-500">
              v1.2 · IndexedDB
            </span>
          </div>

          {/* 4 Tabs */}
          <nav className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {(
              [
                { id: 'review', label: `Review Queue (${pendingCount})`, icon: Inbox },
                { id: 'datasets', label: 'Datasets & Exports', icon: Database },
                { id: 'regression', label: 'Regression Lab', icon: FlaskConical },
                { id: 'settings', label: 'Settings', icon: Settings },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition cursor-pointer ${
                    active
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href="./demo.html"
              className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-800 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap hover:bg-zinc-100 dark:hover:bg-zinc-900"
            >
              Sandbox
              <ExternalLink className="w-3 h-3" />
            </a>
            <button
              type="button"
              onClick={() => void toggleTheme()}
              className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
              title="Toggle light/dark theme"
            >
              {settings?.theme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {!settings ? (
          <div className="py-20 text-center text-xs text-zinc-500">
            Loading local IndexedDB workspace...
          </div>
        ) : (
          <>
            {activeTab === 'review' && (
              <ReviewQueueTab
                captures={captures}
                datasets={datasets}
                onRefresh={loadAll}
                onJumpToDatasets={() => setActiveTab('datasets')}
              />
            )}
            {activeTab === 'datasets' && (
              <DatasetsTab
                datasets={datasets}
                captures={captures}
                onRefresh={loadAll}
              />
            )}
            {activeTab === 'regression' && (
              <RegressionLabTab
                datasets={datasets}
                captures={captures}
                evalRuns={evalRuns}
                settings={settings}
                onRefresh={loadAll}
                onJumpToSettings={() => setActiveTab('settings')}
              />
            )}
            {activeTab === 'settings' && (
              <SettingsTab settings={settings} onRefresh={loadAll} />
            )}
          </>
        )}
      </main>
    </div>
  );
}
