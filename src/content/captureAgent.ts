import { buildCapturedDiff } from '../core/capturePipeline';
import { createDefaultSettings, getSettings, saveCapture } from '../core/storage';
import type { CapturedDiff, WorkspaceSettings } from '../core/types';

interface CaptureConfigSnapshot {
  captureEnabled: boolean;
  allowlistedDomains: string[];
  minChangeRatio: number;
  piiToggles: WorkspaceSettings['piiToggles'];
  customRedactionTerms: string[];
}

const DEFAULT_CONFIG: CaptureConfigSnapshot = {
  captureEnabled: true,
  allowlistedDomains: createDefaultSettings().allowlistedDomains,
  minChangeRatio: 0.05,
  piiToggles: createDefaultSettings().piiToggles,
  customRedactionTerms: [],
};

let activeConfig: CaptureConfigSnapshot = DEFAULT_CONFIG;
let lastAiDraft = '';
let lastCustomerContext = '';
let activeField: HTMLElement | null = null;
let pillEl: HTMLDivElement | null = null;
let toastTimer: number | null = null;

function isExtensionContext(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
}

function isSensitiveField(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLInputElement) {
    const type = (el.type || 'text').toLowerCase();
    if (type === 'password' || type === 'hidden') return true;
    const ac = (el.autocomplete || '').toLowerCase();
    if (ac.includes('password') || ac.includes('cc-')) return true;
  }
  return false;
}

function isEditableElement(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (isSensitiveField(el)) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    const type = (el.type || 'text').toLowerCase();
    return ['text', 'search', 'email', 'url'].includes(type) && !el.readOnly && !el.disabled;
  }
  return el.isContentEditable;
}

function readElementText(el: HTMLElement | null): string {
  if (!el || isSensitiveField(el)) return '';
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    return el.value;
  }
  if (el.isContentEditable) {
    return el.innerText || el.textContent || '';
  }
  return '';
}

function findPrimaryEditable(): HTMLElement | null {
  if (activeField && document.contains(activeField) && isEditableElement(activeField)) {
    return activeField;
  }
  if (document.activeElement && isEditableElement(document.activeElement)) {
    return document.activeElement;
  }
  const candidates = Array.from(
    document.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"]'),
  );
  for (const node of candidates) {
    if (isEditableElement(node) && node.offsetParent !== null) {
      return node;
    }
  }
  return null;
}

function inferCustomerContext(): string {
  if (lastCustomerContext.trim()) return lastCustomerContext.trim();
  const contextEl = document.querySelector(
    '[data-diffloop-context], [data-ticket-body], .ticket-message, article',
  );
  if (contextEl instanceof HTMLElement && contextEl.innerText.trim()) {
    return contextEl.innerText.trim().slice(0, 1200);
  }
  return `Page: ${document.title || window.location.hostname}`;
}

function isDomainAllowed(hostname: string, allowlist: string[]): boolean {
  if (window.location.pathname.endsWith('demo.html')) return true;
  const host = hostname.toLowerCase();
  return allowlist.some((entry) => {
    const clean = entry.trim().toLowerCase();
    if (!clean) return false;
    return host === clean || host.endsWith(`.${clean}`);
  });
}

async function refreshConfig(): Promise<CaptureConfigSnapshot> {
  try {
    if (isExtensionContext() && chrome.storage?.local) {
      const result = await chrome.storage.local.get('diffloop_capture_config');
      if (result.diffloop_capture_config) {
        activeConfig = { ...DEFAULT_CONFIG, ...result.diffloop_capture_config };
        return activeConfig;
      }
    }
    const settings = await getSettings();
    activeConfig = {
      captureEnabled: settings.captureEnabled,
      allowlistedDomains: settings.allowlistedDomains,
      minChangeRatio: settings.minChangeRatio,
      piiToggles: settings.piiToggles,
      customRedactionTerms: settings.customRedactionTerms,
    };
  } catch {
    // Keep last activeConfig on fallback.
  }
  return activeConfig;
}

function showFloatingToast(message: string): void {
  let toast = document.getElementById('diffloop-agent-toast') as HTMLDivElement | null;
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'diffloop-agent-toast';
    Object.assign(toast.style, {
      position: 'fixed',
      bottom: '20px',
      right: '20px',
      zIndex: '2147483647',
      background: '#09090b',
      color: '#fafafa',
      border: '1px solid #27272a',
      borderRadius: '10px',
      padding: '10px 14px',
      fontSize: '12px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      boxShadow: '0 10px 25px rgba(0,0,0,0.35)',
      pointerEvents: 'none',
    });
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.style.display = 'block';
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    if (toast) toast.style.display = 'none';
  }, 3200);
}

function updateFloatingPill(): void {
  if (!lastAiDraft.trim() || !activeConfig.captureEnabled) {
    if (pillEl) pillEl.style.display = 'none';
    return;
  }
  if (!pillEl) {
    pillEl = document.createElement('div');
    pillEl.id = 'diffloop-draft-pill';
    Object.assign(pillEl.style, {
      position: 'fixed',
      bottom: '16px',
      left: '16px',
      zIndex: '2147483646',
      background: '#18181b',
      color: '#e4e4e7',
      border: '1px solid #3f3f46',
      borderRadius: '9999px',
      padding: '6px 12px',
      fontSize: '11px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      cursor: 'pointer',
      boxShadow: '0 6px 18px rgba(0,0,0,0.28)',
    });
    pillEl.title = 'DiffLoop is tracking your AI draft. Click to capture current edit now (Alt+Shift+S).';
    pillEl.addEventListener('click', () => {
      void captureCurrentEdit(true);
    });
    document.body.appendChild(pillEl);
  }
  pillEl.textContent = 'DiffLoop: AI draft armed (Alt+Shift+S to capture)';
  pillEl.style.display = 'flex';
}

