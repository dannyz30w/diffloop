import { buildCapturedDiff } from '../core/capturePipeline';
import { getSettings, listCaptures, saveCapture } from '../core/storage';
import {
  isTeamSyncConfigured,
  isValidCapturedDiff,
  pushCaptureToTeam,
  sanitizeCaptureForTeamPush,
} from '../core/teamSync';
import type { CapturedDiff } from '../core/types';

const CONTEXT_MENU_ID = 'diffloop-log-selection';
const DYNAMIC_CONTENT_SCRIPT_ID = 'diffloop-passive-agent';
const PENDING_QUEUE_KEY = 'diffloop_pending_captures_queue';

async function saveAndOptionalTeamPush(capture: CapturedDiff): Promise<void> {
  const settings = await getSettings();
  const stamped: CapturedDiff =
    !capture.capturedBy && settings.teamSync.repLabel.trim()
      ? { ...capture, capturedBy: settings.teamSync.repLabel.trim() }
      : capture;

  await saveCapture(stamped);

  if (
    settings.teamSync.autoPush &&
    settings.teamSync.previewConfirmed !== false &&
    isTeamSyncConfigured(settings.teamSync)
  ) {
    void pushCaptureToTeam(stamped, settings.teamSync).catch(() => {
      // Never block local capture if team endpoint is temporarily offline.
    });
  }
}

let activeQueueDrain: Promise<void> | null = null;

async function drainPendingCaptureQueue(): Promise<void> {
  if (activeQueueDrain) {
    return activeQueueDrain;
  }

  activeQueueDrain = (async () => {
    try {
      if (!chrome.storage?.local) return;
      const stored = await chrome.storage.local.get(PENDING_QUEUE_KEY);
      const snapshot: CapturedDiff[] = Array.isArray(stored[PENDING_QUEUE_KEY])
        ? stored[PENDING_QUEUE_KEY]
        : [];
      if (snapshot.length === 0) return;

      const drainedIds = new Set<string>();
      for (const item of snapshot) {
        if (item && typeof item.id === 'string') {
          const normalized = {
            ...item,
            tags: Array.isArray(item.tags) ? item.tags : [],
            sourceUrlRedacted: typeof item.sourceUrlRedacted === 'string' ? item.sourceUrlRedacted : '',
          };
          if (isValidCapturedDiff(normalized)) {
            await saveAndOptionalTeamPush(sanitizeCaptureForTeamPush(normalized));
          }
          drainedIds.add(item.id);
        }
      }

      // Re-read before pruning so captures appended concurrently during IDB writes are never lost.
      const latest = await chrome.storage.local.get(PENDING_QUEUE_KEY);
      const currentQueue: CapturedDiff[] = Array.isArray(latest[PENDING_QUEUE_KEY])
        ? latest[PENDING_QUEUE_KEY]
        : [];
      const remaining = currentQueue.filter(
        (item) => item && typeof item.id === 'string' && !drainedIds.has(item.id),
      );

      if (remaining.length === 0) {
        await chrome.storage.local.remove(PENDING_QUEUE_KEY);
      } else {
        await chrome.storage.local.set({ [PENDING_QUEUE_KEY]: remaining });
      }
    } catch {
      // Ignore storage queue drain errors.
    } finally {
      activeQueueDrain = null;
    }
  })();

  return activeQueueDrain;
}

async function syncPendingBadge(): Promise<void> {
  try {
    await drainPendingCaptureQueue();
    const pending = await listCaptures('pending');
    const text = pending.length > 0 ? String(pending.length) : '';
    await chrome.action.setBadgeText({ text });
    if (pending.length > 0) {
      await chrome.action.setBadgeBackgroundColor({ color: '#10b981' });
    }
  } catch {
    // Ignore badge errors when action API is unavailable.
  }
}

async function syncRegisteredContentScripts(): Promise<void> {
  try {
    if (!chrome.scripting?.registerContentScripts || !chrome.permissions?.getAll) {
      return;
    }

    const perms = await chrome.permissions.getAll();
    const grantedOrigins = (perms.origins ?? []).filter(
      (origin) => origin.startsWith('https://') || origin.startsWith('http://'),
    );

    try {
      await chrome.scripting.unregisterContentScripts({ ids: [DYNAMIC_CONTENT_SCRIPT_ID] });
    } catch {
      // Script was not previously registered.
    }

    if (grantedOrigins.length > 0) {
      await chrome.scripting.registerContentScripts([
        {
          id: DYNAMIC_CONTENT_SCRIPT_ID,
          matches: grantedOrigins,
          js: ['content.js'],
          runAt: 'document_idle',
          persistAcrossSessions: true,
        },
      ]);
    }
  } catch {
    // Ignore registration errors if permissions are mid-transition.
  }
}

