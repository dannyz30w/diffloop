import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ExternalLink,
  Globe,
  LockOpen,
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

interface ActiveTabStatus {
  tabId: number | null;
  hostname: string;
  originPattern: string | null;
  isSystemPage: boolean;
  needsActionClick?: boolean;
  hasPermission: boolean;
  isAllowlisted: boolean;
  agentInjected: boolean;
}

function isDomainInAllowlist(hostname: string, allowlist: string[]): boolean {
  const host = hostname.toLowerCase();
  return allowlist.some((entry) => {
    const clean = entry.trim().toLowerCase();
    if (!clean) return false;
    return host === clean || host.endsWith(`.${clean}`);
  });
}

export function SidepanelApp() {
  const [settings, setSettings] = useState<WorkspaceSettings | null>(null);
  const [recentCaptures, setRecentCaptures] = useState<CapturedDiff[]>([]);
  const [tabStatus, setTabStatus] = useState<ActiveTabStatus | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const settingsRef = useRef<WorkspaceSettings | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const inspectActiveTab = useCallback(async (cfg: WorkspaceSettings) => {
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
      setTabStatus(null);
      return;
    }

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        setTabStatus(null);
        return;
      }

      // Without the broad "tabs" permission, Chrome only exposes tab.url on tabs where
      // the user either clicked the DiffLoop toolbar icon (activeTab) or already granted host access.
      if (!tab.url) {
        setTabStatus({
          tabId: tab.id,
          hostname: '',
          originPattern: null,
          isSystemPage: false,
          needsActionClick: true,
          hasPermission: false,
          isAllowlisted: false,
          agentInjected: false,
        });
        return;
      }

      const parsed = new URL(tab.url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        setTabStatus({
          tabId: tab.id,
          hostname: parsed.protocol.replace(':', ''),
          originPattern: null,
          isSystemPage: true,
          hasPermission: false,
          isAllowlisted: false,
          agentInjected: false,
        });
        return;
      }

      const originPattern = `${parsed.origin}/*`;
      const hasPermission = chrome.permissions?.contains
        ? await chrome.permissions.contains({ origins: [originPattern] })
        : false;
      const isAllowlisted =
        parsed.pathname.endsWith('demo.html') ||
        isDomainInAllowlist(parsed.hostname, cfg.allowlistedDomains);

      let agentInjected = false;
      if (hasPermission && isAllowlisted) {
        try {
          const ping = await chrome.tabs.sendMessage(tab.id, { type: 'DIFFLOOP_PING' });
          agentInjected = Boolean(ping?.ok && ping?.listenersAttached);
        } catch {
          agentInjected = false;
        }

        // Auto-inject onto already-open tab if permission was granted earlier
        if (!agentInjected && chrome.runtime?.sendMessage) {
          const injected = await chrome.runtime.sendMessage({
            type: 'DIFFLOOP_INJECT_ACTIVE_TAB',
            tabId: tab.id,
          });
          if (injected?.ok) {
            try {
              const verifyPing = await chrome.tabs.sendMessage(tab.id, { type: 'DIFFLOOP_PING' });
              agentInjected = Boolean(verifyPing?.ok && verifyPing?.listenersAttached);
            } catch {
              agentInjected = false;
            }
          }
        }
      }

      setTabStatus({
        tabId: tab.id,
        hostname: parsed.hostname,
        originPattern,
        isSystemPage: false,
        hasPermission,
        isAllowlisted,
        agentInjected,
      });
    } catch {
      setTabStatus(null);
    }
  }, []);

  const loadData = useCallback(async () => {
    const [cfg, caps] = await Promise.all([getSettings(), listCaptures()]);
    setSettings(cfg);
    setRecentCaptures(caps.slice(0, 5));
    applyThemeClass(cfg.theme);
    await inspectActiveTab(cfg);
  }, [inspectActiveTab]);

  useEffect(() => {
    void loadData();
    const unsubscribeSync = subscribeWorkspaceSync(() => {
      void loadData();
    });

    const handleTabSwitch = () => {
      setActionMsg(null);
      if (settingsRef.current) {
        void inspectActiveTab(settingsRef.current);
      } else {
        void loadData();
      }
    };

    const handleTabUpdated = (
      _tabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
      tab: chrome.tabs.Tab,
    ) => {
      if (tab.active && (changeInfo.status === 'complete' || Boolean(changeInfo.url))) {
        setActionMsg(null);
        if (settingsRef.current) {
          void inspectActiveTab(settingsRef.current);
        }
      }
    };

    const handlePermissionsChange = () => {
      if (settingsRef.current) {
        void inspectActiveTab(settingsRef.current);
      }
    };

    if (typeof chrome !== 'undefined') {
      chrome.tabs?.onActivated?.addListener(handleTabSwitch);
      chrome.tabs?.onUpdated?.addListener(handleTabUpdated);
      chrome.permissions?.onAdded?.addListener(handlePermissionsChange);
      chrome.permissions?.onRemoved?.addListener(handlePermissionsChange);
    }

    return () => {
      unsubscribeSync();
      if (typeof chrome !== 'undefined') {
        chrome.tabs?.onActivated?.removeListener(handleTabSwitch);
        chrome.tabs?.onUpdated?.removeListener(handleTabUpdated);
        chrome.permissions?.onAdded?.removeListener(handlePermissionsChange);
        chrome.permissions?.onRemoved?.removeListener(handlePermissionsChange);
      }
    };
  }, [loadData, inspectActiveTab]);

  async function handleGrantAndActivate(): Promise<void> {
    if (!settings || !tabStatus?.originPattern || !tabStatus.tabId) return;

    try {
      let granted = tabStatus.hasPermission;
      if (!granted && chrome.permissions?.request) {
        granted = await chrome.permissions.request({
          origins: [tabStatus.originPattern],
        });
      }

      if (!granted) {
        setActionMsg('Host permission request was declined.');
        return;
      }

      let updatedSettings = settings;
      if (!tabStatus.isAllowlisted) {
        updatedSettings = await saveSettings({
          allowlistedDomains: Array.from(
            new Set([...settings.allowlistedDomains, tabStatus.hostname]),
          ),
        });
        setSettings(updatedSettings);
      }

      if (chrome.runtime?.sendMessage) {
        const res = await chrome.runtime.sendMessage({
          type: 'DIFFLOOP_INJECT_ACTIVE_TAB',
          tabId: tabStatus.tabId,
        });
        if (res?.ok) {
          setActionMsg(`Activated passive capture on ${tabStatus.hostname}.`);
        } else {
          setActionMsg(res?.error || 'Permission granted. Reload the tab to activate.');
        }
      }

      await inspectActiveTab(updatedSettings);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Failed to activate on this site.');
    }
  }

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
        setActionMsg(
          type === 'DIFFLOOP_TRIGGER_SNAPSHOT'
            ? 'Focus a non-empty reply box first to snapshot an AI draft.'
            : 'Edit the snapshotted AI draft first so there is a diff to capture.',
        );
      }
    } catch {
      setActionMsg('Enable DiffLoop on this site above to activate the capture agent.');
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
    <div className="min-h-screen bg-[#f5f5f7] text-[#1d1d1f] dark:bg-[#0b0b0c] dark:text-[#f5f5f7] p-4 space-y-4">
      <header className="flex items-center justify-between pb-3 border-b border-[#e5e5ea] dark:border-zinc-800">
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

      {/* Standalone Web Preview Info Banner */}
      {(typeof chrome === 'undefined' || !chrome.tabs?.query) && (
        <div className="rounded-lg border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#161615] p-3.5 text-[11px] text-zinc-500 space-y-1">
          <div className="font-semibold text-zinc-700 dark:text-zinc-300">
            Side Panel Preview Mode
          </div>
          <p>
            Install DiffLoop from the{' '}
            <a
              href="https://chromewebstore.google.com/detail/jgegmdfhnbcalfcbdjdkidafjfgmheaj"
              target="_blank"
              rel="noreferrer"
              className="underline font-medium text-zinc-700 dark:text-zinc-300"
            >
              Chrome Web Store
            </a>{' '}
            to enable per-site host permissions and passive capture controls.
          </p>
        </div>
      )}

      {/* Active Tab Host Permission & Connection Card */}
      {tabStatus && (
        <div className="rounded-lg border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#161615] p-3.5 space-y-2.5">
          {tabStatus.needsActionClick ? (
            <div className="space-y-2 text-[11px] text-zinc-600 dark:text-zinc-400">
              <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>Ready to enable on this tab?</span>
              </div>
              <p>
                Click the <strong>DiffLoop</strong> icon in your Chrome toolbar while viewing this
                tab to unlock one-time site access (DiffLoop never requests background browsing
                history).
              </p>
              <button
                type="button"
                onClick={() => void loadData()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Refresh Tab Status
              </button>
            </div>
          ) : tabStatus.isSystemPage ? (
            <div className="text-[11px] text-zinc-500 flex items-center gap-2">
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span>Open a support desk or AI chat tab (Gmail, Zendesk, Gorgias, Intercom, Freshdesk, Front, ChatGPT, Claude) to capture.</span>
            </div>
          ) : tabStatus.hasPermission && tabStatus.isAllowlisted && tabStatus.agentInjected ? (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                Armed on <span className="font-mono">{tabStatus.hostname}</span>
              </span>
              <span className="text-[10px] text-zinc-500">Passive mode</span>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="text-xs font-medium flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>
                  {!tabStatus.hasPermission
                    ? `Host access needed for ${tabStatus.hostname}`
                    : `${tabStatus.hostname} is not allowlisted yet`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleGrantAndActivate()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-3 py-2 text-xs font-semibold cursor-pointer"
              >
                <LockOpen className="w-3.5 h-3.5" />
                {!tabStatus.hasPermission
                  ? `Enable DiffLoop on ${tabStatus.hostname}`
                  : `Allowlist & Activate ${tabStatus.hostname}`}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Capture Toggle & PII Shield Status */}
      <div className="rounded-lg border border-stone-200 dark:border-zinc-800 bg-white dark:bg-[#161615] p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold">Auto-Capture</span>
          <button
            type="button"
            onClick={() => void toggleCapture()}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition ${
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
          <span>Auto-hiding emails, phones, SSNs, cards &amp; order IDs</span>
        </div>
      </div>

      {/* Manual Override Triggers */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => void sendToActiveTab('DIFFLOOP_TRIGGER_SNAPSHOT')}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
        >
          <Camera className="w-3.5 h-3.5" />
          Save Draft Snapshot
        </button>
        <button
          type="button"
          onClick={() => void sendToActiveTab('DIFFLOOP_TRIGGER_CAPTURE')}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-700 px-3 py-2 text-xs font-semibold cursor-pointer"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          Capture Edit Now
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
        className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#0071e3] hover:bg-[#0066cc] text-white px-3 py-2.5 text-xs font-medium cursor-pointer"
      >
        Open Workbench
        <ExternalLink className="w-3.5 h-3.5" />
      </button>

      {/* Last 5 Captures */}
      <div className="space-y-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
          Recent Captures ({recentCaptures.length})
        </h2>
        {recentCaptures.length === 0 ? (
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-4 text-center text-[11px] text-zinc-500">
            No captures yet. AI drafts inserted or pasted into allowlisted composers are tracked
            automatically when you edit and hit Send.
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
