import { buildCapturedDiff } from '../core/capturePipeline';
import { getSettings, listCaptures, saveCapture } from '../core/storage';
import type { CapturedDiff } from '../core/types';

const CONTEXT_MENU_ID = 'diffloop-log-selection';

async function syncPendingBadge(): Promise<void> {
  try {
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
  void syncPendingBadge();
});

chrome.runtime.onStartup.addListener(() => {
  setupSidePanelAndMenu();
  void syncPendingBadge();
});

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

  if (message?.type === 'DIFFLOOP_INJECT_ACTIVE_TAB' && typeof message.tabId === 'number') {
    void (async () => {
      try {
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