function setupSidePanelAndMenu(): void {
  if (chrome.sidePanel?.setPanelBehavior) {
    void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  }

  if (chrome.contextMenus) {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: CONTEXT_MENU_ID,
        title: 'Log Selection to DiffLoop',
        contexts: ['selection'],
      });
    });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  setupSidePanelAndMenu();
  void syncRegisteredContentScripts();
  void syncPendingBadge();
});

chrome.runtime.onStartup.addListener(() => {
  setupSidePanelAndMenu();
  void syncRegisteredContentScripts();
  void syncPendingBadge();
});

if (chrome.permissions?.onAdded) {
  chrome.permissions.onAdded.addListener(() => {
    void syncRegisteredContentScripts();
  });
}

if (chrome.permissions?.onRemoved) {
  chrome.permissions.onRemoved.addListener(() => {
    void syncRegisteredContentScripts();
  });
}

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== CONTEXT_MENU_ID) return;
    const selection = (info.selectionText || '').trim();
    if (!selection) return;

    void (async () => {
      const settings = await getSettings();
      const url = tab?.url || 'https://unknown.local/';
      let hostname = 'unknown.local';
      try {
        hostname = new URL(url).hostname || hostname;
      } catch {
        // Keep fallback hostname.
      }

      const capture = buildCapturedDiff({
        customerContext: `Logged from right-click selection on ${tab?.title || hostname}`,
        aiDraft: '[Manual Selection - No AI Draft Captured]',
        humanFinal: selection,
        sourceDomain: hostname,
        sourceUrl: url,
        settings,
        forcePin: true,
        capturedBy: settings.teamSync.repLabel,
        captureSource: 'context_menu',
      });

      if (capture) {
        await saveAndOptionalTeamPush(capture);
        await syncPendingBadge();
      }
    })();
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Enforce extension-origin sender boundary.
  if (sender.id && chrome.runtime?.id && sender.id !== chrome.runtime.id) {
    return false;
  }

  if (message?.type === 'DIFFLOOP_GET_CONFIG') {
    void (async () => {
      const settings = await getSettings();
      sendResponse({
        ok: true,
        config: {
          captureEnabled: settings.captureEnabled,
          allowlistedDomains: settings.allowlistedDomains,
          minChangeRatio: settings.minChangeRatio,
          piiToggles: settings.piiToggles,
          customRedactionTerms: settings.customRedactionTerms,
        },
      });
    })();
    return true;
  }

  if (message?.type === 'DIFFLOOP_SAVE_CAPTURE' && message.payload) {
    if (!isValidCapturedDiff(message.payload)) {
      sendResponse({ ok: false, error: 'Malformed capture payload rejected.' });
      return false;
    }
    const cleanPayload = sanitizeCaptureForTeamPush(message.payload);
    void (async () => {
      await saveAndOptionalTeamPush(cleanPayload);
      await syncPendingBadge();
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message?.type === 'DIFFLOOP_SYNC_BADGE') {
    void syncPendingBadge().then(() => sendResponse({ ok: true }));
    return true;
  }

  // Privileged script registration and injection are restricted strictly to extension pages (Side Panel / Workbench), never host-page content scripts.
  if (message?.type === 'DIFFLOOP_SYNC_SCRIPTS') {
    if (sender.tab) {
      sendResponse({ ok: false, error: 'Unauthorized sender for script sync.' });
      return false;
    }
    void syncRegisteredContentScripts().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === 'DIFFLOOP_INJECT_ACTIVE_TAB' && typeof message.tabId === 'number') {
    if (sender.tab) {
      sendResponse({ ok: false, error: 'Unauthorized sender for script injection.' });
      return false;
    }
    void (async () => {
      try {
        await syncRegisteredContentScripts();
        await chrome.scripting.executeScript({
          target: { tabId: message.tabId },
          files: ['content.js'],
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Script injection failed',
        });
      }
    })();
    return true;
  }

  return false;
});
