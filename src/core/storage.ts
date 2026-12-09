import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  CapturedDiff,
  DeterministicRubric,
  DiffHunk,
  ErrorTag,
  EvalCase,
  EvalDataset,
  EvalRunResult,
  WorkspaceExportPayload,
  WorkspaceSettings,
} from './types';

interface DiffLoopDB extends DBSchema {
  captures: {
    key: string;
    value: CapturedDiff;
    indexes: { 'by-createdAt': string; 'by-status': string };
  };
  datasets: {
    key: string;
    value: EvalDataset;
    indexes: { 'by-updatedAt': string };
  };
  evalRuns: {
    key: string;
    value: EvalRunResult;
    indexes: { 'by-createdAt': string };
  };
  settings: {
    key: string;
    value: WorkspaceSettings;
  };
}

const DB_NAME = 'diffloop_db';
const DB_VERSION = 1;
const SETTINGS_KEY = 'workspace_settings';
const SYNC_CHANNEL_NAME = 'diffloop_sync';

export const DEFAULT_ALLOWLISTED_DOMAINS = [
  'localhost',
  '127.0.0.1',
  'mail.google.com',
  'app.intercom.com',
  'zendesk.com',
  'chatgpt.com',
  'claude.ai',
];

export function createDefaultSettings(): WorkspaceSettings {
  return {
    id: SETTINGS_KEY,
    captureEnabled: true,
    allowlistedDomains: [...DEFAULT_ALLOWLISTED_DOMAINS],
    minChangeRatio: 0.05,
    piiToggles: {
      email: true,
      phone: true,
      ssn: true,
      creditCard: true,
      orderId: true,
      customTerm: true,
    },
    customRedactionTerms: [],
    theme: 'dark',
    byokKeys: {
      ollamaEndpoint: 'http://localhost:11434',
      ollamaModel: 'llama3.2',
      openaiApiKey: '',
      openaiModel: 'gpt-4o-mini',
      anthropicApiKey: '',
      anthropicModel: 'claude-3-5-haiku-latest',
      geminiApiKey: '',
      geminiModel: 'gemini-2.5-flash',
    },
  };
}

let dbPromise: Promise<IDBPDatabase<DiffLoopDB>> | null = null;

async function getDb(): Promise<IDBPDatabase<DiffLoopDB>> {
  if (!dbPromise) {
    dbPromise = openDB<DiffLoopDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('captures')) {
          const capturesStore = db.createObjectStore('captures', { keyPath: 'id' });
          capturesStore.createIndex('by-createdAt', 'createdAt');
          capturesStore.createIndex('by-status', 'status');
        }
        if (!db.objectStoreNames.contains('datasets')) {
          const datasetsStore = db.createObjectStore('datasets', { keyPath: 'id' });
          datasetsStore.createIndex('by-updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('evalRuns')) {
          const runsStore = db.createObjectStore('evalRuns', { keyPath: 'id' });
          runsStore.createIndex('by-createdAt', 'createdAt');
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'id' });
        }
      },
    });
  }
  return dbPromise;
}

export async function closeStorageConnection(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise;
    db.close();
    dbPromise = null;
  }
}

export function broadcastWorkspaceSync(eventType: string): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
      ch.postMessage({ type: eventType, timestamp: Date.now() });
      ch.close();
    }
  } catch {
    // Ignore broadcast failures in restricted contexts.
  }
}

export function subscribeWorkspaceSync(onSync: () => void): () => void {
  if (typeof BroadcastChannel === 'undefined') {
    return () => {};
  }
  const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
  const handler = () => onSync();
  ch.addEventListener('message', handler);
  return () => {
    ch.removeEventListener('message', handler);
    ch.close();
  };
}

async function mirrorSettingsToChromeStorage(settings: WorkspaceSettings): Promise<void> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set({
        diffloop_capture_config: {
          captureEnabled: settings.captureEnabled,
          allowlistedDomains: settings.allowlistedDomains,
          minChangeRatio: settings.minChangeRatio,
          piiToggles: settings.piiToggles,
          customRedactionTerms: settings.customRedactionTerms,
          theme: settings.theme,
        },
      });
    }
  } catch {
    // Running outside extension context (e.g., localhost preview or unit tests).
  }
}

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// --- Settings ---

