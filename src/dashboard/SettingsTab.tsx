import { useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  KeyRound,
  Save,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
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
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const previewResult = redactPii(
    piiSample,
    customTermsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    piiToggles,
  );

  async function handleSave(): Promise<void> {
    const parsedRatio = Math.min(1, Math.max(0, Number(minChangeRatio) || 0.05));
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
    setStatusMsg('Settings saved locally to IndexedDB + chrome.storage.local.');
    await onRefresh();
  }

  async function handleExportWorkspace(): Promise<void> {
    const json = await exportWorkspaceJson();
    downloadTextFile(
      `diffloop-workspace-backup-${new Date().toISOString().slice(0, 10)}.json`,
      json,
      'application/json',
    );
  }

  async function handleImportFile(file: File): Promise<void> {
    try {
      const text = await file.text();
      await importWorkspaceJson(text);
      setStatusMsg('Workspace restored from JSON backup.');
      await onRefresh();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to import JSON.');
    }
  }

  async function handleWipeAll(): Promise<void> {
    await clearAllWorkspaceData();
    setStatusMsg('All local workspace data cleared.');
    await onRefresh();
  }

  return (
    <div className="space-y-6">
      {statusMsg && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Domain Allowlist & Capture Rules */}
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
          <h3 className="text-sm font-semibold">Capture & Domain Allowlist</h3>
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
              Minimum Diff Change Ratio (0.00 – 1.00, default 0.05)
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
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-semibold">On-Device PII Redaction Shield</h3>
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
              placeholder="e.g., ProjectApollo, InternalCodename"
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
              {previewResult.redactedText} ({previewResult.report.totalRedacted} scrubbed)
            </div>
          </div>
        </div>
      </div>

      {/* BYOK Local Key Vault */}
      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-zinc-500" />
            <h3 className="text-sm font-semibold">Local BYOK Key Vault & Ollama Config</h3>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-400">
            <AlertCircle className="w-3.5 h-3.5" />
            Stored strictly in browser IndexedDB — never sent to any DiffLoop server.
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">Ollama Endpoint ($0)</label>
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
              className="mt-1.5 w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">OpenAI API Key (BYOK)</label>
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
              className="mt-1.5 w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">Anthropic API Key (BYOK)</label>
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
              className="mt-1.5 w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">Gemini API Key (BYOK)</label>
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
              className="mt-1.5 w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent px-2.5 py-1.5 font-mono"
            />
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
              Export Workspace JSON
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file);
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Import Workspace JSON
            </button>

            <button
              type="button"
              onClick={() => void handleWipeAll()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Local DB
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 px-4 py-2 text-xs font-semibold cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            Save All Settings
          </button>
        </div>
      </div>
    </div>
  );
}
