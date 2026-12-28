import { buildCapturedDiff } from '../core/capturePipeline';
import { DEFAULT_ALLOWLISTED_DOMAINS, DEFAULT_PII_TOGGLES } from '../core/defaults';
import { computeDiff } from '../core/diffEngine';
import type { CapturedDiff, WorkspaceSettings } from '../core/types';
import {
  extractCustomerContextForSite,
  isAdapterSendTrigger,
  resolveSiteAdapter,
} from './siteAdapters';

declare global {
  interface Window {
    __DIFFLOOP_RUNTIME_READY__?: boolean;
    __DIFFLOOP_DOM_ARMED__?: boolean;
  }
}

export interface CaptureConfigSnapshot {
  captureEnabled: boolean;
  allowlistedDomains: string[];
  minChangeRatio: number;
  piiToggles: WorkspaceSettings['piiToggles'];
  customRedactionTerms: string[];
}

const PENDING_QUEUE_KEY = 'diffloop_pending_captures_queue';

const DEFAULT_CONFIG: CaptureConfigSnapshot = {
  captureEnabled: true,
  allowlistedDomains: [...DEFAULT_ALLOWLISTED_DOMAINS],
  minChangeRatio: 0.05,
  piiToggles: { ...DEFAULT_PII_TOGGLES },
  customRedactionTerms: [],
};

let activeConfig: CaptureConfigSnapshot = DEFAULT_CONFIG;
let lastAiDraft = '';
let lastAiDraftMode: 'manual' | 'passive' | 'pasted' | null = null;
let lastRevertedHumanDraft = '';
let lastCustomerContext = '';
let activeField: HTMLElement | null = null;
let pillEl: HTMLDivElement | null = null;
let pillDotEl: HTMLSpanElement | null = null;
let pillLabelEl: HTMLSpanElement | null = null;
let pillRevertBtnEl: HTMLButtonElement | null = null;
let toastTimer: number | null = null;
let lastSingleCharKeyAt = 0;
let fieldObserver: MutationObserver | null = null;
let observedTextByField = new WeakMap<HTMLElement, string>();
let dismissedFields = new WeakSet<HTMLElement>();

export function isExtensionContext(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
}

export function isSelfManagedDemoPage(doc: Document = document): boolean {
  return Boolean(doc.querySelector('[data-diffloop-self-managed="true"]'));
}

