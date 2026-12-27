import { computeDiff } from './diffEngine';
import type { CapturedDiff, TeamSyncConfig } from './types';

export interface TeamSyncPushResult {
  ok: boolean;
  message: string;
}

export interface TeamSyncPullResult {
  ok: boolean;
  captures: CapturedDiff[];
  skippedExisting: number;
  message: string;
}

export interface TeamSyncTestResult {
  ok: boolean;
  message: string;
}

export function createDefaultTeamSync(): TeamSyncConfig {
  return {
    mode: 'off',
    autoPush: false,
    repLabel: '',
    webhookUrl: '',
    webhookSecret: '',
    githubRepo: '',
    githubBranch: 'main',
    githubPath: 'diffloop-inbox',
    githubToken: '',
    previewConfirmed: false,
  };
}

/**
 * Removes a specific line from a capture's context, AI draft, and/or human final reply
 * before a Team Sync upload, then recomputes word-level diff hunks cleanly.
 */
export function dropLineFromCapture(
  capture: CapturedDiff,
  targetLine: string,
  section?: 'customerContext' | 'aiDraft' | 'humanFinal',
): CapturedDiff {
  const needle = targetLine.trim();
  if (!needle) return capture;

  const strip = (text: string): string =>
    text
      .split(/\r?\n/)
      .filter((line) => line.trim() !== needle)
      .join('\n')
      .trim();

  const nextContext =
    !section || section === 'customerContext' ? strip(capture.customerContext) : capture.customerContext;
  const nextDraft =
    !section || section === 'aiDraft' ? strip(capture.aiDraft) : capture.aiDraft;
  const nextFinal =
    !section || section === 'humanFinal' ? strip(capture.humanFinal) : capture.humanFinal;
  const { diffHunks, changeRatio } = computeDiff(nextDraft, nextFinal);

  return {
    ...capture,
    customerContext: nextContext,
    aiDraft: nextDraft,
    humanFinal: nextFinal,
    diffHunks,
    changeRatio,
  };
}

/**
 * Scans a capture for standalone 5 to 9 digit numbers (such as plain 6-digit customer
 * or account IDs like "482910") that regex PII redactors leave untouched, so users can
 * mask them in one click right inside the Team Sync pre-upload diff preview.
 */
export function detectPlainNumericIds(capture: CapturedDiff): string[] {
  const combined = `${capture.customerContext}\n${capture.aiDraft}\n${capture.humanFinal}`;
  // Strip existing placeholders before scanning
  const stripped = combined.replace(/\[[A-Z]+_\d+\]/g, ' ');
  const matches = stripped.match(/(?<![A-Za-z0-9_-])\d{5,9}(?![A-Za-z0-9_-])/g) ?? [];
  const seen = new Set<string>();
  const results: string[] = [];
  for (const m of matches) {
    if (seen.has(m)) continue;
    seen.add(m);
    results.push(m);
    if (results.length >= 6) break;
  }
  return results;
}

/**
 * Masks an arbitrary substring (such as a 6-digit customer ID like "482910") across
 * a capture's fields before Team Sync upload and updates redaction counts.
 */
export function maskTermInCapturePreview(
  capture: CapturedDiff,
  rawTerm: string,
  placeholder?: string,
): { capture: CapturedDiff; replacements: number; placeholder: string } {
  const term = rawTerm.trim();
  if (!term) return { capture, replacements: 0, placeholder: placeholder || '[ID_1]' };

  let resolvedPlaceholder = placeholder;
  if (!resolvedPlaceholder) {
    const combined = `${capture.customerContext}\n${capture.aiDraft}\n${capture.humanFinal}`;
    const existingIds = Array.from(combined.matchAll(/\[ID_(\d+)\]/g));
    const maxId = existingIds.reduce((max, m) => Math.max(max, Number(m[1]) || 0), 0);
    resolvedPlaceholder = `[ID_${maxId + 1}]`;
  }

  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(escaped, 'gi');
  let replacements = 0;

  const scrub = (text: string): string =>
    text.replace(re, () => {
      replacements += 1;
      return resolvedPlaceholder;
    });

  const nextContext = scrub(capture.customerContext);
  const nextDraft = scrub(capture.aiDraft);
  const nextFinal = scrub(capture.humanFinal);
  if (replacements === 0) return { capture, replacements: 0, placeholder: resolvedPlaceholder };

  const { diffHunks, changeRatio } = computeDiff(nextDraft, nextFinal);
  return {
    replacements,
    placeholder: resolvedPlaceholder,
    capture: {
      ...capture,
      customerContext: nextContext,
      aiDraft: nextDraft,
      humanFinal: nextFinal,
      diffHunks,
      changeRatio,
      redactionReport: {
        totalRedacted: capture.redactionReport.totalRedacted + replacements,
        counts: {
          ...capture.redactionReport.counts,
          customTerm: capture.redactionReport.counts.customTerm + replacements,
        },
      },
    },
  };
}

