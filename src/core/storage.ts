import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { computeDiff } from './diffEngine';
import {
  createId,
  DEFAULT_ALLOWLISTED_DOMAINS,
  DEFAULT_PII_TOGGLES,
} from './defaults';
import {
  computeCaseRuleHash,
  computeDatasetHash,
  computeDiffSignatureHash,
  ENGINE_PIN_HASH,
  getCaseRuleVersion,
} from './determinism';
import { createDefaultTeamSync } from './teamSync';
import { getRuleFreshness } from './ruleHealth';
import type {
  CapturedDiff,
  DeterministicRubric,
  DiffHunk,
  ErrorTag,
  EvalCase,
  EvalDataset,
  EvalRunResult,
  RuleOverrideEntry,
  RuleScope,
  RuleTier,
  WorkspaceExportPayload,
  WorkspaceSettings,
} from './types';

export { createId, DEFAULT_ALLOWLISTED_DOMAINS, DEFAULT_PII_TOGGLES };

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
const PENDING_QUEUE_KEY = 'diffloop_pending_captures_queue';

export function createDefaultSettings(): WorkspaceSettings {
  return {
    id: SETTINGS_KEY,
    captureEnabled: true,
    allowlistedDomains: [...DEFAULT_ALLOWLISTED_DOMAINS],
    minChangeRatio: 0.05,
    piiToggles: { ...DEFAULT_PII_TOGGLES },
    customRedactionTerms: [],
    theme: 'light',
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
    teamSync: createDefaultTeamSync(),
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

export function notifyExtensionBadgeSync(): void {
  // Skip self-messaging when storage.ts is invoked inside the MV3 background service worker itself
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
      void chrome.runtime.sendMessage({ type: 'DIFFLOOP_SYNC_BADGE' }).catch(() => {});
    }
  } catch {
    // Ignore outside extension runtime.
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
    teamSync: { ...defaults.teamSync, ...(stored.teamSync ?? {}) },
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
    teamSync: { ...current.teamSync, ...(patch.teamSync ?? {}) },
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
  notifyExtensionBadgeSync();
  return capture;
}

export async function mergeIncomingCaptures(
  incoming: CapturedDiff[],
): Promise<{ added: number; updated: number; total: number }> {
  const db = await getDb();
  const existing = await db.getAll('captures');
  const map = new Map<string, CapturedDiff>(existing.map((c) => [c.id, c]));
  let added = 0;
  let updated = 0;

  for (const cap of incoming) {
    if (!cap || typeof cap.id !== 'string') continue;
    const prev = map.get(cap.id);
    if (!prev) {
      map.set(cap.id, cap);
      added += 1;
    } else if (prev.status === 'pending' && cap.status !== 'pending') {
      map.set(cap.id, cap);
      updated += 1;
    }
  }

  if (added > 0 || updated > 0) {
    const tx = db.transaction('captures', 'readwrite');
    for (const c of map.values()) {
      await tx.store.put(c);
    }
    await tx.done;
    broadcastWorkspaceSync('captures_updated');
    notifyExtensionBadgeSync();
  }

  return { added, updated, total: map.size };
}

export async function deleteCapture(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('captures', id);
  broadcastWorkspaceSync('captures_updated');
  notifyExtensionBadgeSync();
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
  const normalizedCases = dataset.cases.map((c) => ({
    ...c,
    ruleVersion: getCaseRuleVersion(c),
    ruleHash: c.ruleHash || computeCaseRuleHash(c),
  }));
  const base: EvalDataset = {
    ...dataset,
    cases: normalizedCases,
    enginePinHash: dataset.enginePinHash || ENGINE_PIN_HASH,
    updatedAt: new Date().toISOString(),
  };
  const updated: EvalDataset = {
    ...base,
    datasetHash: computeDatasetHash(base),
  };
  await db.put('datasets', updated);
  broadcastWorkspaceSync('datasets_updated');
  return updated;
}

export async function repinDatasetEngineHash(datasetId: string): Promise<EvalDataset> {
  const dataset = await getDataset(datasetId);
  if (!dataset) {
    throw new Error(`Dataset not found: ${datasetId}`);
  }
  const repinnedCases = dataset.cases.map((c) => ({
    ...c,
    enginePinHash: ENGINE_PIN_HASH,
    diffHash: computeDiffSignatureHash(c.badAiOutput, c.expectedHumanOutput),
    ruleVersion: getCaseRuleVersion(c),
    ruleHash: computeCaseRuleHash(c),
  }));
  return saveDataset({
    ...dataset,
    enginePinHash: ENGINE_PIN_HASH,
    cases: repinnedCases,
  });
}

export async function updateCaseRule(
  datasetId: string,
  caseId: string,
  patch: {
    rubric?: Partial<EvalCase['rubric']>;
    scope?: RuleScope;
    tier?: RuleTier;
    qaNote?: string;
  },
): Promise<EvalDataset> {
  const dataset = await getDataset(datasetId);
  if (!dataset) {
    throw new Error(`Dataset not found: ${datasetId}`);
  }

  const nextCases = dataset.cases.map((c) => {
    if (c.id !== caseId) return c;
    const prevHash = c.ruleHash || computeCaseRuleHash(c);
    const nextCandidate: EvalCase = {
      ...c,
      scope: patch.scope ?? c.scope,
      tier: patch.tier ?? c.tier,
      qaNote: patch.qaNote !== undefined ? patch.qaNote : c.qaNote,
      rubric: patch.rubric ? { ...c.rubric, ...patch.rubric } : c.rubric,
    };
    const nextHash = computeCaseRuleHash(nextCandidate);
    const changed = prevHash !== nextHash;
    return {
      ...nextCandidate,
      ruleVersion: changed ? getCaseRuleVersion(c) + 1 : getCaseRuleVersion(c),
      ruleHash: nextHash,
    };
  });

  return saveDataset({ ...dataset, cases: nextCases });
}

export async function clearCaseOverrideLog(
  datasetId: string,
  caseId: string,
): Promise<EvalDataset> {
  const dataset = await getDataset(datasetId);
  if (!dataset) {
    throw new Error(`Dataset not found: ${datasetId}`);
  }
  const nextCases = dataset.cases.map((c) =>
    c.id === caseId ? { ...c, overrideLog: [] } : c,
  );
  return saveDataset({ ...dataset, cases: nextCases });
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

export async function removeCaseFromDataset(
  datasetId: string,
  caseId: string,
): Promise<EvalDataset> {
  const existing = await getDataset(datasetId);
  if (!existing) {
    throw new Error(`Dataset not found: ${datasetId}`);
  }
  const nextCases = existing.cases.filter((c) => c.id !== caseId);
  return saveDataset({ ...existing, cases: nextCases });
}

const NON_NAME_GREETING_WORDS = new Set([
  'team',
  'there',
  'support',
  'everyone',
  'all',
  'folks',
  'customer',
  'agent',
  'friend',
]);

export function detectCandidateNamesInCapture(capture: CapturedDiff): string[] {
  const combined = `${capture.customerContext}\n${capture.aiDraft}\n${capture.humanFinal}`;
  const salutationRe =
    /(?:^|\b)(?:Hi|Hello|Hey|Dear)\s+([A-Z][a-z]{2,20})(?:\s+([A-Z][a-z]{2,20}))?(?=[,!.\s])/g;
  const found: string[] = [];
  const seen = new Set<string>();

  let match: RegExpExecArray | null;
  while ((match = salutationRe.exec(combined)) !== null) {
    const first = match[1]?.trim();
    const last = match[2]?.trim();
    const candidates = last ? [`${first} ${last}`, first] : [first];
    for (const c of candidates) {
      if (!c) continue;
      const lower = c.toLowerCase();
      if (NON_NAME_GREETING_WORDS.has(lower) || seen.has(lower)) continue;
      seen.add(lower);
      found.push(c);
    }
  }
  return found.slice(0, 4);
}

export async function manualScrubCaptureTerm(
  captureId: string,
  rawTerm: string,
  placeholderPrefix: 'NAME' | 'ADDRESS' | 'TERM' = 'NAME',
  addToBlocklist = false,
): Promise<CapturedDiff> {
  const existing = await getCapture(captureId);
  if (!existing) {
    throw new Error(`Capture not found: ${captureId}`);
  }

  const cleanTerm = rawTerm.trim();
  if (cleanTerm.length < 2 || /^\[[A-Z]+_\d+\]$/.test(cleanTerm)) {
    return existing;
  }

  const allText = `${existing.customerContext}\n${existing.aiDraft}\n${existing.humanFinal}`;
  const existingIdxMatches = Array.from(
    allText.matchAll(new RegExp(`\\[${placeholderPrefix}_(\\d+)\\]`, 'g')),
  );
  const maxIdx = existingIdxMatches.reduce((max, m) => Math.max(max, Number(m[1]) || 0), 0);
  const placeholder = `[${placeholderPrefix}_${maxIdx + 1}]`;

  const escaped = cleanTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startsWord = /^\w/.test(cleanTerm);
  const endsWord = /\w$/.test(cleanTerm);
  const re = new RegExp(
    `${startsWord ? '(?<![A-Za-z0-9_])' : ''}${escaped}${endsWord ? '(?![A-Za-z0-9_])' : ''}`,
    'gi',
  );

  let scrubCount = 0;
  const scrubString = (input: string): string =>
    input.replace(re, () => {
      scrubCount += 1;
      return placeholder;
    });

  const nextContext = scrubString(existing.customerContext);
  const nextAi = scrubString(existing.aiDraft);
  const nextHuman = scrubString(existing.humanFinal);

  if (scrubCount === 0) {
    return existing;
  }

  const { diffHunks, changeRatio } = computeDiff(nextAi, nextHuman);
  const updated: CapturedDiff = {
    ...existing,
    customerContext: nextContext,
    aiDraft: nextAi,
    humanFinal: nextHuman,
    diffHunks,
    changeRatio,
    enginePinHash: ENGINE_PIN_HASH,
    diffHash: computeDiffSignatureHash(nextAi, nextHuman, diffHunks),
    redactionReport: {
      totalRedacted: existing.redactionReport.totalRedacted + scrubCount,
      counts: {
        ...existing.redactionReport.counts,
        customTerm: existing.redactionReport.counts.customTerm + scrubCount,
      },
    },
  };

  await saveCapture(updated);

  // Propagate manual scrub into any already-approved EvalCase entries across datasets
  const db = await getDb();
  const allDatasets = await db.getAll('datasets');
  for (const ds of allDatasets) {
    let dsModified = false;
    const nextCases = ds.cases.map((c) => {
      if (c.sourceCaptureId !== captureId) return c;
      const scrubbedCtx = c.inputContext.replace(re, placeholder);
      const scrubbedBad = c.badAiOutput.replace(re, placeholder);
      const scrubbedExpected = c.expectedHumanOutput.replace(re, placeholder);
      const scrubbedNote = c.qaNote ? c.qaNote.replace(re, placeholder) : c.qaNote;
      const scrubbedMustContain = c.rubric.mustContain
        .map((item) => item.replace(re, '').replace(/\s{2,}/g, ' ').trim())
        .filter(Boolean);
      const scrubbedMustNotContain = c.rubric.mustNotContain
        .map((item) => item.replace(re, '').replace(/\s{2,}/g, ' ').trim())
        .filter(Boolean);

      if (
        scrubbedCtx !== c.inputContext ||
        scrubbedBad !== c.badAiOutput ||
        scrubbedExpected !== c.expectedHumanOutput ||
        scrubbedNote !== c.qaNote ||
        scrubbedMustContain.join('|') !== c.rubric.mustContain.join('|') ||
        scrubbedMustNotContain.join('|') !== c.rubric.mustNotContain.join('|')
      ) {
        dsModified = true;
        const nextCaseDraft: EvalCase = {
          ...c,
          inputContext: scrubbedCtx,
          badAiOutput: scrubbedBad,
          expectedHumanOutput: scrubbedExpected,
          qaNote: scrubbedNote,
          enginePinHash: ENGINE_PIN_HASH,
          diffHash: computeDiffSignatureHash(scrubbedBad, scrubbedExpected),
          rubric: {
            ...c.rubric,
            mustContain: scrubbedMustContain,
            mustNotContain: scrubbedMustNotContain,
          },
        };
        const prevRuleHash = c.ruleHash || computeCaseRuleHash(c);
        const nextRuleHash = computeCaseRuleHash(nextCaseDraft);
        return {
          ...nextCaseDraft,
          ruleVersion:
            prevRuleHash !== nextRuleHash ? getCaseRuleVersion(c) + 1 : getCaseRuleVersion(c),
          ruleHash: nextRuleHash,
        };
      }
      return c;
    });

    if (dsModified) {
      await saveDataset({ ...ds, cases: nextCases });
    }
  }

  if (addToBlocklist) {
    const settings = await getSettings();
    const exists = settings.customRedactionTerms.some(
      (t) => t.toLowerCase() === cleanTerm.toLowerCase(),
    );
    if (!exists) {
      await saveSettings({
        customRedactionTerms: [...settings.customRedactionTerms, cleanTerm],
      });
    }
  }

  return updated;
}

// --- High-Signal Policy Rubric Auto-Derivation & Capture Approval ---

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
  'dear',
  'hey',
  'hi',
  'team',
  'reaching',
  'contacting',
  'support',
  'regarding',
  'order',
  'initiated',
  'sent',
  'also',
  'very',
  'just',
  'here',
  'there',
  'their',
  'these',
  'those',
  'unfortunately',
  'after',
  'before',
  'under',
  'about',
  'since',
  'because',
  'however',
  'still',
  'already',
  'currently',
  'usually',
  'updated',
  'original',
  'payment',
  'method',
  'questions',
  'details',
  'account',
  'today',
  'yesterday',
  'tomorrow',
  'would',
  'could',
  'should',
  'cannot',
  'which',
  'where',
  'while',
  'within',
  'without',
  'through',
  'between',
]);