export async function getSettings(): Promise<WorkspaceSettings> {
  const db = await getDb();
  const stored = await db.get('settings', SETTINGS_KEY);
  const defaults = createDefaultSettings();
  if (!stored) {
    await db.put('settings', defaults);
    await mirrorSettingsToChromeStorage(defaults);
    return defaults;
  }
  return {
    ...defaults,
    ...stored,
    piiToggles: { ...defaults.piiToggles, ...(stored.piiToggles ?? {}) },
    byokKeys: { ...defaults.byokKeys, ...(stored.byokKeys ?? {}) },
  };
}

export async function saveSettings(
  patch: Partial<Omit<WorkspaceSettings, 'id'>>,
): Promise<WorkspaceSettings> {
  const current = await getSettings();
  const next: WorkspaceSettings = {
    ...current,
    ...patch,
    id: SETTINGS_KEY,
    piiToggles: { ...current.piiToggles, ...(patch.piiToggles ?? {}) },
    byokKeys: { ...current.byokKeys, ...(patch.byokKeys ?? {}) },
  };
  const db = await getDb();
  await db.put('settings', next);
  await mirrorSettingsToChromeStorage(next);
  broadcastWorkspaceSync('settings_updated');
  return next;
}

// --- Captures ---

export async function listCaptures(status?: CapturedDiff['status']): Promise<CapturedDiff[]> {
  const db = await getDb();
  const all = status
    ? await db.getAllFromIndex('captures', 'by-status', status)
    : await db.getAll('captures');
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getCapture(id: string): Promise<CapturedDiff | undefined> {
  const db = await getDb();
  return db.get('captures', id);
}

export async function saveCapture(capture: CapturedDiff): Promise<CapturedDiff> {
  const db = await getDb();
  await db.put('captures', capture);
  broadcastWorkspaceSync('captures_updated');
  return capture;
}

export async function deleteCapture(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('captures', id);
  broadcastWorkspaceSync('captures_updated');
}

// --- Datasets ---

export async function listDatasets(): Promise<EvalDataset[]> {
  const db = await getDb();
  const all = await db.getAll('datasets');
  return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getDataset(id: string): Promise<EvalDataset | undefined> {
  const db = await getDb();
  return db.get('datasets', id);
}

export async function saveDataset(dataset: EvalDataset): Promise<EvalDataset> {
  const db = await getDb();
  const updated: EvalDataset = {
    ...dataset,
    updatedAt: new Date().toISOString(),
  };
  await db.put('datasets', updated);
  broadcastWorkspaceSync('datasets_updated');
  return updated;
}

export async function createDataset(name: string, version = 'v1.0'): Promise<EvalDataset> {
  const now = new Date().toISOString();
  const dataset: EvalDataset = {
    id: createId('ds'),
    name: name.trim() || 'Support QA Suite',
    version: version.trim() || 'v1.0',
    createdAt: now,
    updatedAt: now,
    cases: [],
  };
  return saveDataset(dataset);
}

export function incrementSemverString(version: string): string {
  const match = version.match(/^v?(\d+)\.(\d+)$/i);
  if (match) {
    const major = Number(match[1]);
    const minor = Number(match[2]) + 1;
    return `v${major}.${minor}`;
  }
  return `${version}.1`;
}

export async function bumpDatasetVersion(
  datasetId: string,
  nextVersion?: string,
): Promise<EvalDataset> {
  const existing = await getDataset(datasetId);
  if (!existing) {
    throw new Error(`Dataset not found: ${datasetId}`);
  }
  const now = new Date().toISOString();
  const versioned: EvalDataset = {
    ...existing,
    id: createId('ds'),
    version: nextVersion?.trim() || incrementSemverString(existing.version),
    createdAt: now,
    updatedAt: now,
    cases: existing.cases.map((c) => ({
      ...c,
      rubric: {
        ...c.rubric,
        mustContain: [...c.rubric.mustContain],
        mustNotContain: [...c.rubric.mustNotContain],
      },
    })),
  };
  return saveDataset(versioned);
}

export async function deleteDataset(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('datasets', id);
  broadcastWorkspaceSync('datasets_updated');
}

// --- Rubric Auto-Derivation & Capture Approval ---

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'your',
  'you',
  'our',
  'have',
  'has',
  'will',
  'can',
  'are',
  'was',
  'were',
  'from',
  'please',
  'thank',
  'thanks',
  'hello',
  'sorry',
]);