export function isSafeTeamWebhookUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isTeamSyncConfigured(config?: TeamSyncConfig | null): boolean {
  if (!config || config.mode === 'off') return false;
  if (config.mode === 'webhook') {
    return isSafeTeamWebhookUrl(config.webhookUrl);
  }
  if (config.mode === 'github') {
    return (
      /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(config.githubRepo.trim()) &&
      config.githubToken.trim().length > 0
    );
  }
  return false;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidCapturedDiff(value: unknown): value is CapturedDiff {
  if (!isObjectRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.createdAt === 'string' &&
    typeof value.sourceDomain === 'string' &&
    typeof value.aiDraft === 'string' &&
    typeof value.humanFinal === 'string' &&
    Array.isArray(value.diffHunks) &&
    typeof value.changeRatio === 'number' &&
    isObjectRecord(value.redactionReport) &&
    Array.isArray(value.tags)
  );
}

/**
 * Strips any unexpected properties so only already-redacted diff fields ever leave the browser.
 */
export function sanitizeCaptureForTeamPush(
  capture: CapturedDiff,
  repLabel?: string,
): CapturedDiff {
  const cleanRep = (capture.capturedBy || repLabel || '').trim().slice(0, 60);
  return {
    id: capture.id,
    createdAt: capture.createdAt,
    sourceDomain: capture.sourceDomain,
    sourceUrlRedacted: capture.sourceUrlRedacted || '',
    customerContext: capture.customerContext || '',
    aiDraft: capture.aiDraft,
    humanFinal: capture.humanFinal,
    diffHunks: Array.isArray(capture.diffHunks) ? capture.diffHunks : [],
    changeRatio: capture.changeRatio,
    redactionReport: capture.redactionReport,
    status: capture.status || 'pending',
    tags: Array.isArray(capture.tags) ? capture.tags : [],
    customTag: capture.customTag,
    qaNote: capture.qaNote,
    datasetId: capture.datasetId,
    capturedBy: cleanRep || undefined,
    captureSource: capture.captureSource,
    scope: capture.scope,
    enginePinHash: capture.enginePinHash,
    diffHash: capture.diffHash,
  };
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function normalizeGithubPath(rawPath: string): string {
  return (rawPath || 'diffloop-inbox').trim().replace(/^\/+|\/+$/g, '') || 'diffloop-inbox';
}

function parseGithubRepo(rawRepo: string): { owner: string; repo: string } | null {
  const clean = rawRepo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  const parts = clean.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return { owner: parts[0], repo: parts[1] };
}

function isSlackWebhookUrl(url: string): boolean {
  return /^https:\/\/hooks\.slack\.com\//i.test(url.trim());
}

export async function pushCaptureToTeam(
  capture: CapturedDiff,
  config: TeamSyncConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<TeamSyncPushResult> {
  if (!isTeamSyncConfigured(config)) {
    return { ok: false, message: 'Team sync is not configured.' };
  }

  const safeCapture = sanitizeCaptureForTeamPush(capture, config.repLabel);

  if (config.mode === 'webhook') {
    const url = config.webhookUrl.trim();
    try {
      if (isSlackWebhookUrl(url)) {
        const rep = safeCapture.capturedBy ? ` by ${safeCapture.capturedBy}` : '';
        const text = `[DiffLoop] Redacted edit captured on ${safeCapture.sourceDomain}${rep} (${Math.round(
          safeCapture.changeRatio * 100,
        )}% changed, ${safeCapture.redactionReport.totalRedacted} PII items hidden)\nDraft: ${safeCapture.aiDraft.slice(
          0,
          180,
        )}\nFinal: ${safeCapture.humanFinal.slice(0, 180)}`;
        const resp = await fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ text }),
        });
        if (!resp.ok) {
          return { ok: false, message: `Slack webhook returned HTTP ${resp.status}.` };
        }
        return { ok: true, message: 'Posted redacted diff summary to Slack webhook.' };
      }

      // Use text/plain JSON body so Google Apps Script Web Apps accept browser POSTs with zero CORS preflight issues.
      const resp = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'push',
          secret: config.webhookSecret.trim() || undefined,
          capture: safeCapture,
        }),
      });
      if (!resp.ok) {
        return { ok: false, message: `Team endpoint returned HTTP ${resp.status}.` };
      }
      return { ok: true, message: 'Synced redacted edit to team endpoint.' };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to push edit to team endpoint.',
      };
    }
  }

  // Private GitHub Repo mode
  const parsedRepo = parseGithubRepo(config.githubRepo);
  if (!parsedRepo) {
    return { ok: false, message: 'GitHub repo must use owner/repo format.' };
  }
  const branch = config.githubBranch.trim() || 'main';
  const dir = normalizeGithubPath(config.githubPath);
  const safeId = safeCapture.id.replace(/[^A-Za-z0-9_-]/g, '_');
  const apiUrl = `https://api.github.com/repos/${parsedRepo.owner}/${parsedRepo.repo}/contents/${dir}/${safeId}.json`;

  try {
    const contentB64 = utf8ToBase64(JSON.stringify(safeCapture, null, 2));
    const resp = await fetchImpl(apiUrl, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${config.githubToken.trim()}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: `diffloop: sync redacted edit ${safeId}`,
        content: contentB64,
        branch,
      }),
    });

    if (resp.status === 422) {
      // File already exists in repo (idempotent push).
      return { ok: true, message: `Edit ${safeId} is already synced in GitHub.` };
    }
    if (!resp.ok) {
      return {
        ok: false,
        message: `GitHub API returned HTTP ${resp.status}. Verify repo name and Contents write permission.`,
      };
    }
    return { ok: true, message: `Synced ${safeId}.json to ${parsedRepo.owner}/${parsedRepo.repo}.` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to push edit to GitHub.',
    };
  }
}

