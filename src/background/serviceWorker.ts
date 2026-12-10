import { buildCapturedDiff } from '../core/capturePipeline';
import { getSettings, listCaptures, saveCapture } from '../core/storage';
import type { CapturedDiff } from '../core/types';

const CONTEXT_MENU_ID = 'diffloop-log-selection';
const DYNAMIC_CONTENT_SCRIPT_ID = 'diffloop-passive-agent';
const PENDING_QUEUE_KEY = 'diffloop_pending_captures_queue';

async function drainPendingCaptureQueue(): Promise<void> {
  try {
    if (!chrome.storage?.local) return;
    const stored = await chrome.storage.local.get(PENDING_QUEUE_KEY);
    const queued: CapturedDiff[] = Array.isArray(stored[PENDING_QUEUE_KEY])
      ? stored[PENDING_QUEUE_KEY]
      : [];
    if (queued.length === 0) return;

    await chrome.storage.local.remove(PENDING_QUEUE_KEY);
    for (const item of queued) {
      if (item && typeof item.id === 'string') {
        await saveCapture(item);
      }
    }
  } catch {
    // Ignore storage queue drain errors.
  }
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
        aiDraft: '[Manual Selection — No AI Draft Captured]',
        humanFinal: selection,
        sourceDomain: hostname,
        sourceUrl: url,
        settings,
        forcePin: true,
      });

      if (capture) {
        await saveCapture(capture);
        await syncPendingBadge();
      }
    })();
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
    void (async () => {
      await saveCapture(message.payload as CapturedDiff);
      await syncPendingBadge();
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message?.type === 'DIFFLOOP_SYNC_BADGE') {
    void syncPendingBadge().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === 'DIFFLOOP_SYNC_SCRIPTS') {
    void syncRegisteredContentScripts().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === 'DIFFLOOP_INJECT_ACTIVE_TAB' && typeof message.tabId === 'number') {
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