function extractDistinctPhrases(
  hunks: DiffHunk[],
  kind: 'added' | 'removed',
  otherText: string,
  limit = 3,
): string[] {
  const lowerOther = otherText.toLowerCase();
  const candidates: string[] = [];

  for (const hunk of hunks) {
    const matchesKind = kind === 'added' ? Boolean(hunk.added) : Boolean(hunk.removed);
    if (!matchesKind) continue;

    const cleaned = hunk.value.trim().replace(/^[.,!?;:]+|[.,!?;:]+$/g, '');
    if (!cleaned || cleaned.length < 3) continue;

    // Prefer short multi-word chunks if concise, else meaningful individual tokens.
    if (cleaned.length <= 36 && cleaned.split(/\s+/).length <= 4) {
      if (!lowerOther.includes(cleaned.toLowerCase())) {
        candidates.push(cleaned);
      }
      continue;
    }

    const words = cleaned.split(/\s+/);
    for (const raw of words) {
      const token = raw.replace(/^[.,!?;:"'()]+|[.,!?;:"'()]+$/g, '');
      if (
        token.length >= 3 &&
        !STOP_WORDS.has(token.toLowerCase()) &&
        !lowerOther.includes(token.toLowerCase())
      ) {
        candidates.push(token);
      }
    }
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    const key = c.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(c);
    }
    if (deduped.length >= limit) break;
  }
  return deduped;
}

export function deriveRubricFromCapture(capture: CapturedDiff): DeterministicRubric {
  const mustContain = extractDistinctPhrases(capture.diffHunks, 'added', capture.aiDraft, 3);
  const mustNotContain = extractDistinctPhrases(capture.diffHunks, 'removed', capture.humanFinal, 3);

  return {
    mustContain,
    mustNotContain,
    minNgramSimilarity: 0.25,
  };
}

export interface ApproveCaptureInput {
  datasetId?: string;
  newDatasetName?: string;
  tags: ErrorTag[];
  customTag?: string;
  qaNote?: string;
}

export async function approveCaptureToDataset(
  captureId: string,
  input: ApproveCaptureInput,
): Promise<{ capture: CapturedDiff; dataset: EvalDataset; evalCase: EvalCase }> {
  const existing = await getCapture(captureId);
  if (!existing) {
    throw new Error(`Capture not found: ${captureId}`);
  }

  let dataset: EvalDataset | undefined;
  if (input.datasetId) {
    dataset = await getDataset(input.datasetId);
  }
  if (!dataset) {
    const allDatasets = await listDatasets();
    if (allDatasets.length > 0 && !input.newDatasetName) {
      dataset = allDatasets[0];
    } else {
      dataset = await createDataset(input.newDatasetName || 'Support QA Suite', 'v1.0');
    }
  }

  const updatedCapture: CapturedDiff = {
    ...existing,
    status: 'approved',
    tags: input.tags.length > 0 ? [...input.tags] : ['wrong_policy'],
    customTag: input.customTag?.trim() || undefined,
    qaNote: input.qaNote?.trim() || undefined,
    datasetId: dataset.id,
  };
  await saveCapture(updatedCapture);

  const rubric = deriveRubricFromCapture(updatedCapture);
  const existingCaseIdx = dataset.cases.findIndex((c) => c.sourceCaptureId === updatedCapture.id);
  const evalCase: EvalCase = {
    id: existingCaseIdx >= 0 ? dataset.cases[existingCaseIdx].id : createId('case'),
    sourceCaptureId: updatedCapture.id,
    inputContext: updatedCapture.customerContext,
    badAiOutput: updatedCapture.aiDraft,
    expectedHumanOutput: updatedCapture.humanFinal,
    tags: [...updatedCapture.tags],
    qaNote: updatedCapture.qaNote,
    rubric,
  };

  const nextCases = [...dataset.cases];
  if (existingCaseIdx >= 0) {
    nextCases[existingCaseIdx] = evalCase;
  } else {
    nextCases.push(evalCase);
  }

  const updatedDataset = await saveDataset({
    ...dataset,
    cases: nextCases,
  });

  return { capture: updatedCapture, dataset: updatedDataset, evalCase };
}

// --- Eval Runs ---

export async function listEvalRuns(datasetId?: string): Promise<EvalRunResult[]> {
  const db = await getDb();
  const all = await db.getAll('evalRuns');
  const filtered = datasetId ? all.filter((r) => r.datasetId === datasetId) : all;
  return filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function saveEvalRun(run: EvalRunResult): Promise<EvalRunResult> {
  const db = await getDb();
  await db.put('evalRuns', run);
  broadcastWorkspaceSync('eval_runs_updated');
  return run;
}

// --- Workspace Backup & Restore ---

export async function clearAllWorkspaceData(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['captures', 'datasets', 'evalRuns', 'settings'], 'readwrite');
  await Promise.all([
    tx.objectStore('captures').clear(),
    tx.objectStore('datasets').clear(),
    tx.objectStore('evalRuns').clear(),
    tx.objectStore('settings').clear(),
    tx.done,
  ]);
  broadcastWorkspaceSync('workspace_cleared');
}

export async function exportWorkspaceJson(): Promise<string> {
  const db = await getDb();
  const [captures, datasets, evalRuns, settings] = await Promise.all([
    db.getAll('captures'),
    db.getAll('datasets'),
    db.getAll('evalRuns'),
    getSettings(),
  ]);

  const payload: WorkspaceExportPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    captures,
    datasets,
    evalRuns,
    settings,
  };

  return JSON.stringify(payload, null, 2);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function importWorkspaceJson(rawJson: string): Promise<WorkspaceExportPayload> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid workspace JSON: failed to parse JSON.');
  }

  if (!isObjectRecord(parsed)) {
    throw new Error('Invalid workspace JSON: root must be an object.');
  }
  if (parsed.schemaVersion !== 1) {
    throw new Error('Invalid workspace JSON: unsupported schemaVersion.');
  }
  if (!Array.isArray(parsed.captures)) {
    throw new Error('Invalid workspace JSON: captures must be an array.');
  }
  if (!Array.isArray(parsed.datasets)) {
    throw new Error('Invalid workspace JSON: datasets must be an array.');
  }
  if (!Array.isArray(parsed.evalRuns)) {
    throw new Error('Invalid workspace JSON: evalRuns must be an array.');
  }
  if (!isObjectRecord(parsed.settings)) {
    throw new Error('Invalid workspace JSON: settings must be an object.');
  }

  for (const c of parsed.captures) {
    if (!isObjectRecord(c) || typeof c.id !== 'string' || typeof c.humanFinal !== 'string') {
      throw new Error('Invalid workspace JSON: malformed capture entry.');
    }
  }
  for (const d of parsed.datasets) {
    if (!isObjectRecord(d) || typeof d.id !== 'string' || !Array.isArray(d.cases)) {
      throw new Error('Invalid workspace JSON: malformed dataset entry.');
    }
  }
  for (const r of parsed.evalRuns) {
    if (!isObjectRecord(r) || typeof r.id !== 'string' || typeof r.datasetId !== 'string') {
      throw new Error('Invalid workspace JSON: malformed evalRun entry.');
    }
  }

  const defaults = createDefaultSettings();
  const rawSettings = parsed.settings as Partial<WorkspaceSettings>;
  const mergedSettings: WorkspaceSettings = {
    ...defaults,
    ...rawSettings,
    id: SETTINGS_KEY,
    piiToggles: { ...defaults.piiToggles, ...(rawSettings.piiToggles ?? {}) },
    byokKeys: { ...defaults.byokKeys, ...(rawSettings.byokKeys ?? {}) },
  };

  const payload: WorkspaceExportPayload = {
    schemaVersion: 1,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    captures: parsed.captures as CapturedDiff[],
    datasets: parsed.datasets as EvalDataset[],
    evalRuns: parsed.evalRuns as EvalRunResult[],
    settings: mergedSettings,
  };

  const db = await getDb();
  const tx = db.transaction(['captures', 'datasets', 'evalRuns', 'settings'], 'readwrite');
  await Promise.all([
    tx.objectStore('captures').clear(),
    tx.objectStore('datasets').clear(),
    tx.objectStore('evalRuns').clear(),
    tx.objectStore('settings').clear(),
  ]);

  for (const capture of payload.captures) {
    await tx.objectStore('captures').put(capture);
  }
  for (const dataset of payload.datasets) {
    await tx.objectStore('datasets').put(dataset);
  }
  for (const run of payload.evalRuns) {
    await tx.objectStore('evalRuns').put(run);
  }
  await tx.objectStore('settings').put(payload.settings);
  await tx.done;

  await mirrorSettingsToChromeStorage(payload.settings);
  broadcastWorkspaceSync('workspace_imported');

  return payload;
}