export function isSensitiveField(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.hasAttribute('data-diffloop-ignore')) return true;
  if (el instanceof HTMLInputElement) {
    const type = (el.type || 'text').toLowerCase();
    if (type === 'password' || type === 'hidden') return true;
    const ac = (el.autocomplete || '').toLowerCase();
    if (ac.includes('password') || ac.includes('cc-') || ac.includes('one-time-code')) return true;
    const labelHint = `${el.name || ''} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
    if (/(password|passcode|cvv|cvc|credit.?card|\bssn\b|social.?security)/i.test(labelHint)) {
      return true;
    }
  }
  return false;
}

export function isEditableElement(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (isSensitiveField(el)) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    const type = (el.type || 'text').toLowerCase();
    return ['text', 'search', 'email', 'url'].includes(type) && !el.readOnly && !el.disabled;
  }
  return el.isContentEditable || el.getAttribute('role') === 'textbox';
}

export interface AutoSnapshotCheckInput {
  prevText: string;
  nextText: string;
  timeSinceTypingKeyMs: number;
  isPasteOrProgrammatic?: boolean;
  hasExistingDraft: boolean;
}

/**
 * Passive AI draft insertion heuristic:
 * Detects when an AI copilot ("Insert Draft", "Help me write", Fin/Zendesk AI)
 * or clipboard paste populates an empty/near-empty reply composer in one bulk jump,
 * while ignoring normal character-by-character human typing.
 */
export function shouldAutoSnapshotInsertion(input: AutoSnapshotCheckInput): boolean {
  if (input.hasExistingDraft) return false;

  const prevTrimmed = input.prevText.trim();
  const nextTrimmed = input.nextText.trim();

  // Only arm when composer started empty or with a short salutation ("Hi Sarah,")
  if (prevTrimmed.length > 24) return false;
  if (nextTrimmed.length < 60) return false;

  const charJump = nextTrimmed.length - prevTrimmed.length;
  if (charJump < 50) return false;

  const wordCount = nextTrimmed.split(/\s+/).length;
  if (wordCount < 9) return false;

  if (input.isPasteOrProgrammatic) return true;
  return input.timeSinceTypingKeyMs > 220;
}

function readElementText(el: HTMLElement | null): string {
  if (!el || isSensitiveField(el)) return '';
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    return el.value;
  }
  if (el.isContentEditable || el.getAttribute('role') === 'textbox') {
    return el.innerText || el.textContent || '';
  }
  return '';
}

function writeElementText(el: HTMLElement | null, text: string): boolean {
  if (!el || isSensitiveField(el)) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  if (el.isContentEditable || el.getAttribute('role') === 'textbox') {
    el.innerText = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  return false;
}

function isVisibleEditable(el: HTMLElement): boolean {
  if (el === document.activeElement) return true;
  if (el.offsetParent !== null) return true;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (style.position === 'fixed') return true;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function findPrimaryEditable(): HTMLElement | null {
  if (activeField && document.contains(activeField) && isEditableElement(activeField)) {
    return activeField;
  }
  if (document.activeElement && isEditableElement(document.activeElement)) {
    return document.activeElement;
  }

  const adapter = resolveSiteAdapter(window.location.hostname);
  const selectorGroups = [
    adapter.composerSelectors.join(', '),
    'textarea, [contenteditable="true"], [role="textbox"]',
  ];

  for (const selector of selectorGroups) {
    const candidates = Array.from(document.querySelectorAll(selector));
    for (const node of candidates) {
      if (isEditableElement(node) && isVisibleEditable(node)) {
        return node;
      }
    }
  }
  return null;
}

function inferCustomerContext(): string {
  if (lastCustomerContext.trim()) return lastCustomerContext.trim();
  return extractCustomerContextForSite(document, window.location.hostname, findPrimaryEditable());
}

export function isDomainAllowed(
  hostname: string,
  allowlist: string[],
  pathname = typeof window !== 'undefined' ? window.location.pathname : '',
): boolean {
  if (pathname.endsWith('demo.html')) return true;
  const host = hostname.toLowerCase();
  return allowlist.some((entry) => {
    const clean = entry.trim().toLowerCase();
    if (!clean) return false;
    return host === clean || host.endsWith(`.${clean}`);
  });
}

async function refreshConfig(): Promise<CaptureConfigSnapshot> {
  if (!isExtensionContext()) {
    return activeConfig;
  }
  try {
    if (chrome.storage?.local) {
      const result = await chrome.storage.local.get('diffloop_capture_config');
      if (result.diffloop_capture_config) {
        activeConfig = { ...DEFAULT_CONFIG, ...result.diffloop_capture_config };
        return activeConfig;
      }
    }
    if (chrome.runtime?.sendMessage) {
      const response = await chrome.runtime.sendMessage({ type: 'DIFFLOOP_GET_CONFIG' });
      if (response?.ok && response.config) {
        activeConfig = { ...DEFAULT_CONFIG, ...response.config };
      }
    }
  } catch {
    // Keep last activeConfig in memory; never read host-origin IndexedDB.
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

export function dismissAiDraft(): void {
  const target = findPrimaryEditable();
  if (target) {
    const currentText = readElementText(target);
    observedTextByField.set(target, currentText);
    if (currentText.trim()) {
      dismissedFields.add(target);
    }
  }
  lastAiDraft = '';
  lastAiDraftMode = null;
  lastRevertedHumanDraft = '';
  updateFloatingPill();
}

export function toggleRevertAiDraft(): boolean {
  if (!lastAiDraft.trim()) return false;
  const target = findPrimaryEditable();
  if (!target) return false;
  const currentText = readElementText(target);

  if (currentText.trim() !== lastAiDraft.trim()) {
    lastRevertedHumanDraft = currentText;
    const ok = writeElementText(target, lastAiDraft);
    if (ok) {
      observedTextByField.set(target, lastAiDraft);
      updateFloatingPill();
    }
    return ok;
  }

  if (lastRevertedHumanDraft.trim()) {
    const restore = lastRevertedHumanDraft;
    lastRevertedHumanDraft = '';
    const ok = writeElementText(target, restore);
    if (ok) {
      observedTextByField.set(target, restore);
      updateFloatingPill();
    }
    return ok;
  }
  return false;
}

function updateFloatingPill(): void {
  if (!lastAiDraft.trim() || !activeConfig.captureEnabled || isSelfManagedDemoPage()) {
    if (pillEl) pillEl.style.display = 'none';
    return;
  }
  if (!pillEl || !document.contains(pillEl)) {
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
      padding: '5px 8px 5px 10px',
      fontSize: '11px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      display: 'flex',
      alignItems: 'center',
      gap: '7px',
      boxShadow: '0 6px 18px rgba(0,0,0,0.28)',
    });

    pillDotEl = document.createElement('span');
    Object.assign(pillDotEl.style, {
      width: '7px',
      height: '7px',
      borderRadius: '9999px',
      background: '#f59e0b',
      flexShrink: '0',
    });

    pillLabelEl = document.createElement('span');
    pillLabelEl.style.cursor = 'pointer';
    pillLabelEl.title =
      'DiffLoop is tracking this AI draft. Edit and Send as normal, or click to capture now.';
    pillLabelEl.addEventListener('click', () => {
      void captureCurrentEdit(true);
    });

    pillRevertBtnEl = document.createElement('button');
    pillRevertBtnEl.type = 'button';
    pillRevertBtnEl.setAttribute('data-diffloop-revert', 'true');
    pillRevertBtnEl.setAttribute('aria-label', 'Revert to original AI draft');
    Object.assign(pillRevertBtnEl.style, {
      background: '#27272a',
      color: '#e4e4e7',
      border: '1px solid #3f3f46',
      borderRadius: '9999px',
      padding: '1px 7px',
      fontSize: '10px',
      lineHeight: '1.5',
      cursor: 'pointer',
      display: 'none',
    });
    pillRevertBtnEl.addEventListener('click', (event) => {
      event.stopPropagation();
      toggleRevertAiDraft();
    });

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.setAttribute('data-diffloop-dismiss', 'true');
    dismissBtn.setAttribute('aria-label', 'Dismiss AI draft tracking');
    dismissBtn.title = 'Not an AI draft? Dismiss without capturing';
    dismissBtn.textContent = '×';
    Object.assign(dismissBtn.style, {
      background: '#27272a',
      color: '#a1a1aa',
      border: 'none',
      borderRadius: '9999px',
      width: '18px',
      height: '18px',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '13px',
      lineHeight: '1',
      cursor: 'pointer',
      padding: '0',
    });
    dismissBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      dismissAiDraft();
    });

    pillEl.appendChild(pillDotEl);
    pillEl.appendChild(pillLabelEl);
    pillEl.appendChild(pillRevertBtnEl);
    pillEl.appendChild(dismissBtn);
    document.body.appendChild(pillEl);
  }

  const target = findPrimaryEditable();
  const currentText = readElementText(target);
  const isEdited =
    Boolean(currentText.trim()) && currentText.trim() !== lastAiDraft.trim();
  const editPct = isEdited
    ? Math.max(1, Math.round(computeDiff(lastAiDraft, currentText).changeRatio * 100))
    : 0;

  if (pillDotEl) {
    pillDotEl.style.background = isEdited ? '#10b981' : '#f59e0b';
  }
  if (pillLabelEl) {
    if (isEdited) {
      pillLabelEl.textContent = `DiffLoop: Manually edited (${editPct}% changed · ready on Send)`;
    } else {
      pillLabelEl.textContent =
        lastAiDraftMode === 'pasted'
          ? 'DiffLoop: Pure AI draft (pasted · unedited)'
          : lastAiDraftMode === 'passive'
            ? 'DiffLoop: Pure AI draft (unedited)'
            : 'DiffLoop: Pure AI draft armed (Alt+Shift+S)';
    }
  }
  if (pillRevertBtnEl) {
    if (isEdited) {
      pillRevertBtnEl.textContent = 'Revert AI';
      pillRevertBtnEl.title = 'Restore the original AI draft locally';
      pillRevertBtnEl.style.display = 'inline-flex';
    } else if (lastRevertedHumanDraft.trim()) {
      pillRevertBtnEl.textContent = 'Restore Edit';
      pillRevertBtnEl.title = 'Bring back your manual edit';
      pillRevertBtnEl.style.display = 'inline-flex';
    } else {
      pillRevertBtnEl.style.display = 'none';
    }
  }
  pillEl.style.display = 'flex';
}

/**
 * Persists a PII-redacted capture strictly into the extension's storage context.
 * NEVER writes to the host webpage's IndexedDB origin.
 */
async function persistCapture(capture: CapturedDiff): Promise<boolean> {
  if (isExtensionContext()) {
    if (chrome.runtime?.sendMessage) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await chrome.runtime.sendMessage({
            type: 'DIFFLOOP_SAVE_CAPTURE',
            payload: capture,
          });
          if (res?.ok) return true;
        } catch {
          await new Promise((r) => setTimeout(r, 120));
        }
      }
    }

    if (chrome.storage?.local) {
      try {
        const existing = await chrome.storage.local.get(PENDING_QUEUE_KEY);
        const queue: CapturedDiff[] = Array.isArray(existing[PENDING_QUEUE_KEY])
          ? existing[PENDING_QUEUE_KEY]
          : [];
        queue.push(capture);
        await chrome.storage.local.set({ [PENDING_QUEUE_KEY]: queue.slice(-100) });
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  window.dispatchEvent(new CustomEvent('diffloop:captured', { detail: capture }));
  return true;
}

export async function snapshotAiDraft(
  explicitDraft?: string,
  explicitContext?: string,
  mode: 'manual' | 'passive' | 'pasted' = 'manual',
): Promise<boolean> {
  // Capture DOM text and customer context synchronously before any async storage read,
  // so fast host-page DOM updates or immediate edits never race with chrome.storage.local.
  const target = findPrimaryEditable();
  const text = explicitDraft !== undefined ? explicitDraft : readElementText(target);
  if (!text.trim()) return false;
  const contextSnapshot =
    explicitContext !== undefined ? explicitContext : inferCustomerContext();

  // Arm synchronously if current in-memory config already permits capture, then reconcile with latest storage.
  const armedSync =
    activeConfig.captureEnabled &&
    isDomainAllowed(window.location.hostname, activeConfig.allowlistedDomains);
  if (armedSync) {
    ensureDomListenersAttached();
    lastAiDraft = text;
    lastAiDraftMode = mode;
    lastRevertedHumanDraft = '';
    lastCustomerContext = contextSnapshot;
    if (target) {
      observedTextByField.set(target, text);
      if (mode === 'manual') {
        dismissedFields.delete(target);
      }
    }
    updateFloatingPill();
  }

  await refreshConfig();
  if (!activeConfig.captureEnabled || !isDomainAllowed(window.location.hostname, activeConfig.allowlistedDomains)) {
    if (armedSync && lastAiDraft === text) {
      lastAiDraft = '';
      lastAiDraftMode = null;
      updateFloatingPill();
    }
    return false;
  }

  if (!armedSync) {
    ensureDomListenersAttached();
    lastAiDraft = text;
    lastAiDraftMode = mode;
    lastRevertedHumanDraft = '';
    lastCustomerContext = contextSnapshot;
    if (target) {
      observedTextByField.set(target, text);
      if (mode === 'manual') {
        dismissedFields.delete(target);
      }
    }
    updateFloatingPill();
  }
  return true;
}

export async function captureCurrentEdit(
  forcePin = false,
  explicitFinal?: string,
): Promise<CapturedDiff | null> {
  // CRITICAL: Read the composer text, AI draft snapshot, and customer context SYNCHRONOUSLY
  // before awaiting chrome.storage.local. On real Gmail, Zendesk, Gorgias, and Intercom,
  // clicking Send synchronously clears or unmounts the composer right after capture-phase listeners.
  const target = findPrimaryEditable();
  const aiDraftSnapshot = lastAiDraft;
  const aiDraftModeSnapshot = lastAiDraftMode;
  const humanFinal = explicitFinal !== undefined ? explicitFinal : readElementText(target);
  if (!humanFinal.trim() || !aiDraftSnapshot.trim()) return null;

  const customerContext = inferCustomerContext();
  const sourceDomain = window.location.hostname || 'localhost';
  const sourceUrl = window.location.href;

  // Claim the draft synchronously so double-triggers (e.g. Ctrl+Enter + form submit + click) never double-capture.
  lastAiDraft = '';
  lastAiDraftMode = null;
  lastRevertedHumanDraft = '';
  updateFloatingPill();

  await refreshConfig();
  if (!activeConfig.captureEnabled || !isDomainAllowed(sourceDomain, activeConfig.allowlistedDomains)) {
    if (!lastAiDraft) {
      lastAiDraft = aiDraftSnapshot;
      lastAiDraftMode = aiDraftModeSnapshot;
      updateFloatingPill();
    }
    return null;
  }

  const captureSource =
    aiDraftModeSnapshot === 'pasted'
      ? 'pasted_draft'
      : aiDraftModeSnapshot === 'passive'
        ? 'passive_copilot'
        : 'manual_snapshot';

  const capture = buildCapturedDiff({
    customerContext,
    aiDraft: aiDraftSnapshot,
    humanFinal,
    sourceDomain,
    sourceUrl,
    settings: activeConfig,
    forcePin,
    captureSource,
  });

  if (!capture) {
    if (target) {
      observedTextByField.delete(target);
    }
    return null;
  }

  const saved = await persistCapture(capture);
  if (!saved) {
    if (!lastAiDraft) {
      lastAiDraft = aiDraftSnapshot;
      lastAiDraftMode = aiDraftModeSnapshot;
      updateFloatingPill();
    }
    return null;
  }

  if (target) {
    observedTextByField.delete(target);
  }

  if (!isSelfManagedDemoPage()) {
    showFloatingToast(
      `DiffLoop captured edit (${Math.round(capture.changeRatio * 100)}% diff, ${capture.redactionReport.totalRedacted} PII scrubbed)`,
    );
  }
  return capture;
}

export function checkElementForPassiveAiInsertion(
  el: HTMLElement,
  isPasteOrProgrammatic = false,
): boolean {
  if (!activeConfig.captureEnabled || lastAiDraft.trim()) return false;
  if (!isEditableElement(el)) return false;

  const prevText = observedTextByField.get(el) ?? '';
  const nextText = readElementText(el);
  observedTextByField.set(el, nextText);

  if (!nextText.trim()) {
    dismissedFields.delete(el);
    return false;
  }

  // Respect user's one-click dismiss on a pre-filled human draft unless a fresh paste occurs
  if (dismissedFields.has(el) && !isPasteOrProgrammatic) {
    return false;
  }
  if (isPasteOrProgrammatic) {
    dismissedFields.delete(el);
  }

  const timeSinceKey = Date.now() - lastSingleCharKeyAt;
  if (
    shouldAutoSnapshotInsertion({
      prevText,
      nextText,
      timeSinceTypingKeyMs: timeSinceKey,
      isPasteOrProgrammatic,
      hasExistingDraft: Boolean(lastAiDraft.trim()),
    })
  ) {
    void snapshotAiDraft(nextText, undefined, isPasteOrProgrammatic ? 'pasted' : 'passive');
    return true;
  }
  return false;
}

function attachMutationWatcher(el: HTMLElement): void {
  if (fieldObserver) {
    fieldObserver.disconnect();
    fieldObserver = null;
  }
  // Check immediately on focus in case an AI copilot assigned textarea.value silently
  if (!observedTextByField.has(el)) {
    observedTextByField.set(el, '');
  }
  checkElementForPassiveAiInsertion(el, false);

  if (el.isContentEditable || el.getAttribute('role') === 'textbox') {
    fieldObserver = new MutationObserver(() => {
      checkElementForPassiveAiInsertion(el, false);
    });
    fieldObserver.observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  }
}

function isSendTriggerElement(target: EventTarget | null): boolean {
  return isAdapterSendTrigger(target, window.location.hostname);
}

/**
 * Attaches passive DOM capture listeners ONLY when the current hostname is allowlisted.
 * Safe to call repeatedly (e.g. when a domain is dynamically added to the allowlist via Side Panel).
 */
export function ensureDomListenersAttached(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (window.__DIFFLOOP_DOM_ARMED__) return true;
  if (!isDomainAllowed(window.location.hostname, activeConfig.allowlistedDomains)) {
    return false;
  }

  window.__DIFFLOOP_DOM_ARMED__ = true;

  // On demo.html (marked data-diffloop-self-managed="true"), DemoApp runs the local pipeline directly.
  if (isSelfManagedDemoPage()) {
    window.addEventListener('diffloop:demo-captured', (event: Event) => {
      if (!isExtensionContext()) return;
      const custom = event as CustomEvent<CapturedDiff>;
      if (custom.detail?.id) {
        void persistCapture(custom.detail);
      }
    });
    return true;
  }

  document.addEventListener(
    'focusin',
    (event) => {
      if (isEditableElement(event.target as Element)) {
        activeField = event.target as HTMLElement;
        attachMutationWatcher(activeField);
      }
    },
    true,
  );

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (isEditableElement(event.target as Element)) {
        checkElementForPassiveAiInsertion(event.target as HTMLElement, false);
      }
    },
    true,
  );

  document.addEventListener(
    'keydown',
    (event) => {
      // Check BEFORE updating lastSingleCharKeyAt so silent programmatic textarea.value = aiDraft
      // insertions are snapshotted right before the rep's first edit keystroke mutates the field.
      if (isEditableElement(event.target as Element)) {
        checkElementForPassiveAiInsertion(event.target as HTMLElement, false);
      }

      if (
        event.key.length === 1 &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        lastSingleCharKeyAt = Date.now();
      }

      // Send via Ctrl+Enter / Cmd+Enter inside support desks & chat apps
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && lastAiDraft.trim()) {
        void captureCurrentEdit(false);
        return;
      }

      if (!event.altKey || !event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === 'd') {
        event.preventDefault();
        void snapshotAiDraft(undefined, undefined, 'manual').then((ok) => {
          if (ok) showFloatingToast('DiffLoop: Snapshotted AI draft');
        });
      } else if (key === 's') {
        event.preventDefault();
        void captureCurrentEdit(true);
      }
    },
    true,
  );

  document.addEventListener(
    'input',
    (event) => {
      const target = event.target as Element | null;
      if (!isEditableElement(target)) return;
      activeField = target;
      const inputType = (event as InputEvent).inputType || '';
      const isBulkInputType =
        inputType === 'insertFromPaste' ||
        inputType === 'insertFromDrop' ||
        inputType === 'insertReplacementText';
      checkElementForPassiveAiInsertion(target, isBulkInputType);
      if (lastAiDraft.trim()) {
        if (readElementText(target).trim() !== lastAiDraft.trim()) {
          lastRevertedHumanDraft = '';
        }
        updateFloatingPill();
      }
    },
    true,
  );

  window.addEventListener('diffloop:ai-draft', (event: Event) => {
    const custom = event as CustomEvent<{ aiDraft?: string; customerContext?: string }>;
    void snapshotAiDraft(custom.detail?.aiDraft, custom.detail?.customerContext, 'passive');
  });

  window.addEventListener('diffloop:human-send', (event: Event) => {
    const custom = event as CustomEvent<{ humanFinal?: string; forcePin?: boolean }>;
    void captureCurrentEdit(Boolean(custom.detail?.forcePin), custom.detail?.humanFinal);
  });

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

  return true;
}

export function getArmedStateForTests(): {
  runtimeReady: boolean;
  domArmed: boolean;
  lastAiDraft: string;
} {
  return {
    runtimeReady: Boolean(typeof window !== 'undefined' && window.__DIFFLOOP_RUNTIME_READY__),
    domArmed: Boolean(typeof window !== 'undefined' && window.__DIFFLOOP_DOM_ARMED__),
    lastAiDraft,
  };
}

export function setActiveConfigForTests(patch: Partial<CaptureConfigSnapshot>): void {
  activeConfig = { ...activeConfig, ...patch };
}

export function resetCaptureAgentForTests(): void {
  activeConfig = {
    captureEnabled: true,
    allowlistedDomains: [...DEFAULT_ALLOWLISTED_DOMAINS],
    minChangeRatio: 0.05,
    piiToggles: { ...DEFAULT_PII_TOGGLES },
    customRedactionTerms: [],
  };
  lastAiDraft = '';
  lastAiDraftMode = null;
  lastRevertedHumanDraft = '';
  lastCustomerContext = '';
  activeField = null;
  pillEl = null;
  pillDotEl = null;
  pillLabelEl = null;
  pillRevertBtnEl = null;
  lastSingleCharKeyAt = 0;
  observedTextByField = new WeakMap<HTMLElement, string>();
  dismissedFields = new WeakSet<HTMLElement>();
  if (fieldObserver) {
    fieldObserver.disconnect();
    fieldObserver = null;
  }
  if (typeof window !== 'undefined') {
    window.__DIFFLOOP_RUNTIME_READY__ = false;
    window.__DIFFLOOP_DOM_ARMED__ = false;
  }
}

export async function initCaptureAgent(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  await refreshConfig();

  if (!window.__DIFFLOOP_RUNTIME_READY__) {
    window.__DIFFLOOP_RUNTIME_READY__ = true;

    if (isExtensionContext() && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.diffloop_capture_config?.newValue) {
          activeConfig = { ...DEFAULT_CONFIG, ...changes.diffloop_capture_config.newValue };
          ensureDomListenersAttached();
          updateFloatingPill();
        }
      });
    }

    if (isExtensionContext() && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (msg?.type === 'DIFFLOOP_PING') {
          const armed = ensureDomListenersAttached();
          sendResponse({
            ok: true,
            active: armed && activeConfig.captureEnabled,
            listenersAttached: armed,
            hasDraft: Boolean(lastAiDraft.trim()),
          });
          return false;
        }
        if (msg?.type === 'DIFFLOOP_TRIGGER_SNAPSHOT') {
          void snapshotAiDraft().then((ok) => sendResponse({ ok }));
          return true;
        }
        if (msg?.type === 'DIFFLOOP_TRIGGER_CAPTURE') {
          void captureCurrentEdit(true).then((cap) =>
            sendResponse({ ok: Boolean(cap), capture: cap }),
          );
          return true;
        }
        return false;
      });
    }
  }

  // Always attempt to attach DOM listeners (covers re-injection after domain is allowlisted)
  ensureDomListenersAttached();
}

const disableAutoInit = Boolean(
  (globalThis as Record<string, unknown>).__DIFFLOOP_DISABLE_AUTO_INIT__,
);
if (!disableAutoInit && typeof window !== 'undefined' && typeof document !== 'undefined') {
  void initCaptureAgent();
}
