import { useCallback, useEffect, useState } from 'react';
import {
  Database,
  ExternalLink,
  FlaskConical,
  HelpCircle,
  Inbox,
  Moon,
  Settings,
  Star,
  Sun,
  X,
} from 'lucide-react';
import { appRoute } from '../core/routes';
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
import { SettingsTab, type SettingsSectionKey } from './SettingsTab';

type TabKey = WorkbenchTabKey;

const REVIEW_PROMPT_DISMISSED_KEY = 'diffloop_review_prompt_dismissed';
const CHROME_STORE_REVIEWS_URL =
  'https://chromewebstore.google.com/detail/jgegmdfhnbcalfcbdjdkidafjfgmheaj/reviews';

export function DashboardApp() {
  const [activeTab, setActiveTab] = useState<TabKey>('review');
  const [settingsSection, setSettingsSection] = useState<SettingsSectionKey>('capture');
  const [helpOpen, setHelpOpen] = useState(false);
  const [captures, setCaptures] = useState<CapturedDiff[]>([]);
  const [datasets, setDatasets] = useState<EvalDataset[]>([]);
  const [evalRuns, setEvalRuns] = useState<EvalRunResult[]>([]);
  const [settings, setSettings] = useState<WorkspaceSettings | null>(null);
  const [reviewDismissed, setReviewDismissed] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(REVIEW_PROMPT_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });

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
  const totalApprovedRules = datasets.reduce((sum, ds) => sum + ds.cases.length, 0);
  const showReviewBanner = totalApprovedRules >= 3 && !reviewDismissed;
  const isExtension = typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);

  function dismissReviewBanner(): void {
    setReviewDismissed(true);
    try {
      window.localStorage.setItem(REVIEW_PROMPT_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors in restricted contexts.
    }
  }

  return (
    <div className="min-h-screen bg-[#f5f5f7] text-[#1d1d1f] dark:bg-[#0b0b0c] dark:text-[#f5f5f7]">
      {/* Solid Opaque Apple/Google Topbar (Zero Glass/Blur) */}
      <header className="sticky top-0 z-20 border-b border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618]">
        <div className="max-w-7xl mx-auto px-5 sm:px-8">
          <div className="h-14 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 shrink-0">
              {isExtension ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('review')}
                  className="flex items-center gap-2.5 cursor-pointer"
                >
                  <div className="w-6 h-6 rounded-md bg-[#1d1d1f] dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center font-mono text-[10.5px] font-bold">
                    ΔL
                  </div>
                  <span className="text-[15px] font-semibold tracking-tight whitespace-nowrap">
                    DiffLoop
                  </span>
                </button>
              ) : (
                <a
                  href={appRoute('home')}
                  className="flex items-center gap-2.5 hover:opacity-80 transition"
                  title="Back to DiffLoop overview"
                >
                  <div className="w-6 h-6 rounded-md bg-[#1d1d1f] dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center font-mono text-[10.5px] font-bold">
                    ΔL
                  </div>
                  <span className="text-[15px] font-semibold tracking-tight whitespace-nowrap">
                    DiffLoop
                  </span>
                </a>
              )}
              <span className="hidden xl:inline font-mono text-[11px] whitespace-nowrap text-[#86868b]">
                v1.4 · Local-First
              </span>
            </div>

            {/* Desktop Clean Tabs (lg+) */}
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
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition cursor-pointer ${
                      active
                        ? 'bg-[#e8f1fc] text-[#0066cc] dark:bg-[#0071e3]/20 dark:text-[#66b2ff]'
                        : 'text-[#6e6e73] dark:text-zinc-400 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800/70 hover:text-[#1d1d1f] dark:hover:text-zinc-100'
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
                className="inline-flex items-center gap-1.5 rounded-md border border-[#d2d2d7] dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-[#1d1d1f] dark:text-zinc-200 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800 cursor-pointer transition"
                title="Open quick start guide"
              >
                <HelpCircle className="w-3.5 h-3.5 text-[#6e6e73]" />
                <span className="hidden sm:inline">How to Use</span>
                <span className="sm:hidden">Guide</span>
              </button>
              <a
                href={appRoute('sandbox')}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#d2d2d7] dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-[#1d1d1f] dark:text-zinc-200 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800 transition"
              >
                Sandbox
                <ExternalLink className="w-3 h-3 text-[#6e6e73]" />
              </a>
              {!isExtension && (
                <a
                  href="https://github.com/dannyz30w/diffloop"
                  target="_blank"
                  rel="noreferrer"
                  className="hidden sm:inline-flex items-center justify-center rounded-md border border-[#d2d2d7] dark:border-zinc-700 bg-white dark:bg-zinc-900 p-1.5 text-[#6e6e73] dark:text-zinc-400 hover:text-[#1d1d1f] dark:hover:text-zinc-100 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800 transition"
                  title="View source on GitHub"
                  aria-label="View source on GitHub"
                >
                  <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.11.79-.25.79-.56v-2.16c-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.23 2.76.12 3.05.74.81 1.18 1.83 1.18 3.09 0 4.41-2.69 5.39-5.26 5.67.41.36.78 1.07.78 2.15v3.19c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
                  </svg>
                </a>
              )}
              <button
                type="button"
                onClick={() => void toggleTheme()}
                className="rounded-md border border-[#d2d2d7] dark:border-zinc-700 bg-white dark:bg-zinc-900 p-1.5 text-[#1d1d1f] dark:text-zinc-200 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800 cursor-pointer transition"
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

          {/* Compact Second-Row Tabs (< lg) kept on a single clean horizontal row */}
          <nav
            aria-label="Workbench mobile tabs"
            className="flex lg:hidden items-center gap-1 pb-2.5 overflow-x-auto flex-nowrap"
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
                  shortLabel: '2. Sets',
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
                  className={`inline-flex items-center gap-1 sm:gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] sm:text-xs font-medium whitespace-nowrap shrink-0 transition cursor-pointer ${
                    active
                      ? 'bg-[#e8f1fc] text-[#0066cc] dark:bg-[#0071e3]/20 dark:text-[#66b2ff]'
                      : 'text-[#6e6e73] dark:text-zinc-400 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800'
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

      <main className="max-w-7xl mx-auto px-5 sm:px-8 py-8">
        {!settings ? (
          <div className="py-20 text-center text-xs text-zinc-500">
            Loading local workspace...
          </div>
        ) : (
          <>
            {showReviewBanner && (
              <div
                role="status"
                className="mb-6 rounded-xl border border-[#e5e5ea] dark:border-zinc-800 bg-white dark:bg-[#161618] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-2.5 text-[#1d1d1f] dark:text-zinc-200">
                  <Star className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>
                    {`You have turned ${totalApprovedRules} AI fixes into reusable rules. If DiffLoop is saving you time, a short honest Chrome Web Store review helps a solo dev a ton.`}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={CHROME_STORE_REVIEWS_URL}
                    target="_blank"
                    rel="noreferrer"
                    onClick={dismissReviewBanner}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white px-3 py-1.5 text-xs font-medium transition"
                  >
                    Leave a Review
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <button
                    type="button"
                    onClick={dismissReviewBanner}
                    aria-label="Dismiss review prompt"
                    className="rounded-md border border-[#d2d2d7] dark:border-zinc-700 p-1.5 text-[#6e6e73] hover:text-[#1d1d1f] dark:hover:text-zinc-100 hover:bg-[#f5f5f7] dark:hover:bg-zinc-800 cursor-pointer transition"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
            {activeTab === 'review' && (
              <ReviewQueueTab
                captures={captures}
                datasets={datasets}
                settings={settings}
                onRefresh={loadAll}
                onJumpToDatasets={() => setActiveTab('datasets')}
                onJumpToSettings={() => {
                  setSettingsSection('team');
                  setActiveTab('settings');
                }}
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
                onJumpToSettings={() => {
                  setSettingsSection('providers');
                  setActiveTab('settings');
                }}
              />
            )}
            {activeTab === 'settings' && (
              <SettingsTab
                settings={settings}
                initialSection={settingsSection}
                onRefresh={loadAll}
              />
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