const GREETING_NOISE_RE =
  /^(?:(?:hi|hello|hey|dear)\s+[a-z0-9_-]+[,!:]?\s*)?(?:(?:thanks|thank you)\s+for\s+(?:reaching out|contacting(?:\s+support)?)[,!.]?\s*)?/i;

const PLACEHOLDER_TOKEN_RE = /^\[(?:EMAIL|PHONE|SSN|CARD|ORDER|TERM|NAME|ADDRESS)_\d+\]$/i;

const HIGH_SIGNAL_POLICY_PATTERNS: RegExp[] = [
  /\b\d+(?:\s*-\s*\d+)?\s*(?:-\s*)?(?:business\s+)?(?:day|days|hour|hours|hr|hrs|week|weeks|month|months)\b/gi,
  /\$\d+(?:,\d{3})*(?:\.\d{2})?\b/g,
  /\b\d+(?:\.\d+)?%/g,
  /\b(?:full refund|partial refund|store credit|immediate reversal|overnight replacement|free replacement|final sale|all sales are final|cannot issue a refund|contact your bank|at your own shipping expense|do not need to ship|discard)\b/gi,
];

function extractHighSignalPhrases(
  hunks: DiffHunk[],
  kind: 'added' | 'removed',
  fullSideText: string,
  otherText: string,
  limit = 3,
): string[] {
  const lowerOther = otherText.toLowerCase();
  const highPriority: string[] = [];
  const fallbackTokens: string[] = [];

  const relevantChunks: string[] = [];
  for (const hunk of hunks) {
    const matchesKind = kind === 'added' ? Boolean(hunk.added) : Boolean(hunk.removed);
    if (!matchesKind) continue;
    const stripped = hunk.value.replace(GREETING_NOISE_RE, '').trim();
    if (stripped) relevantChunks.push(stripped);
  }

  // 1. Scan fullSideText for explicit policy windows, percentages, amounts, and concrete SOP actions
  // that do NOT appear on the opposite side (catching "14 days" vs "3-5 business days" even when "days" is shared)
  for (const pattern of HIGH_SIGNAL_POLICY_PATTERNS) {
    const matches = fullSideText.match(pattern) ?? [];
    for (const rawMatch of matches) {
      const cleaned = rawMatch.trim();
      if (cleaned.length >= 2 && !lowerOther.includes(cleaned.toLowerCase())) {
        highPriority.push(cleaned);
      }
    }
  }

  // 2. Fall back to substantive domain words (skipping salutations, PII placeholders, and filler)
  for (const chunk of relevantChunks) {
    const words = chunk.split(/\s+/);
    for (const raw of words) {
      const token = raw.replace(/^[.,!?;:"'()]+|[.,!?;:"'()]+$/g, '');
      if (
        token.length >= 4 &&
        !PLACEHOLDER_TOKEN_RE.test(token) &&
        !STOP_WORDS.has(token.toLowerCase()) &&
        !lowerOther.includes(token.toLowerCase())
      ) {
        fallbackTokens.push(token);
      }
    }
  }

  // Only fall back to individual content tokens when no high-signal policy/numeric phrase matched,
  // preventing filler words ("updated", "Unfortunately", "after") from leaking into rubrics.
  const combined = highPriority.length > 0 ? highPriority : fallbackTokens;
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const candidate of combined) {
    const lower = candidate.toLowerCase();
    // Skip single tokens already covered by a multi-word policy phrase (e.g. "30-day" covers "days")
    if (seen.has(lower) || deduped.some((existing) => existing.toLowerCase().includes(lower))) {
      continue;
    }
    seen.add(lower);
    deduped.push(candidate);
    if (deduped.length >= limit) break;
  }

  return deduped;
}

export function deriveRubricFromCapture(capture: CapturedDiff): DeterministicRubric {
  const mustContain = extractHighSignalPhrases(
    capture.diffHunks,
    'added',
    capture.humanFinal,
    capture.aiDraft,
    3,
  );
  const mustNotContain = extractHighSignalPhrases(
    capture.diffHunks,
    'removed',
    capture.aiDraft,
    capture.humanFinal,
    3,
  );

  // Only enforce n-gram lexical similarity when no concrete phrase rules could be derived,
  // avoiding brittle false negatives when real LLMs paraphrase valid policy-compliant replies.
  if (mustContain.length === 0 && mustNotContain.length === 0) {
    return {
      mustContain: [],
      mustNotContain: [],
      minNgramSimilarity: 0.15,
    };
  }

  return {
    mustContain,
    mustNotContain,
  };
}

export interface ApproveOverrideTarget {
  existingCaseId: string;
  severity: 'blocking' | 'warning';
}

export interface ApproveCaptureInput {
  datasetId?: string;
  newDatasetName?: string;
  tags: ErrorTag[];
  customTag?: string;
  qaNote?: string;
  scope?: EvalCase['scope'];
  tier?: RuleTier;
  overrideReason?: string;
  overriddenRules?: ApproveOverrideTarget[];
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

  const effectiveScope = input.scope ?? existing.scope ?? 'customer_replies';
  const effectiveTier = input.tier ?? existing.tier;
  const updatedCapture: CapturedDiff = {
    ...existing,
    status: 'approved',
    tags: input.tags.length > 0 ? [...input.tags] : ['wrong_policy'],
    customTag: input.customTag?.trim() || undefined,
    qaNote: input.qaNote?.trim() || undefined,
    scope: effectiveScope,
    tier: effectiveTier,
    datasetId: dataset.id,
  };
  await saveCapture(updatedCapture);

  const rubric = deriveRubricFromCapture(updatedCapture);
  const existingCaseIdx = dataset.cases.findIndex((c) => c.sourceCaptureId === updatedCapture.id);
  const prevCase = existingCaseIdx >= 0 ? dataset.cases[existingCaseIdx] : null;
  const nowIso = new Date().toISOString();
  const nextRuleHash = computeCaseRuleHash({
    scope: effectiveScope,
    tier: effectiveTier,
    qaNote: updatedCapture.qaNote,
    rubric,
  });
  const prevRuleHash = prevCase ? prevCase.ruleHash || computeCaseRuleHash(prevCase) : null;
  const nextRuleVersion = prevCase
    ? prevRuleHash !== nextRuleHash
      ? getCaseRuleVersion(prevCase) + 1
      : getCaseRuleVersion(prevCase)
    : 1;
  const evalCase: EvalCase = {
    id: prevCase ? prevCase.id : createId('case'),
    sourceCaptureId: updatedCapture.id,
    inputContext: updatedCapture.customerContext,
    badAiOutput: updatedCapture.aiDraft,
    expectedHumanOutput: updatedCapture.humanFinal,
    tags: [...updatedCapture.tags],
    qaNote: updatedCapture.qaNote,
    scope: effectiveScope,
    tier: effectiveTier,
    rubric,
    createdAt: prevCase?.createdAt || nowIso,
    lastMatchedAt: nowIso,
    matchCount: (prevCase?.matchCount ?? 0) + 1,
    enginePinHash: updatedCapture.enginePinHash || ENGINE_PIN_HASH,
    diffHash: computeDiffSignatureHash(updatedCapture.aiDraft, updatedCapture.humanFinal, updatedCapture.diffHunks),
    ruleVersion: nextRuleVersion,
    ruleHash: nextRuleHash,
    overrideLog: prevCase?.overrideLog ? [...prevCase.overrideLog] : undefined,
  };

  let nextCases = [...dataset.cases];
  if (existingCaseIdx >= 0) {
    nextCases[existingCaseIdx] = evalCase;
  } else {
    nextCases.push(evalCase);
  }

  // Record conflict override entries on every overridden existing rule so drift is traceable.
  if (input.overriddenRules && input.overriddenRules.length > 0) {
    const severityByCaseId = new Map<string, 'blocking' | 'warning'>();
    for (const target of input.overriddenRules) {
      if (target.existingCaseId === evalCase.id) continue;
      const existingSev = severityByCaseId.get(target.existingCaseId);
      if (!existingSev || target.severity === 'blocking') {
        severityByCaseId.set(target.existingCaseId, target.severity);
      }
    }
    const cleanReason =
      input.overrideReason?.trim() || 'Approved despite conflict warning (no reason entered)';

    nextCases = nextCases.map((c) => {
      const severity = severityByCaseId.get(c.id);
      if (!severity) return c;
      const entry: RuleOverrideEntry = {
        id: createId('ovr'),
        overriddenByCaptureId: updatedCapture.id,
        overriddenByCaseId: evalCase.id,
        severity,
        reason: cleanReason,
        newRuleScope: effectiveScope,
        createdAt: nowIso,
      };
      return {
        ...c,
        overrideLog: [...(c.overrideLog ?? []), entry],
      };
    });
  }

  const updatedDataset = await saveDataset({
    ...dataset,
    cases: nextCases,
  });

  return { capture: updatedCapture, dataset: updatedDataset, evalCase };
}

/**
 * Marks a capture as a One-Off negative control ("Do Not Learn") and removes any
 * previously approved EvalCase linked to this capture so it is never enforced as a rule.
 */
export async function markCaptureAsOneOff(
  captureId: string,
  qaNote?: string,
): Promise<CapturedDiff> {
  const existing = await getCapture(captureId);
  if (!existing) {
    throw new Error(`Capture not found: ${captureId}`);
  }

  const updated: CapturedDiff = {
    ...existing,
    status: 'one_off',
    datasetId: undefined,
    qaNote: qaNote?.trim() || existing.qaNote,
  };
  await saveCapture(updated);

  // If this capture had previously been approved into any dataset, unlink and remove its rule case.
  const allDatasets = await listDatasets();
  for (const ds of allDatasets) {
    if (ds.cases.some((c) => c.sourceCaptureId === captureId)) {
      await saveDataset({
        ...ds,
        cases: ds.cases.filter((c) => c.sourceCaptureId !== captureId),
      });
    }
  }

  return updated;
}

export async function recordRuleMatchActivity(
  datasetId: string,
  matchedCaseIds: string[],
): Promise<EvalDataset | null> {
  if (matchedCaseIds.length === 0) return null;
  const dataset = await getDataset(datasetId);
  if (!dataset) return null;

  const matchedSet = new Set(matchedCaseIds);
  const nowIso = new Date().toISOString();
  let changed = false;

  const nextCases = dataset.cases.map((c) => {
    if (!matchedSet.has(c.id)) return c;
    changed = true;
    return {
      ...c,
      createdAt: c.createdAt || dataset.createdAt,
      lastMatchedAt: nowIso,
      matchCount: (c.matchCount ?? 0) + 1,
    };
  });

  if (!changed) return dataset;
  return saveDataset({ ...dataset, cases: nextCases });
}

export async function keepCaseInDataset(
  datasetId: string,
  caseId: string,
  nowIso = new Date().toISOString(),
): Promise<EvalDataset> {
  const dataset = await getDataset(datasetId);
  if (!dataset) {
    throw new Error(`Dataset not found: ${datasetId}`);
  }
  const nextCases = dataset.cases.map((c) =>
    c.id === caseId
      ? {
          ...c,
          createdAt: c.createdAt || dataset.createdAt,
          lastReviewedAt: nowIso,
        }
      : c,
  );
  return saveDataset({ ...dataset, cases: nextCases });
}

export async function pruneStaleCasesFromDataset(
  datasetId: string,
  staleThresholdDays = 30,
  nowMs = Date.now(),
): Promise<{ dataset: EvalDataset; removedCount: number }> {
  const dataset = await getDataset(datasetId);
  if (!dataset) {
    throw new Error(`Dataset not found: ${datasetId}`);
  }
  const kept = dataset.cases.filter(
    (c) => !getRuleFreshness(c, dataset.createdAt, staleThresholdDays, nowMs).isStale,
  );
  const removedCount = dataset.cases.length - kept.length;
  if (removedCount === 0) {
    return { dataset, removedCount: 0 };
  }
  const updated = await saveDataset({ ...dataset, cases: kept });
  return { dataset: updated, removedCount };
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

export async function deleteEvalRun(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('evalRuns', id);
  broadcastWorkspaceSync('eval_runs_updated');
}

// --- Workspace Backup, Safe Key Stripping & Team Merge Import ---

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

  const defaults = createDefaultSettings();
  await mirrorSettingsToChromeStorage(defaults);
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.remove(PENDING_QUEUE_KEY);
    }
  } catch {
    // Ignore outside extension context.
  }

  broadcastWorkspaceSync('workspace_cleared');
  notifyExtensionBadgeSync();
}

