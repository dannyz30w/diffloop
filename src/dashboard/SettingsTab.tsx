import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  Code2,
  Copy,
  Download,
  Eraser,
  Eye,
  GitMerge,
  Globe,
  HardDrive,
  KeyRound,
  RefreshCw,
  Save,
  Send,
  Shield,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  testProviderConnection,
  type LiveProviderMode,
  type ProviderConnectionTestResult,
} from '../core/evalRunner';
import { redactPii } from '../core/piiRedactor';
import {
  clearAllWorkspaceData,
  exportWorkspaceJson,
  importWorkspaceJson,
  listCaptures,
  mergeIncomingCaptures,
  saveSettings,
} from '../core/storage';
import {
  detectPlainNumericIds,
  dropLineFromCapture,
  GOOGLE_APPS_SCRIPT_TEMPLATE,
  isTeamSyncConfigured,
  maskTermInCapturePreview,
  pullCapturesFromTeam,
  pushCaptureToTeam,
  sanitizeCaptureForTeamPush,
  testTeamSyncConnection,
} from '../core/teamSync';
import type {
  CapturedDiff,
  PiiToggles,
  TeamSyncConfig,
  TeamSyncMode,
  WorkspaceSettings,
} from '../core/types';
import { copyTextToClipboard, downloadTextFile } from '../shared/uiUtils';

function buildFallbackSyncPreviewCapture(): CapturedDiff {
  return {
    id: 'cap_preview_sample',
    createdAt: new Date().toISOString(),
    sourceDomain: 'acme.zendesk.com',
    sourceUrlRedacted: 'https://acme.zendesk.com/tickets/sample',
    customerContext:
      'Customer [EMAIL_1] on Account 482910 asked for a refund on [ORDER_1].\nInternal account note: Customer ID 482910 is on annual billing.',
    aiDraft:
      'Hi there, all sales are final after 14 days for [ORDER_1].\nAccount ref: 482910.',
    humanFinal:
      'Hi there, under our 30-day return policy I have refunded [ORDER_1] (3-5 business days).\nAccount ref: 482910.',
    diffHunks: [
      { value: 'Hi there, ' },
      { value: 'all sales are final after 14 days for', removed: true },
      { value: 'under our 30-day return policy I have refunded', added: true },
      { value: ' [ORDER_1]' },
      { value: ' (3-5 business days)', added: true },
      { value: '.\nAccount ref: 482910.' },
    ],
    changeRatio: 0.64,
    redactionReport: {
      totalRedacted: 2,
      counts: { email: 1, phone: 0, ssn: 0, creditCard: 0, orderId: 1, customTerm: 0 },
    },
    status: 'pending',
    tags: [],
    captureSource: 'passive_copilot',
  };
}

export type SettingsSectionKey = 'capture' | 'team' | 'providers' | 'data';

interface SettingsTabProps {
  settings: WorkspaceSettings;
  initialSection?: SettingsSectionKey;
  onRefresh: () => Promise<void>;
}