export async function pullCapturesFromTeam(
  config: TeamSyncConfig,
  existingIds: Set<string>,
  fetchImpl: typeof fetch = fetch,
): Promise<TeamSyncPullResult> {
  if (!isTeamSyncConfigured(config)) {
    return {
      ok: false,
      captures: [],
      skippedExisting: 0,
      message: 'Configure Team Sync in Settings first.',
    };
  }

  if (config.mode === 'webhook') {
    const rawUrl = config.webhookUrl.trim();
    if (isSlackWebhookUrl(rawUrl)) {
      return {
        ok: false,
        captures: [],
        skippedExisting: 0,
        message:
          'Slack incoming webhooks are push-only. Use the free Google Sheet Apps Script or Private GitHub Repo mode for two-way Team Inbox sync.',
      };
    }

    try {
      const target = new URL(rawUrl);
      target.searchParams.set('action', 'pull');
      if (config.webhookSecret.trim()) {
        target.searchParams.set('secret', config.webhookSecret.trim());
      }
      const resp = await fetchImpl(target.toString(), { method: 'GET' });
      if (!resp.ok) {
        return {
          ok: false,
          captures: [],
          skippedExisting: 0,
          message: `Team endpoint returned HTTP ${resp.status}.`,
        };
      }
      const data = (await resp.json()) as unknown;
      if (isObjectRecord(data) && data.ok === false) {
        return {
          ok: false,
          captures: [],
          skippedExisting: 0,
          message: typeof data.error === 'string' ? data.error : 'Team endpoint rejected the pull request.',
        };
      }
      const rawList = Array.isArray(data)
        ? data
        : isObjectRecord(data) && Array.isArray(data.captures)
          ? data.captures
          : null;

      if (!rawList) {
        return {
          ok: false,
          captures: [],
          skippedExisting: 0,
          message: 'Team endpoint response did not include a captures array.',
        };
      }

      const fresh: CapturedDiff[] = [];
      let skippedExisting = 0;
      for (const item of rawList) {
        if (!isValidCapturedDiff(item)) continue;
        if (existingIds.has(item.id)) {
          skippedExisting += 1;
          continue;
        }
        fresh.push(sanitizeCaptureForTeamPush(item));
      }

      return {
        ok: true,
        captures: fresh,
        skippedExisting,
        message:
          fresh.length > 0
            ? `Pulled ${fresh.length} new edit${fresh.length === 1 ? '' : 's'} from Team Inbox (${skippedExisting} already local).`
            : `Team Inbox is up to date (${skippedExisting} already in your local queue).`,
      };
    } catch (err) {
      return {
        ok: false,
        captures: [],
        skippedExisting: 0,
        message: err instanceof Error ? err.message : 'Failed to fetch from team endpoint.',
      };
    }
  }

  // Private GitHub Repo mode
  const parsedRepo = parseGithubRepo(config.githubRepo);
  if (!parsedRepo) {
    return {
      ok: false,
      captures: [],
      skippedExisting: 0,
      message: 'GitHub repo must use owner/repo format.',
    };
  }
  const branch = config.githubBranch.trim() || 'main';
  const dir = normalizeGithubPath(config.githubPath);
  const headers = {
    Authorization: `Bearer ${config.githubToken.trim()}`,
    Accept: 'application/vnd.github+json',
  };

  try {
    const listUrl = `https://api.github.com/repos/${parsedRepo.owner}/${parsedRepo.repo}/contents/${dir}?ref=${encodeURIComponent(branch)}`;
    const listResp = await fetchImpl(listUrl, { method: 'GET', headers });
    if (listResp.status === 404) {
      return {
        ok: true,
        captures: [],
        skippedExisting: 0,
        message: `Inbox folder "${dir}" does not have any synced edits yet.`,
      };
    }
    if (!listResp.ok) {
      return {
        ok: false,
        captures: [],
        skippedExisting: 0,
        message: `GitHub API returned HTTP ${listResp.status} while listing ${dir}.`,
      };
    }

    const entries = (await listResp.json()) as Array<{ name: string; type: string; url: string }>;
    if (!Array.isArray(entries)) {
      return {
        ok: false,
        captures: [],
        skippedExisting: 0,
        message: `Expected a folder at "${dir}" in ${parsedRepo.owner}/${parsedRepo.repo}.`,
      };
    }

    const jsonEntries = entries.filter((e) => e.type === 'file' && e.name.endsWith('.json'));
    let skippedExisting = 0;
    const toFetch: Array<{ name: string; url: string }> = [];

    for (const entry of jsonEntries) {
      const idGuess = entry.name.replace(/\.json$/i, '');
      if (existingIds.has(idGuess)) {
        skippedExisting += 1;
      } else {
        toFetch.push(entry);
      }
    }

    const fresh: CapturedDiff[] = [];
    for (const entry of toFetch.slice(0, 50)) {
      const fileResp = await fetchImpl(entry.url, { method: 'GET', headers });
      if (!fileResp.ok) continue;
      const fileJson = (await fileResp.json()) as { content?: string };
      if (typeof fileJson.content !== 'string') continue;
      try {
        const decoded = JSON.parse(base64ToUtf8(fileJson.content)) as unknown;
        if (isValidCapturedDiff(decoded)) {
          if (existingIds.has(decoded.id)) {
            skippedExisting += 1;
          } else {
            fresh.push(sanitizeCaptureForTeamPush(decoded));
          }
        }
      } catch {
        // Ignore malformed JSON files in inbox directory.
      }
    }

    return {
      ok: true,
      captures: fresh,
      skippedExisting,
      message:
        fresh.length > 0
          ? `Pulled ${fresh.length} new edit${fresh.length === 1 ? '' : 's'} from ${parsedRepo.owner}/${parsedRepo.repo} (${skippedExisting} already local).`
          : `GitHub inbox is up to date (${skippedExisting} already local).`,
    };
  } catch (err) {
    return {
      ok: false,
      captures: [],
      skippedExisting: 0,
      message: err instanceof Error ? err.message : 'Failed to sync from GitHub.',
    };
  }
}