async function persistCapture(capture: CapturedDiff): Promise<void> {
  if (isExtensionContext() && chrome.runtime?.sendMessage) {
    try {
      await chrome.runtime.sendMessage({ type: 'DIFFLOOP_SAVE_CAPTURE', payload: capture });
      return;
    } catch {
      // Fall back to direct IndexedDB write if service worker is waking/unavailable.
    }
  }
  await saveCapture(capture);
}

export async function snapshotAiDraft(explicitDraft?: string, explicitContext?: string): Promise<boolean> {
  await refreshConfig();
  if (!activeConfig.captureEnabled) return false;
  if (!isDomainAllowed(window.location.hostname, activeConfig.allowlistedDomains)) return false;

  const target = findPrimaryEditable();
  const text = explicitDraft !== undefined ? explicitDraft : readElementText(target);
  if (!text.trim()) return false;

  lastAiDraft = text;
  if (explicitContext !== undefined) {
    lastCustomerContext = explicitContext;
  } else {
    lastCustomerContext = inferCustomerContext();
  }
  updateFloatingPill();
  return true;
}

export async function captureCurrentEdit(
  forcePin = false,
  explicitFinal?: string,
): Promise<CapturedDiff | null> {
  await refreshConfig();
  if (!activeConfig.captureEnabled) return null;
  if (!isDomainAllowed(window.location.hostname, activeConfig.allowlistedDomains)) return null;

  const target = findPrimaryEditable();
  const humanFinal = explicitFinal !== undefined ? explicitFinal : readElementText(target);
  if (!humanFinal.trim() || !lastAiDraft.trim()) return null;

  const capture = buildCapturedDiff({
    customerContext: inferCustomerContext(),
    aiDraft: lastAiDraft,
    humanFinal,
    sourceDomain: window.location.hostname || 'localhost',
    sourceUrl: window.location.href,
    settings: activeConfig,
    forcePin,
  });

  if (!capture) return null;

  await persistCapture(capture);
  lastAiDraft = '';
  updateFloatingPill();
  showFloatingToast(
    `DiffLoop captured edit (${Math.round(capture.changeRatio * 100)}% diff, ${capture.redactionReport.totalRedacted} PII scrubbed)`,
  );
  return capture;
}

function isSendTriggerElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const btn = target.closest('button, [role="button"], input[type="submit"]');
  if (!btn) return false;
  if (btn.hasAttribute('data-diffloop-send')) return true;
  if (btn instanceof HTMLInputElement && btn.type === 'submit') return true;
  if (btn instanceof HTMLButtonElement && btn.type === 'submit') return true;
  const label = (btn.textContent || btn.getAttribute('aria-label') || '').trim().toLowerCase();
  return /^(send|send reply|submit|reply|post reply)$/.test(label);
}

async function initCaptureAgent(): Promise<void> {
  const cfg = await refreshConfig();
  if (!isDomainAllowed(window.location.hostname, cfg.allowlistedDomains)) {
    return;
  }

  document.addEventListener(
    'focusin',
    (event) => {
      if (isEditableElement(event.target as Element)) {
        activeField = event.target as HTMLElement;
      }
    },
    true,
  );

  // Keyboard shortcuts: Alt+Shift+D snapshots AI draft, Alt+Shift+S captures edit.
  document.addEventListener('keydown', (event) => {
    if (!event.altKey || !event.shiftKey) return;
    const key = event.key.toLowerCase();
    if (key === 'd') {
      event.preventDefault();
      void snapshotAiDraft().then((ok) => {
        if (ok) showFloatingToast('DiffLoop: Snapshotted AI draft');
      });
    } else if (key === 's') {
      event.preventDefault();
      void captureCurrentEdit(true);
    }
  });

  // Custom DOM events dispatched by demo.html or partner integrations.
  window.addEventListener('diffloop:ai-draft', (event: Event) => {
    const custom = event as CustomEvent<{ aiDraft?: string; customerContext?: string }>;
    void snapshotAiDraft(custom.detail?.aiDraft, custom.detail?.customerContext);
  });

  window.addEventListener('diffloop:human-send', (event: Event) => {
    const custom = event as CustomEvent<{ humanFinal?: string; forcePin?: boolean }>;
    void captureCurrentEdit(Boolean(custom.detail?.forcePin), custom.detail?.humanFinal);
  });

  // Never block form submission or button clicks (Zero-Nag UX).
  document.addEventListener(
    'submit',
    () => {
      if (lastAiDraft.trim()) {
        void captureCurrentEdit(false);
      }
    },
    true,
  );

  document.addEventListener(
    'click',
    (event) => {
      if (lastAiDraft.trim() && isSendTriggerElement(event.target)) {
        void captureCurrentEdit(false);
      }
    },
    true,
  );

  if (isExtensionContext() && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === 'DIFFLOOP_TRIGGER_SNAPSHOT') {
        void snapshotAiDraft().then((ok) => sendResponse({ ok }));
        return true;
      }
      if (msg?.type === 'DIFFLOOP_TRIGGER_CAPTURE') {
        void captureCurrentEdit(true).then((cap) => sendResponse({ ok: Boolean(cap), capture: cap }));
        return true;
      }
      return false;
    });
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  void initCaptureAgent();
}