export function SettingsTab({
  settings,
  initialSection = 'capture',
  onRefresh,
}: SettingsTabProps) {
  const [activeSection, setActiveSection] = useState<SettingsSectionKey>(initialSection);
  const [captureEnabled, setCaptureEnabled] = useState(settings.captureEnabled);
  const [minChangeRatio, setMinChangeRatio] = useState(String(settings.minChangeRatio));
  const [domainsText, setDomainsText] = useState(settings.allowlistedDomains.join('\n'));
  const [customTermsText, setCustomTermsText] = useState(
    settings.customRedactionTerms.join(', '),
  );
  const [piiToggles, setPiiToggles] = useState<PiiToggles>(settings.piiToggles);
  const [byok, setByok] = useState(settings.byokKeys);
  const [teamSync, setTeamSync] = useState<TeamSyncConfig>(settings.teamSync);
  const [showAppsScript, setShowAppsScript] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [teamSyncBusy, setTeamSyncBusy] = useState(false);
  const [teamSyncFeedback, setTeamSyncFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [previewCapture, setPreviewCapture] = useState<CapturedDiff | null>(null);
  const [previewIsSample, setPreviewIsSample] = useState(false);
  const [previewMaskTerm, setPreviewMaskTerm] = useState('');
  const [showUploadPreview, setShowUploadPreview] = useState(false);
  const [piiSample, setPiiSample] = useState(
    'Hi sarah.chen@example.com, refund for ORD-88421 (phone 555-019-2834) is ready.',
  );
  const [statusMsg, setStatusMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [testingProvider, setTestingProvider] = useState<LiveProviderMode | null>(null);
  const [pingResults, setPingResults] = useState<
    Partial<Record<LiveProviderMode, ProviderConnectionTestResult>>
  >({});

  const mergeInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    setCaptureEnabled(settings.captureEnabled);
    setMinChangeRatio(String(settings.minChangeRatio));
    setDomainsText(settings.allowlistedDomains.join('\n'));
    setCustomTermsText(settings.customRedactionTerms.join(', '));
    setPiiToggles(settings.piiToggles);
    setByok(settings.byokKeys);
    setTeamSync(settings.teamSync);
  }, [settings]);

  const isDirty =
    captureEnabled !== settings.captureEnabled ||
    minChangeRatio !== String(settings.minChangeRatio) ||
    domainsText !== settings.allowlistedDomains.join('\n') ||
    customTermsText !== settings.customRedactionTerms.join(', ') ||
    JSON.stringify(piiToggles) !== JSON.stringify(settings.piiToggles) ||
    JSON.stringify(byok) !== JSON.stringify(settings.byokKeys) ||
    JSON.stringify(teamSync) !== JSON.stringify(settings.teamSync);

  const previewResult = redactPii(
    piiSample,
    customTermsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    piiToggles,
  );

  async function handleTestProvider(provider: LiveProviderMode): Promise<void> {
    if (testingProvider) return;
    setTestingProvider(provider);
    try {
      const res = await testProviderConnection(provider, byok);
      setPingResults((prev) => ({ ...prev, [provider]: res }));
    } finally {
      setTestingProvider(null);
    }
  }

  useEffect(() => {
    if (teamSync.mode === 'off') return;
    if (!teamSync.previewConfirmed) {
      setShowUploadPreview(true);
    }
    void listCaptures().then((caps) => {
      if (caps.length > 0) {
        setPreviewCapture(sanitizeCaptureForTeamPush(caps[0], teamSync.repLabel));
        setPreviewIsSample(false);
      } else {
        setPreviewCapture(
          sanitizeCaptureForTeamPush(buildFallbackSyncPreviewCapture(), teamSync.repLabel),
        );
        setPreviewIsSample(true);
      }
    });
  }, [teamSync.mode]);

  useEffect(() => {
    if (teamSync.mode === 'off') return;
    setPreviewCapture((prev) =>
      prev ? { ...prev, capturedBy: teamSync.repLabel.trim().slice(0, 60) || undefined } : prev,
    );
  }, [teamSync.mode, teamSync.repLabel]);

  async function handleReloadUploadPreview(): Promise<void> {
    const caps = await listCaptures();
    if (caps.length > 0) {
      setPreviewCapture(sanitizeCaptureForTeamPush(caps[0], teamSync.repLabel));
      setPreviewIsSample(false);
    } else {
      setPreviewCapture(
        sanitizeCaptureForTeamPush(buildFallbackSyncPreviewCapture(), teamSync.repLabel),
      );
      setPreviewIsSample(true);
    }
  }

  const detectedPreviewIds = useMemo(
    () => (previewCapture ? detectPlainNumericIds(previewCapture) : []),
    [previewCapture],
  );

  function handleDropPreviewLine(
    line: string,
    section: 'customerContext' | 'aiDraft' | 'humanFinal',
  ): void {
    if (!previewCapture) return;
    setPreviewCapture(dropLineFromCapture(previewCapture, line, section));
  }

  function handleMaskPreviewTerm(termOverride?: string, addToBlocklist = false): void {
    if (!previewCapture) return;
    const raw = (termOverride ?? previewMaskTerm).trim();
    if (!raw) return;
    const {
      capture: next,
      replacements,
      placeholder,
    } = maskTermInCapturePreview(previewCapture, raw);
    if (replacements === 0) {
      setTeamSyncFeedback({ kind: 'error', text: `No occurrences of "${raw}" found in preview.` });
      return;
    }
    setPreviewCapture(next);
    setPreviewMaskTerm('');
    if (addToBlocklist) {
      const existing = customTermsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (!existing.some((t) => t.toLowerCase() === raw.toLowerCase())) {
        setCustomTermsText([...existing, raw].join(', '));
      }
    }
    setTeamSyncFeedback({
      kind: 'success',
      text: `Masked "${raw}" as ${placeholder} (${replacements} match${replacements === 1 ? '' : 'es'}) in preview payload.`,
    });
  }

  async function handleConfirmPreviewAndUpload(sendNow: boolean): Promise<void> {
    if (teamSyncBusy) return;
    const nextTeam: TeamSyncConfig = {
      ...teamSync,
      previewConfirmed: true,
      autoPush: true,
    };
    setTeamSync(nextTeam);
    await saveSettings({
      teamSync: nextTeam,
      customRedactionTerms: customTermsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    });
    await onRefresh();

    if (sendNow && previewCapture && isTeamSyncConfigured(nextTeam)) {
      setTeamSyncBusy(true);
      try {
        const res = await pushCaptureToTeam(previewCapture, nextTeam);
        setTeamSyncFeedback({ kind: res.ok ? 'success' : 'error', text: res.message });
      } finally {
        setTeamSyncBusy(false);
      }
    } else {
      setTeamSyncFeedback({
        kind: 'success',
        text: 'Preview confirmed. Redacted edits will now sync automatically on Send.',
      });
    }
  }

  async function handleTestTeamSync(): Promise<void> {
    if (teamSyncBusy) return;
    setTeamSyncBusy(true);
    setTeamSyncFeedback(null);
    try {
      const res = await testTeamSyncConnection(teamSync);
      setTeamSyncFeedback({ kind: res.ok ? 'success' : 'error', text: res.message });
    } finally {
      setTeamSyncBusy(false);
    }
  }

  async function handlePullTeamSync(): Promise<void> {
    if (teamSyncBusy) return;
    setTeamSyncBusy(true);
    setTeamSyncFeedback(null);
    try {
      const existing = await listCaptures();
      const res = await pullCapturesFromTeam(teamSync, new Set(existing.map((c) => c.id)));
      if (!res.ok) {
        setTeamSyncFeedback({ kind: 'error', text: res.message });
        return;
      }
      if (res.captures.length > 0) {
        await mergeIncomingCaptures(res.captures);
      }
      const syncedAt = new Date().toISOString();
      const nextTeam = { ...teamSync, lastSyncedAt: syncedAt };
      setTeamSync(nextTeam);
      await saveSettings({ teamSync: nextTeam });
      setTeamSyncFeedback({ kind: 'success', text: res.message });
      await onRefresh();
    } finally {
      setTeamSyncBusy(false);
    }
  }

  async function handleCopyAppsScript(): Promise<void> {
    const ok = await copyTextToClipboard(GOOGLE_APPS_SCRIPT_TEMPLATE);
    if (ok) {
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 1800);
    }
  }

  async function handleSave(): Promise<void> {
    const trimmedRatio = minChangeRatio.trim();
    const numericRatio = Number(trimmedRatio);
    const parsedRatio =
      trimmedRatio !== '' && Number.isFinite(numericRatio)
        ? Math.min(1, Math.max(0, numericRatio))
        : 0.05;

    await saveSettings({
      captureEnabled,
      minChangeRatio: parsedRatio,
      allowlistedDomains: domainsText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
      customRedactionTerms: customTermsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      piiToggles,
      byokKeys: byok,
      teamSync,
    });
    setStatusMsg({
      kind: 'success',
      text: 'Settings saved locally in your browser.',
    });
    await onRefresh();
  }

  async function handleExportWorkspace(): Promise<void> {
    const json = await exportWorkspaceJson({ includeByokKeys: false });
    downloadTextFile(
      `diffloop-workspace-${new Date().toISOString().slice(0, 10)}.json`,
      json,
      'application/json',
    );
    setStatusMsg({
      kind: 'success',
      text: 'Backup exported (your API keys were automatically left out).',
    });
  }

  async function handleImportFile(file: File, mode: 'merge' | 'replace'): Promise<void> {
    try {
      const text = await file.text();
      const result = await importWorkspaceJson(text, { mode });
      if (mode === 'merge') {
        setStatusMsg({
          kind: 'success',
          text: `Merged ${result.summary.addedCaptures} new edit(s) (${result.summary.totalCaptures} total edits, ${result.summary.totalDatasets} test set(s)). Existing items & keys kept safe.`,
        });
      } else {
        setStatusMsg({
          kind: 'success',
          text: `Restored backup (${result.summary.totalCaptures} edit(s), ${result.summary.totalDatasets} test set(s)).`,
        });
      }
      await onRefresh();
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to import JSON file.',
      });
    }
  }

  async function handleConfirmedWipe(): Promise<void> {
    await clearAllWorkspaceData();
    setConfirmWipe(false);
    setStatusMsg({
      kind: 'success',
      text: 'All local edits, test sets, and settings were reset to defaults.',
    });
    await onRefresh();
  }

  return (
    <div className="space-y-6">
      {/* Page Header + Persistent Save Button */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
          <p className="text-sm text-zinc-500 mt-1">
            Everything stays in your browser by default. Pick a category below to configure.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {isDirty && (
            <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
              Unsaved changes
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-5 py-2 text-xs font-semibold cursor-pointer transition"
          >
            <Save className="w-3.5 h-3.5" />
            Save Settings
          </button>
        </div>
      </div>

      {/* Focused 4-Tab Settings Switcher */}
      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex flex-wrap items-center gap-1.5 border-b border-zinc-200/80 dark:border-white/[0.08] pb-3"
      >
        {(
          [
            { id: 'capture', label: 'Capture & Privacy', icon: Shield },
            { id: 'team', label: 'Team Sync', icon: Users },
            { id: 'providers', label: 'AI Providers', icon: KeyRound },
            { id: 'data', label: 'Backups & Reset', icon: HardDrive },
          ] as Array<{ id: SettingsSectionKey; label: string; icon: typeof Shield }>
        ).map((sec) => {
          const Icon = sec.icon;
          const active = activeSection === sec.id;
          return (
            <button
              key={sec.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveSection(sec.id)}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition cursor-pointer ${
                active
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/[0.05] hover:text-zinc-950 dark:hover:text-zinc-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {sec.label}
            </button>
          );
        })}
      </div>

      {statusMsg && (
        <div
          role={statusMsg.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-4 py-3 text-xs ${
            statusMsg.kind === 'error'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Section 1: Capture Websites + Privacy Auto-Redaction */}
      {activeSection === 'capture' && (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#101114] p-6 space-y-5">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-zinc-500" />
            <h2 className="text-sm font-semibold">Auto-Capture &amp; Allowed Websites</h2>
          </div>

          <label className="flex items-center gap-2.5 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={captureEnabled}
              onChange={(e) => setCaptureEnabled(e.target.checked)}
              className="rounded"
            />
            <span>Automatically watch for edited AI drafts on allowed websites</span>
          </label>

          <div>
            <label className="block text-xs text-zinc-500 mb-1">
              Minimum edit size to record (0.05 = 5% changed, set 0 to record any edit)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              max="1"
              value={minChangeRatio}
              onChange={(e) => setMinChangeRatio(e.target.value)}
              className="w-36 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-500 mb-1">
              Allowed websites (one domain per line)
            </label>
            <textarea
              rows={7}
              value={domainsText}
              onChange={(e) => setDomainsText(e.target.value)}
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent p-3 text-xs font-mono"
            />
          </div>
        </section>

        <section className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#101114] p-6 space-y-5">
          <div>
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-500" />
              <h2 className="text-sm font-semibold">Privacy &amp; Auto-Redaction</h2>
            </div>
            <p className="text-[11px] text-zinc-500 mt-1">
              Selected personal details are replaced with safe placeholders before anything is saved
              to your browser.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            {(
              [
                ['email', 'Emails'],
                ['phone', 'Phone Numbers'],
                ['ssn', 'US SSNs'],
                ['creditCard', 'Credit Cards'],
                ['orderId', 'Order / Ticket IDs'],
                ['customTerm', 'Custom Words'],
              ] as Array<[keyof PiiToggles, string]>
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={piiToggles[key]}
                  onChange={(e) =>
                    setPiiToggles((prev) => ({ ...prev, [key]: e.target.checked }))
                  }
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <div>
            <label className="block text-xs text-zinc-500 mb-1">
              Custom words to always hide (comma-separated)
            </label>
            <input
              type="text"
              value={customTermsText}
              onChange={(e) => setCustomTermsText(e.target.value)}
              placeholder="e.g., ProjectApollo, InternalCodename, ClientName"
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-2 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-zinc-500">
              Try redaction live
            </label>
            <input
              type="text"
              value={piiSample}
              onChange={(e) => setPiiSample(e.target.value)}
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5 text-xs"
            />
            <div className="rounded-lg bg-zinc-100 dark:bg-zinc-900 p-2.5 text-xs font-mono text-emerald-700 dark:text-emerald-300">
              {previewResult.redactedText || '(empty)'} ({previewResult.report.totalRedacted}{' '}
              hidden)
            </div>
          </div>
        </section>
      </div>
      )}

      {/* Section 2: Free BYO Team Sync (Optional, Zero-Server) */}
      {activeSection === 'team' && (
      <section className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#101114] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-zinc-500" />
              <h2 className="text-sm font-semibold">Team Sync (Free, Optional)</h2>
            </div>
            <p className="text-[11px] text-zinc-500 mt-1">
              Auto-sync already-redacted edits from multiple reps into one QA Workbench using your
              own Google Sheet, webhook, or private GitHub repo. Raw PII never leaves the browser.
            </p>
          </div>

          <div className="inline-flex rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 p-0.5 text-[11px]">
            {(
              [
                { id: 'off', label: 'Off (Local Only)' },
                { id: 'webhook', label: 'Google Sheet / Webhook' },
                { id: 'github', label: 'Private GitHub Repo' },
              ] as Array<{ id: TeamSyncMode; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setTeamSync((prev) => ({ ...prev, mode: opt.id }));
                  setTeamSyncFeedback(null);
                }}
                className={`px-2.5 py-1 rounded-md font-medium transition cursor-pointer ${
                  teamSync.mode === opt.id
                    ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {teamSync.mode !== 'off' && (
          <div className="space-y-4 pt-1 border-t border-zinc-100 dark:border-zinc-900">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                  Rep or Pod Name (shown in QA inbox)
                </label>
                <input
                  type="text"
                  value={teamSync.repLabel}
                  onChange={(e) => setTeamSync({ ...teamSync, repLabel: e.target.value })}
                  placeholder="e.g., Maya (DTC Pod)"
                  className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5"
                />
              </div>

              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={teamSync.autoPush}
                    disabled={!teamSync.previewConfirmed}
                    onChange={(e) => setTeamSync({ ...teamSync, autoPush: e.target.checked })}
                  />
                  <span>
                    Auto-push redacted edits on Send
                    {!teamSync.previewConfirmed && (
                      <span className="text-amber-600 dark:text-amber-400 ml-1">
                        (confirm preview below first)
                      </span>
                    )}
                  </span>
                </label>
              </div>
            </div>

            {teamSync.mode === 'webhook' ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                      Google Apps Script Web App URL, Webhook, or Slack URL
                    </label>
                    <input
                      type="url"
                      value={teamSync.webhookUrl}
                      onChange={(e) => setTeamSync({ ...teamSync, webhookUrl: e.target.value })}
                      placeholder="https://script.google.com/macros/s/.../exec"
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                      Shared Team Secret (optional)
                    </label>
                    <input
                      type="password"
                      value={teamSync.webhookSecret}
                      onChange={(e) => setTeamSync({ ...teamSync, webhookSecret: e.target.value })}
                      placeholder="Excluded from JSON backups"
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5 font-mono"
                    />
                  </div>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setShowAppsScript((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    {showAppsScript
                      ? 'Hide Free Google Sheet Sync Script'
                      : 'Need a free team inbox? Copy 30-second Google Sheet Sync Script'}
                  </button>

                  {showAppsScript && (
                    <div className="mt-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <ol className="text-[11px] text-zinc-600 dark:text-zinc-400 space-y-0.5 list-decimal list-inside">
                          <li>Create a new private Google Sheet and open Extensions -&gt; Apps Script.</li>
                          <li>Paste the script below, click Deploy -&gt; New deployment -&gt; Web app (Access: Anyone).</li>
                          <li>Paste the Web App URL into the box above and share it with your team.</li>
                        </ol>
                        <button
                          type="button"
                          onClick={() => void handleCopyAppsScript()}
                          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-900"
                        >
                          {copiedScript ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                              Copied Script
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy Apps Script
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-3 text-[11px] font-mono overflow-x-auto max-h-48 text-zinc-700 dark:text-zinc-300">
                        {GOOGLE_APPS_SCRIPT_TEMPLATE}
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    GitHub Repo (owner/repo)
                  </label>
                  <input
                    type="text"
                    value={teamSync.githubRepo}
                    onChange={(e) => setTeamSync({ ...teamSync, githubRepo: e.target.value })}
                    placeholder="acme/diffloop-inbox"
                    className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Branch
                  </label>
                  <input
                    type="text"
                    value={teamSync.githubBranch}
                    onChange={(e) => setTeamSync({ ...teamSync, githubBranch: e.target.value })}
                    placeholder="main"
                    className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Inbox Folder
                  </label>
                  <input
                    type="text"
                    value={teamSync.githubPath}
                    onChange={(e) => setTeamSync({ ...teamSync, githubPath: e.target.value })}
                    placeholder="diffloop-inbox"
                    className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                    Fine-Grained PAT (Contents R/W)
                  </label>
                  <input
                    type="password"
                    value={teamSync.githubToken}
                    onChange={(e) => setTeamSync({ ...teamSync, githubToken: e.target.value })}
                    placeholder="github_pat_..."
                    className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5 font-mono"
                  />
                </div>
              </div>
            )}

            {/* Pre-Upload Redacted Diff Preview & Line Drop Gate */}
            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Eye className="w-3.5 h-3.5 text-emerald-500" />
                  <span className="font-semibold">
                    Pre-Upload Redacted Diff Preview
                  </span>
                  {previewIsSample && (
                    <span className="rounded border border-zinc-300 dark:border-zinc-700 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
                      Sample diff
                    </span>
                  )}
                  {teamSync.previewConfirmed ? (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Confirmed
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      Review before first upload
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleReloadUploadPreview()}
                    className="text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                  >
                    Reset preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowUploadPreview((prev) => !prev)}
                    className="rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2 py-0.5 text-[11px] cursor-pointer"
                  >
                    {showUploadPreview ? 'Hide preview' : 'Inspect payload'}
                  </button>
                </div>
              </div>

              {showUploadPreview && previewCapture && (
                <div className="space-y-3">
                  <p className="text-[11px] text-zinc-500">
                    Check the exact lines that will upload. Drop any line containing an internal
                    note or mask plain numbers like a 6-digit customer ID before enabling auto-push.
                  </p>

                  {/* Compact Visual Red/Green Word-Level Diff Preview */}
                  <div className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-2.5 space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-sans font-semibold uppercase tracking-wider text-zinc-500">
                      <span>Redacted Diff Preview ({Math.round(previewCapture.changeRatio * 100)}% edited)</span>
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {previewCapture.redactionReport.totalRedacted} PII masked
                      </span>
                    </div>
                    <div className="text-xs font-mono leading-relaxed whitespace-pre-wrap break-words">
                      {previewCapture.diffHunks.map((hunk, i) =>
                        hunk.removed ? (
                          <span
                            key={i}
                            className="bg-rose-500/20 text-rose-700 dark:text-rose-300 line-through px-0.5 rounded"
                          >
                            {hunk.value}
                          </span>
                        ) : hunk.added ? (
                          <span
                            key={i}
                            className="bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 px-0.5 rounded"
                          >
                            {hunk.value}
                          </span>
                        ) : (
                          <span key={i} className="text-zinc-700 dark:text-zinc-300">
                            {hunk.value}
                          </span>
                        ),
                      )}
                    </div>
                  </div>

                  {/* Line-by-line interactive drop view */}
                  <div className="space-y-2 text-xs font-mono">
                    {(
                      [
                        {
                          key: 'customerContext' as const,
                          label: 'Context',
                          text: previewCapture.customerContext,
                          rowStyle: 'bg-zinc-50 dark:bg-zinc-900/70 text-zinc-800 dark:text-zinc-200',
                        },
                        {
                          key: 'aiDraft' as const,
                          label: 'AI Draft (Before)',
                          text: previewCapture.aiDraft,
                          rowStyle: 'bg-rose-500/[0.06] text-rose-900 dark:text-rose-200',
                        },
                        {
                          key: 'humanFinal' as const,
                          label: 'Final Sent (After)',
                          text: previewCapture.humanFinal,
                          rowStyle: 'bg-emerald-500/[0.06] text-emerald-950 dark:text-emerald-100',
                        },
                      ] as const
                    ).map((section) => {
                      const lines = section.text
                        .split(/\r?\n/)
                        .map((l) => l.trim())
                        .filter(Boolean);
                      return (
                        <div
                          key={section.key}
                          className="rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-2 space-y-1"
                        >
                          <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-zinc-500">
                            {section.label}
                          </div>
                          {lines.length === 0 ? (
                            <div className="text-[11px] italic text-zinc-400">(all lines dropped)</div>
                          ) : (
                            lines.map((line, idx) => (
                              <div
                                key={`${section.key}-${idx}`}
                                className={`flex items-start justify-between gap-2 rounded px-2 py-1 text-[11px] ${section.rowStyle}`}
                              >
                                <span className="break-words">{line}</span>
                                <button
                                  type="button"
                                  onClick={() => handleDropPreviewLine(line, section.key)}
                                  title="Drop this line from the upload payload"
                                  className="inline-flex items-center gap-0.5 rounded border border-zinc-200 dark:border-zinc-800 bg-white/80 dark:bg-zinc-950/80 px-1.5 py-0.5 font-sans text-[10px] text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                                >
                                  <X className="w-3 h-3" />
                                  Drop
                                </button>
                              </div>
                            ))
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Auto-detected 5-to-9 digit plain ID chips + custom scrubber right inside the preview */}
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={previewMaskTerm}
                      onChange={(e) => setPreviewMaskTerm(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && previewMaskTerm.trim()) {
                          e.preventDefault();
                          handleMaskPreviewTerm(undefined, true);
                        }
                      }}
                      placeholder="Mask plain ID or word (e.g., 482910)"
                      className="flex-1 min-w-[200px] rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-xs font-mono"
                    />
                    {detectedPreviewIds.map((numId) => (
                      <button
                        key={numId}
                        type="button"
                        onClick={() => handleMaskPreviewTerm(numId, true)}
                        title={`Detected plain numeric ID "${numId}". Click to mask it and add to your blocklist.`}
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-2.5 py-1.5 text-[11px] font-medium hover:bg-emerald-500/20 cursor-pointer"
                      >
                        <Eraser className="w-3 h-3" />
                        Mask &quot;{numId}&quot;
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={!previewMaskTerm.trim()}
                      onClick={() => handleMaskPreviewTerm(undefined, true)}
                      className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-2.5 py-1.5 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-40"
                    >
                      Mask &amp; Blocklist
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={teamSyncBusy}
                      onClick={() => void handleConfirmPreviewAndUpload(false)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Confirm Preview &amp; Enable Auto-Push
                    </button>
                    <button
                      type="button"
                      disabled={teamSyncBusy || !isTeamSyncConfigured(teamSync)}
                      onClick={() => void handleConfirmPreviewAndUpload(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Confirm &amp; Send Preview Now
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={teamSyncBusy || !isTeamSyncConfigured(teamSync)}
                  onClick={() => void handleTestTeamSync()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer disabled:opacity-50"
                >
                  <Activity className="w-3.5 h-3.5 text-emerald-500" />
                  Test Connection
                </button>
                <button
                  type="button"
                  disabled={teamSyncBusy || !isTeamSyncConfigured(teamSync)}
                  onClick={() => void handlePullTeamSync()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-3 py-1.5 text-xs font-semibold hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${teamSyncBusy ? 'animate-spin' : ''}`} />
                  Pull Team Inbox Now
                </button>
              </div>

              <span className="text-[11px] text-zinc-500">
                Secrets &amp; tokens stay local and are excluded from JSON exports.
              </span>
            </div>

            {teamSyncFeedback && (
              <div
                role={teamSyncFeedback.kind === 'error' ? 'alert' : 'status'}
                className={`rounded-lg border px-3 py-2 text-xs ${
                  teamSyncFeedback.kind === 'error'
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {teamSyncFeedback.text}
              </div>
            )}
          </div>
        )}
      </section>
      )}

      {/* Section 3: Optional AI Providers */}
      {activeSection === 'providers' && (
      <section className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#101114] p-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-zinc-500" />
            <h2 className="text-sm font-semibold">AI Providers (Optional, for Live Prompt Tests)</h2>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-400">
            <AlertCircle className="w-3.5 h-3.5" />
            Saved only in this browser and excluded from backup exports.
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          {/* Ollama */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-zinc-500">Local Ollama</label>
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => void handleTestProvider('ollama')}
                className="inline-flex items-center gap-1 rounded border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
              >
                <Activity className="w-2.5 h-2.5 text-emerald-500" />
                {testingProvider === 'ollama' ? 'Checking...' : 'Test'}
              </button>
            </div>
            <input
              type="text"
              value={byok.ollamaEndpoint}
              onChange={(e) => setByok({ ...byok, ollamaEndpoint: e.target.value })}
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
            <input
              type="text"
              value={byok.ollamaModel}
              onChange={(e) => setByok({ ...byok, ollamaModel: e.target.value })}
              placeholder="Model (e.g. llama3.2)"
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
            <p className="text-[10px] text-zinc-500 leading-snug">
              Run <code className="font-mono">OLLAMA_ORIGINS=&quot;*&quot; ollama serve</code> for
              browser access.
            </p>
            {pingResults.ollama && (
              <p
                className={`text-[10px] leading-snug font-mono ${
                  pingResults.ollama.ok
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {pingResults.ollama.message}
              </p>
            )}
          </div>

          {/* OpenAI */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-zinc-500">OpenAI API Key</label>
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => void handleTestProvider('openai')}
                className="inline-flex items-center gap-1 rounded border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
              >
                <Activity className="w-2.5 h-2.5 text-emerald-500" />
                {testingProvider === 'openai' ? 'Checking...' : 'Test'}
              </button>
            </div>
            <input
              type="password"
              value={byok.openaiApiKey}
              onChange={(e) => setByok({ ...byok, openaiApiKey: e.target.value })}
              placeholder="sk-..."
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
            <input
              type="text"
              value={byok.openaiModel}
              onChange={(e) => setByok({ ...byok, openaiModel: e.target.value })}
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
            {pingResults.openai && (
              <p
                className={`text-[10px] leading-snug font-mono ${
                  pingResults.openai.ok
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {pingResults.openai.message}
              </p>
            )}
          </div>

          {/* Anthropic */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-zinc-500">Anthropic API Key</label>
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => void handleTestProvider('anthropic')}
                className="inline-flex items-center gap-1 rounded border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
              >
                <Activity className="w-2.5 h-2.5 text-emerald-500" />
                {testingProvider === 'anthropic' ? 'Checking...' : 'Test'}
              </button>
            </div>
            <input
              type="password"
              value={byok.anthropicApiKey}
              onChange={(e) => setByok({ ...byok, anthropicApiKey: e.target.value })}
              placeholder="sk-ant-..."
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
            <input
              type="text"
              value={byok.anthropicModel}
              onChange={(e) => setByok({ ...byok, anthropicModel: e.target.value })}
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
            {pingResults.anthropic && (
              <p
                className={`text-[10px] leading-snug font-mono ${
                  pingResults.anthropic.ok
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {pingResults.anthropic.message}
              </p>
            )}
          </div>

          {/* Gemini */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-zinc-500">Gemini API Key</label>
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => void handleTestProvider('gemini')}
                className="inline-flex items-center gap-1 rounded border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
              >
                <Activity className="w-2.5 h-2.5 text-emerald-500" />
                {testingProvider === 'gemini' ? 'Checking...' : 'Test'}
              </button>
            </div>
            <input
              type="password"
              value={byok.geminiApiKey}
              onChange={(e) => setByok({ ...byok, geminiApiKey: e.target.value })}
              placeholder="AIza..."
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
            <input
              type="text"
              value={byok.geminiModel}
              onChange={(e) => setByok({ ...byok, geminiModel: e.target.value })}
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
            {pingResults.gemini && (
              <p
                className={`text-[10px] leading-snug font-mono ${
                  pingResults.gemini.ok
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {pingResults.gemini.message}
              </p>
            )}
          </div>
        </div>
      </section>
      )}

      {/* Section 4: Dedicated Backup, Share & Reset Card */}
      {activeSection === 'data' && (
      <section className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#101114] p-6 space-y-5">
        <div>
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-zinc-500" />
            <h2 className="text-sm font-semibold">Backup, Share &amp; Reset</h2>
          </div>
          <p className="text-[11px] text-zinc-500 mt-1">
            Export a JSON file to back up your workspace or share captured edits with a teammate
            (API keys are never included).
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportWorkspace()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Backup (No Keys)
            </button>

            <input
              ref={mergeInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file, 'merge');
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => mergeInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 px-3 py-2 text-xs font-semibold hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <GitMerge className="w-3.5 h-3.5" />
              Merge Teammate File
            </button>

            <input
              ref={replaceInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file, 'replace');
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => replaceInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Restore Backup (Replace)
            </button>
          </div>

          {!confirmWipe ? (
            <button
              type="button"
              onClick={() => setConfirmWipe(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Reset All Data
            </button>
          ) : (
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs">
              <span className="text-rose-700 dark:text-rose-300 font-medium">
                Erase all local data?
              </span>
              <button
                type="button"
                onClick={() => void handleConfirmedWipe()}
                className="rounded bg-rose-600 hover:bg-rose-500 text-white px-2 py-0.5 font-semibold cursor-pointer"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmWipe(false)}
                className="rounded border border-zinc-300 dark:border-zinc-700 px-2 py-0.5 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>
      )}
    </div>
  );
}
