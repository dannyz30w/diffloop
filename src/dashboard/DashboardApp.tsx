import { useCallback, useEffect, useState } from 'react';
import {
  Database,
  ExternalLink,
  FlaskConical,
  HelpCircle,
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
import { HowToUseModal, type WorkbenchTabKey } from './HowToUseModal';
import { RegressionLabTab } from './RegressionLabTab';
import { ReviewQueueTab } from './ReviewQueueTab';
import { SettingsTab } from './SettingsTab';

type TabKey = WorkbenchTabKey;

export function DashboardApp() {
  const [activeTab, setActiveTab] = useState<TabKey>('review');
  const [helpOpen, setHelpOpen] = useState(false);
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
      <header className="sticky top-0 z-20 border-b border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-950/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="h-14 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 shrink-0">
              {isExtension ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('review')}
                  className="flex items-center gap-2.5 cursor-pointer"
                >
                  <div className="w-7 h-7 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center font-mono text-xs font-bold">
                    ΔL
                  </div>
                  <span className="text-sm font-bold tracking-tight whitespace-nowrap">DiffLoop</span>
                </button>
              ) : (
                <a
                  href="./index.html"
                  className="flex items-center gap-2.5 hover:opacity-85 transition"
                  title="Back to DiffLoop overview"
                >
                  <div className="w-7 h-7 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center font-mono text-xs font-bold">
                    ΔL
                  </div>
                  <span className="text-sm font-bold tracking-tight whitespace-nowrap">DiffLoop</span>
                </a>
              )}
              <span className="hidden xl:inline-flex items-center rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] whitespace-nowrap text-zinc-500">
                v1.2 · IndexedDB
              </span>
            </div>

            {/* Desktop Inline Tabs (lg+) */}
            <nav aria-label="Workbench tabs" className="hidden lg:flex items-center gap-1">
              {(
                [
                  { id: 'review', label: `1. Review Edits (${pendingCount})`, icon: Inbox },
                  { id: 'datasets', label: '2. Test Sets & Export', icon: Database },
                  { id: 'regression', label: '3. Test Prompts', icon: FlaskConical },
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
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-800 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
                title="Open quick start guide"
              >
                <HelpCircle className="w-3.5 h-3.5 text-zinc-500" />
                <span className="hidden sm:inline">How to Use</span>
                <span className="sm:hidden">Guide</span>
              </button>
              <a
                href="./demo.html"
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-800 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap hover:bg-zinc-100 dark:hover:bg-zinc-900"
              >
                Sandbox
                <ExternalLink className="w-3 h-3" />
              </a>
              <button
                type="button"
                onClick={() => void toggleTheme()}
                className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
                title="Toggle light/dark theme"
                aria-label="Toggle light/dark theme"
              >
                {settings?.theme === 'dark' ? (
                  <Sun className="w-4 h-4" />
                ) : (
                  <Moon className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          {/* Compact Second-Row Tabs (< lg) so zero tabs ever clip on tablets or split-screen laptops */}
          <nav
            aria-label="Workbench mobile tabs"
            className="flex lg:hidden items-center gap-1 pb-2.5 flex-wrap"
          >
            {(
              [
                {
                  id: 'review',
                  label: `1. Review Edits (${pendingCount})`,
                  shortLabel: `1. Review (${pendingCount})`,
                  icon: Inbox,
                },
                {
                  id: 'datasets',
                  label: '2. Test Sets & Export',
                  shortLabel: '2. Test Sets',
                  icon: Database,
                },
                {
                  id: 'regression',
                  label: '3. Test Prompts',
                  shortLabel: '3. Test',
                  icon: FlaskConical,
                },
                { id: 'settings', label: 'Settings', shortLabel: 'Settings', icon: Settings },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition cursor-pointer ${
                    active
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">{tab.label}</span>
                  <span className="sm:hidden">{tab.shortLabel}</span>
                </button>
              );
            })}
          </nav>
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
                onOpenGuide={() => setHelpOpen(true)}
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

      <HowToUseModal
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        onNavigateTab={(tab) => setActiveTab(tab)}
      />
    </div>
  );
}