export interface ExportWorkspaceOptions {
  /** Defaults to false so sharing workspace JSON never leaks secret BYOK API keys. */
  includeByokKeys?: boolean;
}

export async function exportWorkspaceJson(options?: ExportWorkspaceOptions): Promise<string> {
  const db = await getDb();
  const [captures, datasets, evalRuns, settings] = await Promise.all([
    db.getAll('captures'),
    db.getAll('datasets'),
    db.getAll('evalRuns'),
    getSettings(),
  ]);

  const includeKeys = Boolean(options?.includeByokKeys);
  const safeSettings: WorkspaceSettings = includeKeys
    ? settings
    : {
        ...settings,
        byokKeys: {
          ...settings.byokKeys,
          openaiApiKey: '',
          anthropicApiKey: '',
          geminiApiKey: '',
        },
        teamSync: {
          ...settings.teamSync,
          webhookSecret: '',
          githubToken: '',
        },
      };

  const payload: WorkspaceExportPayload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    captures,
    datasets,
    evalRuns,
    settings: safeSettings,
  };

  return JSON.stringify(payload, null, 2);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface ImportWorkspaceOptions {
  /**
   * 'replace' (default): full backup restore (wipes existing stores, preserving local BYOK keys if incoming keys are blank).
   * 'merge': non-destructive team handoff (merges new captures, datasets/cases, and evalRuns without wiping local data).
   */
  mode?: 'replace' | 'merge';
}

