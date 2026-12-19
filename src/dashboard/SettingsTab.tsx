import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Download,
  GitMerge,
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
      text: 'Settings saved locally to IndexedDB + chrome.storage.local.',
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
      text: 'Exported workspace JSON (API keys excluded for safe sharing).',
    });
  }

  async function handleImportFile(file: File, mode: 'merge' | 'replace'): Promise<void> {
    try {
      const text = await file.text();
      const result = await importWorkspaceJson(text, { mode });
      if (mode === 'merge') {
        setStatusMsg({
          kind: 'success',
          text: `Merged ${result.summary.addedCaptures} new capture(s) (${result.summary.totalCaptures} total captures, ${result.summary.totalDatasets} dataset(s)). Existing data & keys preserved.`,
        });
      } else {
        setStatusMsg({
          kind: 'success',
          text: `Restored full backup (${result.summary.totalCaptures} capture(s), ${result.summary.totalDatasets} dataset(s)).`,
        });
      }
      await onRefresh();
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to import JSON.',
      });
    }
  }

  async function handleConfirmedWipe(): Promise<void> {
    await clearAllWorkspaceData();
    setConfirmWipe(false);
    setStatusMsg({
      kind: 'success',
      text: 'All local workspace data and extension badge state reset to defaults.',
    });
    await onRefresh();
  }

  return (
    <div className="space-y-6">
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Domain Allowlist & Capture Rules */}
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
          <h3 className="text-sm font-semibold">Capture &amp; Domain Allowlist</h3>
          <label className="flex items-center gap-2.5 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={captureEnabled}
              onChange={(e) => setCaptureEnabled(e.target.checked)}
              className="rounded"
            />
            <span>Enable passive capture on allowlisted domains</span>
          </label>

          <div>
            <label className="block text-xs text-zinc-500 mb-1">
              Minimum Diff Change Ratio (0.00 – 1.00, default 0.05; set 0 to capture every edit)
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
              Allowlisted Hostnames (one per line)
            </label>
            <textarea
              rows={6}
              value={domainsText}
              onChange={(e) => setDomainsText(e.target.value)}
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent p-3 text-xs font-mono"
            />
          </div>
        </div>

        {/* On-Device PII Shield */}
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
          <div>
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-500" />
              <h3 className="text-sm font-semibold">Structured PII Redaction</h3>
            </div>
            <p className="text-[11px] text-zinc-500 mt-1">
              Redacts structured identifiers below before storage. Use Manual Redaction in Review
              Queue or Custom Terms below for personal names.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
            {(
              [
                ['email', 'Emails'],
                ['phone', 'Phone Numbers'],
                ['ssn', 'US SSNs'],
                ['creditCard', 'Luhn Credit Cards'],
                ['orderId', 'Order / Ticket IDs'],
                ['customTerm', 'Custom Terms'],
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
              Custom Org Blocklist Terms (comma-separated, case-insensitive)
            </label>
            <input
              type="text"
              value={customTermsText}
              onChange={(e) => setCustomTermsText(e.target.value)}
              placeholder="e.g., ProjectApollo, InternalCodename, VIPClientName"
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-2 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-zinc-500">
              Live Redaction Sandbox
            </label>
            <input
              type="text"
              value={piiSample}
              onChange={(e) => setPiiSample(e.target.value)}
              className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-3 py-1.5 text-xs"
            />
            <div className="rounded-lg bg-zinc-100 dark:bg-zinc-900 p-2.5 text-xs font-mono text-emerald-700 dark:text-emerald-300">
              {previewResult.redactedText || '(empty)'} ({previewResult.report.totalRedacted}{' '}
              scrubbed)
            </div>
          </div>
        </div>
      </div>

      {/* BYOK Local Key Vault + 1-Click Test Connection */}
      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-zinc-500" />
            <h3 className="text-sm font-semibold">Model Providers &amp; API Keys</h3>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-400">
            <AlertCircle className="w-3.5 h-3.5" />
            Stored in local IndexedDB only; excluded from JSON workspace exports.
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {/* Ollama */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] text-zinc-500">Ollama Endpoint</label>
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => void handleTestProvider('ollama')}
                className="inline-flex items-center gap-1 rounded border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
              >
                <Activity className="w-2.5 h-2.5 text-emerald-500" />
                {testingProvider === 'ollama' ? 'Pinging...' : 'Test Connection'}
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
              CORS tip: start with{' '}
              <code className="font-mono text-zinc-700 dark:text-zinc-300">
                OLLAMA_ORIGINS=&quot;*&quot; ollama serve
              </code>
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
              <label className="text-[11px] text-zinc-500">OpenAI API Key</label>
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => void handleTestProvider('openai')}
                className="inline-flex items-center gap-1 rounded border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
              >
                <Activity className="w-2.5 h-2.5 text-emerald-500" />
                {testingProvider === 'openai' ? 'Pinging...' : 'Test Connection'}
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
              <label className="text-[11px] text-zinc-500">Anthropic API Key</label>
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => void handleTestProvider('anthropic')}
                className="inline-flex items-center gap-1 rounded border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
              >
                <Activity className="w-2.5 h-2.5 text-emerald-500" />
                {testingProvider === 'anthropic' ? 'Pinging...' : 'Test Connection'}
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
              <label className="text-[11px] text-zinc-500">Gemini API Key</label>
              <button
                type="button"
                disabled={testingProvider !== null}
                onClick={() => void handleTestProvider('gemini')}
                className="inline-flex items-center gap-1 rounded border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
              >
                <Activity className="w-2.5 h-2.5 text-emerald-500" />
                {testingProvider === 'gemini' ? 'Pinging...' : 'Test Connection'}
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

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-zinc-200 dark:border-zinc-800">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportWorkspace()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Workspace JSON (no keys)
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-3 py-2 text-xs font-semibold hover:bg-emerald-500/20 cursor-pointer"
            >
              <GitMerge className="w-3.5 h-3.5" />
              Merge Captures JSON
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

            {!confirmWipe ? (
              <button
                type="button"
                onClick={() => setConfirmWipe(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Reset Database
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs">
                <span className="text-rose-700 dark:text-rose-300 font-medium">Wipe all local data?</span>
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

          <div className="flex items-center gap-2.5">
            {isDirty && (
              <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                Unsaved changes
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleSave()}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer transition ${
                isDirty
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  : 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              Save Settings
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