export async function testTeamSyncConnection(
  config: TeamSyncConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<TeamSyncTestResult> {
  if (config.mode === 'webhook' && config.webhookUrl.trim() && !isSafeTeamWebhookUrl(config.webhookUrl)) {
    return {
      ok: false,
      message: 'Remote Team Sync endpoints must use HTTPS (http:// is allowed only for localhost).',
    };
  }
  if (!isTeamSyncConfigured(config)) {
    return { ok: false, message: 'Fill in the required Team Sync fields first.' };
  }

  if (config.mode === 'webhook') {
    const rawUrl = config.webhookUrl.trim();
    if (isSlackWebhookUrl(rawUrl)) {
      return {
        ok: true,
        message: 'Slack webhook URL format looks valid (push-only on new redacted captures).',
      };
    }

    try {
      const target = new URL(rawUrl);
      target.searchParams.set('action', 'ping');
      if (config.webhookSecret.trim()) {
        target.searchParams.set('secret', config.webhookSecret.trim());
      }
      const resp = await fetchImpl(target.toString(), { method: 'GET' });
      if (!resp.ok) {
        return {
          ok: false,
          message: `Endpoint returned HTTP ${resp.status}. Make sure the web app is deployed with access set to Anyone.`,
        };
      }
      return { ok: true, message: 'Connected to Team Sync endpoint.' };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Could not reach team endpoint.',
      };
    }
  }

  const parsedRepo = parseGithubRepo(config.githubRepo);
  if (!parsedRepo) {
    return { ok: false, message: 'Enter GitHub repo as owner/repo (for example, acme/diffloop-inbox).' };
  }

  try {
    const resp = await fetchImpl(
      `https://api.github.com/repos/${parsedRepo.owner}/${parsedRepo.repo}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${config.githubToken.trim()}`,
          Accept: 'application/vnd.github+json',
        },
      },
    );
    if (!resp.ok) {
      return {
        ok: false,
        message: `GitHub returned HTTP ${resp.status}. Check repo path and fine-grained token Contents permission.`,
      };
    }
    const repoMeta = (await resp.json()) as { private?: boolean; full_name?: string };
    return {
      ok: true,
      message: `Connected to ${repoMeta.full_name || config.githubRepo} (${repoMeta.private ? 'private' : 'public'} repo).`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Could not reach GitHub API.',
    };
  }
}