export interface ImportWorkspaceResult extends WorkspaceExportPayload {
  summary: {
    mode: 'replace' | 'merge';
    addedCaptures: number;
    totalCaptures: number;
    totalDatasets: number;
  };
}

export async function importWorkspaceJson(
  rawJson: string,
  options?: ImportWorkspaceOptions,
): Promise<ImportWorkspaceResult> {
  const mode = options?.mode ?? 'replace';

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

  const incomingCaptures = parsed.captures as CapturedDiff[];
  const incomingDatasets = parsed.datasets as EvalDataset[];
  const incomingRuns = parsed.evalRuns as EvalRunResult[];
  const rawSettings = parsed.settings as Partial<WorkspaceSettings>;

  const defaults = createDefaultSettings();
  const currentLocalSettings = await getSettings();
  const db = await getDb();

  if (mode === 'merge') {
    const [existingCaptures, existingDatasets, existingRuns] = await Promise.all([
      db.getAll('captures'),
      db.getAll('datasets'),
      db.getAll('evalRuns'),
    ]);

    const captureMap = new Map<string, CapturedDiff>(existingCaptures.map((c) => [c.id, c]));
    let addedCaptures = 0;
    for (const incoming of incomingCaptures) {
      const existing = captureMap.get(incoming.id);
      if (!existing) {
        captureMap.set(incoming.id, incoming);
        addedCaptures += 1;
      } else if (existing.status === 'pending' && incoming.status !== 'pending') {
        captureMap.set(incoming.id, incoming);
      }
    }

    const datasetMap = new Map<string, EvalDataset>(existingDatasets.map((d) => [d.id, d]));
    for (const incomingDs of incomingDatasets) {
      const existingDs = datasetMap.get(incomingDs.id);
      if (!existingDs) {
        datasetMap.set(incomingDs.id, incomingDs);
      } else {
        const mergedCases = [...existingDs.cases];
        for (const c of incomingDs.cases) {
          const dup = mergedCases.some(
            (ec) => ec.id === c.id || ec.sourceCaptureId === c.sourceCaptureId,
          );
          if (!dup) mergedCases.push(c);
        }
        datasetMap.set(incomingDs.id, {
          ...existingDs,
          cases: mergedCases,
          updatedAt:
            incomingDs.updatedAt > existingDs.updatedAt
              ? incomingDs.updatedAt
              : existingDs.updatedAt,
        });
      }
    }

    const runMap = new Map<string, EvalRunResult>(existingRuns.map((r) => [r.id, r]));
    for (const r of incomingRuns) {
      if (!runMap.has(r.id)) runMap.set(r.id, r);
    }

    const mergedTerms = Array.from(
      new Set([
        ...currentLocalSettings.customRedactionTerms,
        ...(rawSettings.customRedactionTerms ?? []),
      ]),
    );
    const mergedSettings: WorkspaceSettings = {
      ...currentLocalSettings,
      customRedactionTerms: mergedTerms,
    };

    const tx = db.transaction(['captures', 'datasets', 'evalRuns', 'settings'], 'readwrite');
    for (const c of captureMap.values()) {
      await tx.objectStore('captures').put(c);
    }
    for (const d of datasetMap.values()) {
      await tx.objectStore('datasets').put(d);
    }
    for (const r of runMap.values()) {
      await tx.objectStore('evalRuns').put(r);
    }
    await tx.objectStore('settings').put(mergedSettings);
    await tx.done;

    await mirrorSettingsToChromeStorage(mergedSettings);
    broadcastWorkspaceSync('workspace_imported');
    notifyExtensionBadgeSync();

    return {
      schemaVersion: 1,
      exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
      captures: Array.from(captureMap.values()),
      datasets: Array.from(datasetMap.values()),
      evalRuns: Array.from(runMap.values()),
      settings: mergedSettings,
      summary: {
        mode: 'merge',
        addedCaptures,
        totalCaptures: captureMap.size,
        totalDatasets: datasetMap.size,
      },
    };
  }

  // 'replace' mode: restore full backup while preserving any local BYOK / Team Sync credentials if incoming were stripped
  const incomingByok = rawSettings.byokKeys ?? ({} as Partial<WorkspaceSettings['byokKeys']>);
  const incomingTeam = rawSettings.teamSync ?? ({} as Partial<WorkspaceSettings['teamSync']>);
  const mergedSettings: WorkspaceSettings = {
    ...defaults,
    ...rawSettings,
    id: SETTINGS_KEY,
    piiToggles: { ...defaults.piiToggles, ...(rawSettings.piiToggles ?? {}) },
    byokKeys: {
      ...defaults.byokKeys,
      ...incomingByok,
      openaiApiKey: incomingByok.openaiApiKey || currentLocalSettings.byokKeys.openaiApiKey,
      anthropicApiKey:
        incomingByok.anthropicApiKey || currentLocalSettings.byokKeys.anthropicApiKey,
      geminiApiKey: incomingByok.geminiApiKey || currentLocalSettings.byokKeys.geminiApiKey,
    },
    teamSync: {
      ...defaults.teamSync,
      ...incomingTeam,
      webhookSecret: incomingTeam.webhookSecret || currentLocalSettings.teamSync.webhookSecret,
      githubToken: incomingTeam.githubToken || currentLocalSettings.teamSync.githubToken,
    },
  };

  const tx = db.transaction(['captures', 'datasets', 'evalRuns', 'settings'], 'readwrite');
  await Promise.all([
    tx.objectStore('captures').clear(),
    tx.objectStore('datasets').clear(),
    tx.objectStore('evalRuns').clear(),
    tx.objectStore('settings').clear(),
  ]);

  for (const capture of incomingCaptures) {
    await tx.objectStore('captures').put(capture);
  }
  for (const dataset of incomingDatasets) {
    await tx.objectStore('datasets').put(dataset);
  }
  for (const run of incomingRuns) {
    await tx.objectStore('evalRuns').put(run);
  }
  await tx.objectStore('settings').put(mergedSettings);
  await tx.done;

  await mirrorSettingsToChromeStorage(mergedSettings);
  broadcastWorkspaceSync('workspace_imported');
  notifyExtensionBadgeSync();

  return {
    schemaVersion: 1,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    captures: incomingCaptures,
    datasets: incomingDatasets,
    evalRuns: incomingRuns,
    settings: mergedSettings,
    summary: {
      mode: 'replace',
      addedCaptures: incomingCaptures.length,
      totalCaptures: incomingCaptures.length,
      totalDatasets: incomingDatasets.length,
    },
  };
}
