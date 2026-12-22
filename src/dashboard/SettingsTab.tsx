import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Download,
  GitMerge,
  Globe,
  HardDrive,
  KeyRound,
  Save,
  Shield,
  Trash2,
  Upload,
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
  saveSettings,
} from '../core/storage';
import type { PiiToggles, WorkspaceSettings } from '../core/types';
import { downloadTextFile } from '../shared/uiUtils';

interface SettingsTabProps {
  settings: WorkspaceSettings;
  onRefresh: () => Promise<void>;
}

export function SettingsTab({ settings, onRefresh }: SettingsTabProps) {
  const [captureEnabled, setCaptureEnabled] = useState(settings.captureEnabled);
  const [minChangeRatio, setMinChangeRatio] = useState(String(settings.minChangeRatio));
  const [domainsText, setDomainsText] = useState(settings.allowlistedDomains.join('\n'));
  const [customTermsText, setCustomTermsText] = useState(
    settings.customRedactionTerms.join(', '),
  );
  const [piiToggles, setPiiToggles] = useState<PiiToggles>(settings.piiToggles);
  const [byok, setByok] = useState(settings.byokKeys);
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
    setCaptureEnabled(settings.captureEnabled);
    setMinChangeRatio(String(settings.minChangeRatio));
    setDomainsText(settings.allowlistedDomains.join('\n'));
    setCustomTermsText(settings.customRedactionTerms.join(', '));
    setPiiToggles(settings.piiToggles);
    setByok(settings.byokKeys);
  }, [settings]);

  const isDirty =
    captureEnabled !== settings.captureEnabled ||
    minChangeRatio !== String(settings.minChangeRatio) ||
    domainsText !== settings.allowlistedDomains.join('\n') ||
    customTermsText !== settings.customRedactionTerms.join(', ') ||
    JSON.stringify(piiToggles) !== JSON.stringify(settings.piiToggles) ||
    JSON.stringify(byok) !== JSON.stringify(settings.byokKeys);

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
    <div className="space-y-5">
      {/* Page Header + Persistent Save Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold tracking-tight">Settings</h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Choose which websites DiffLoop watches, what personal info gets hidden, optional AI
            keys, and backups.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {isDirty && (
            <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
              Unsaved changes
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-4 py-2 text-xs font-semibold cursor-pointer transition"
          >
            <Save className="w-3.5 h-3.5" />
            Save Settings
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          role={statusMsg.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-2.5 text-xs ${
            statusMsg.kind === 'error'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Row 1: Capture Websites + Privacy Auto-Redaction */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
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
              Minimum edit size to record (0.05 = 5% changed; set 0 to record any edit)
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

        <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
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

      {/* Card 3: Optional AI Providers */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-zinc-500" />
            <h2 className="text-sm font-semibold">AI Providers (Optional — for Live Prompt Tests)</h2>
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

      {/* Card 4: Dedicated Backup, Share & Reset Card */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-3.5">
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
    </div>
  );
}