/**
 * Free, zero-server Google Apps Script relay that stores only PII-redacted DiffLoop
 * captures in the agency's own private Google Sheet.
 */
export const GOOGLE_APPS_SCRIPT_TEMPLATE = `// DiffLoop Free Google Sheet Team Sync (paste into Extensions -> Apps Script)
// Optional: set a shared team secret below so only your team can push/pull.
const TEAM_SECRET = "";
const SHEET_NAME = "DiffLoop_Inbox";

function getInboxSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.appendRow(["id", "createdAt", "sourceDomain", "capturedBy", "changeRatio", "payloadJson"]);
  }
  return sheet;
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const body = JSON.parse((e.postData && e.postData.contents) || "{}");
    if (TEAM_SECRET && body.secret !== TEAM_SECRET) {
      return jsonOut({ ok: false, error: "Invalid team secret" });
    }
    const cap = body.capture;
    if (!cap || !cap.id) return jsonOut({ ok: false, error: "Missing capture payload" });
    const sheet = getInboxSheet();
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues().map(function(r) { return String(r[0]); });
      if (ids.indexOf(String(cap.id)) !== -1) return jsonOut({ ok: true, duplicate: true });
    }
    sheet.appendRow([cap.id, cap.createdAt || "", cap.sourceDomain || "", cap.capturedBy || "", cap.changeRatio || 0, JSON.stringify(cap)]);
    return jsonOut({ ok: true });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  if (TEAM_SECRET && params.secret !== TEAM_SECRET) {
    return jsonOut({ ok: false, error: "Invalid team secret" });
  }
  if (params.action === "ping") return jsonOut({ ok: true, service: "diffloop-sheet-sync" });
  const sheet = getInboxSheet();
  const rows = sheet.getDataRange().getValues();
  const captures = [];
  for (let i = 1; i < rows.length; i++) {
    try { captures.push(JSON.parse(rows[i][5])); } catch (err) {}
  }
  return jsonOut({ ok: true, captures: captures });
}
`;
