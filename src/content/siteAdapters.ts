export interface SiteAdapter {
  id: string;
  matchesHost(hostname: string): boolean;
  composerSelectors: string[];
  customerMessageSelectors: string[];
  isSendButton(buttonEl: Element): boolean;
}

function getButtonLabel(btn: Element): string {
  return (
    btn.getAttribute('aria-label') ||
    btn.getAttribute('data-tooltip') ||
    btn.textContent ||
    btn.getAttribute('title') ||
    ''
  )
    .replace(/[\u202a-\u202e]/g, '') // strip directional formatting chars Gmail injects around shortcuts
    .trim();
}

const GMAIL_ADAPTER: SiteAdapter = {
  id: 'gmail',
  matchesHost: (h) => h === 'mail.google.com',
  composerSelectors: [
    'div[role="textbox"][aria-label*="Message Body" i]',
    'div[role="textbox"][g_editable="true"]',
    'div[contenteditable="true"][aria-label*="Message Body" i]',
    'div[contenteditable="true"][aria-label*="Reply" i]',
  ],
  customerMessageSelectors: [
    '.a3s.aiL',
    '[data-message-id] .ii.gt',
    'div[role="listitem"] .a3s',
  ],
  isSendButton(btn) {
    const label = getButtonLabel(btn).toLowerCase();
    if (label.includes('schedule send') || label.includes('more send options') || label.includes('feedback')) {
      return false;
    }
    // Matches "Send", "Send (Ctrl-Enter)", "Send (⌘Enter)"
    if (/^send(\b|\s*\()/i.test(label)) return true;
    const tooltip = (btn.getAttribute('data-tooltip') || '').toLowerCase();
    if (/^send(\b|\s*\()/i.test(tooltip)) return true;
    return false;
  },
};

const ZENDESK_ADAPTER: SiteAdapter = {
  id: 'zendesk',
  matchesHost: (h) => h === 'zendesk.com' || h.endsWith('.zendesk.com'),
  composerSelectors: [
    '[data-test-id="omnichannel-composer-editor"] [contenteditable="true"]',
    '[data-test-id="standalone-rich-text-ckeditor"] [contenteditable="true"]',
    '[aria-label*="Public reply" i][contenteditable="true"]',
    'textarea[name="comment[body]"]',
    '[role="textbox"][contenteditable="true"]',
  ],
  customerMessageSelectors: [
    '[data-test-id="omni-log-comment-item"]',
    '[data-test-id="ticket-conversation-message"]',
    '.zd-comment',
    'article[data-test-id*="message" i]',
  ],
  isSendButton(btn) {
    const testId = (btn.getAttribute('data-test-id') || '').toLowerCase();
    if (
      testId === 'submit_button-button' ||
      testId === 'omnichannel-composer-send-button' ||
      testId.includes('composer-send')
    ) {
      return true;
    }
    const label = getButtonLabel(btn);
    // Matches "Submit as Pending", "Submit as Solved", "Submit as Open", "Submit as On-hold", "Send"
    return /^(submit(\s+as\s+[\w-]+)?|send(\s+message|\s+reply)?)\b/i.test(label);
  },
};

const INTERCOM_ADAPTER: SiteAdapter = {
  id: 'intercom',
  matchesHost: (h) => h === 'app.intercom.com' || h.endsWith('.intercom.com'),
  composerSelectors: [
    '.inbox-conversation-composer [contenteditable="true"]',
    '[data-intercom-target="composer-input"]',
    'div.ProseMirror[contenteditable="true"]',
    '[role="textbox"][contenteditable="true"]',
  ],
  customerMessageSelectors: [
    '[data-intercom-target="conversation-part"]',
    '.inbox__conversation-part',
    '.conversation__part',
  ],
  isSendButton(btn) {
    const targetAttr = (btn.getAttribute('data-intercom-target') || '').toLowerCase();
    if (targetAttr.includes('send-button') || targetAttr === 'composer-send') {
      return true;
    }
    const label = getButtonLabel(btn);
    // Matches "Send", "Send and close", "Send (⌘Enter)", "Reply"
    return /^(send(\s+and\s+close|\s+message|\s+reply)?|reply)(\s*\([^)]*\))?$/i.test(label);
  },
};

const GORGIAS_ADAPTER: SiteAdapter = {
  id: 'gorgias',
  matchesHost: (h) => h === 'gorgias.com' || h.endsWith('.gorgias.com'),
  composerSelectors: [
    '[data-testid*="composer" i] [contenteditable="true"]',
    '[data-testid*="editor" i] [contenteditable="true"]',
    'div.ProseMirror[contenteditable="true"]',
    'div.public-DraftEditor-content[contenteditable="true"]',
    '[role="textbox"][contenteditable="true"]',
    'textarea[data-testid*="reply" i]',
  ],
  customerMessageSelectors: [
    '[data-testid="ticket-message-body"]',
    '[data-testid*="message-body" i]',
    '[data-testid*="customer-message" i]',
    '[class*="message-body" i]',
    '[class*="ticket-message" i]',
  ],
  isSendButton(btn) {
    const testId = (btn.getAttribute('data-testid') || '').toLowerCase();
    const label = getButtonLabel(btn);
    const lowerLabel = label.toLowerCase();

    // Never capture internal teammate notes or dropdown/menu triggers as sent customer replies.
    if (
      testId.includes('internal-note') ||
      testId.includes('dropdown') ||
      testId.includes('menu') ||
      testId.includes('options') ||
      lowerLabel.includes('internal note') ||
      lowerLabel.includes('more send') ||
      lowerLabel.includes('send options') ||
      lowerLabel.includes('schedule') ||
      lowerLabel.includes('feedback')
    ) {
      return false;
    }

    if (
      testId === 'send-button' ||
      testId === 'ticket-send-button' ||
      testId === 'send-and-close-button' ||
      testId.includes('composer-send')
    ) {
      return true;
    }

    // Matches "Send", "Send & Close", "Send and close", "Send & Snooze", "Send reply", with optional shortcut hints
    return /^send(\s*(&|and)\s*(close|snooze|open)|\s+(reply|message|email))?(\s*\([^)]*\))?$/i.test(
      label,
    );
  },
};

const FRESHDESK_ADAPTER: SiteAdapter = {
  id: 'freshdesk',
  matchesHost: (h) => h === 'freshdesk.com' || h.endsWith('.freshdesk.com'),
  composerSelectors: [
    '[data-testid="reply-editor"] [contenteditable="true"]',
    '.redactor-editor[contenteditable="true"]',
    '.fr-element[contenteditable="true"]',
    '[role="textbox"][contenteditable="true"]',
  ],
  customerMessageSelectors: [
    '[data-testid="ticket-conversation-item"]',
    '.ticket-details__item',
    '.conversation-description',
    '.conversation-content',
  ],
  isSendButton(btn) {
    const testId = (btn.getAttribute('data-testid') || '').toLowerCase();
    const label = getButtonLabel(btn);
    const lowerLabel = label.toLowerCase();

    if (
      testId.includes('note') ||
      testId.includes('forward') ||
      testId.includes('dropdown') ||
      lowerLabel.includes('private note') ||
      lowerLabel.includes('add note') ||
      lowerLabel.includes('forward') ||
      lowerLabel.includes('schedule') ||
      lowerLabel.includes('more options')
    ) {
      return false;
    }

    if (testId === 'send-button' || testId === 'send-reply-button' || testId.includes('reply-send')) {
      return true;
    }

    return /^send(\s+(and\s+set\s+as\s+[\w-]+|reply|message|email))?(\s*\([^)]*\))?$/i.test(label);
  },
};

const FRONT_ADAPTER: SiteAdapter = {
  id: 'front',
  matchesHost: (h) => h === 'app.frontapp.com' || h.endsWith('.frontapp.com'),
  composerSelectors: [
    '[data-testid="composer"] [contenteditable="true"]',
    'div.ProseMirror[contenteditable="true"]',
    '[role="textbox"][contenteditable="true"]',
  ],
  customerMessageSelectors: [
    '[data-testid="message-body"]',
    '.messageViewer',
    '[class*="messageBody" i]',
  ],
  isSendButton(btn) {
    const testId = (btn.getAttribute('data-testid') || '').toLowerCase();
    const label = getButtonLabel(btn);
    const lowerLabel = label.toLowerCase();

    if (
      testId.includes('comment') ||
      testId.includes('later') ||
      testId.includes('schedule') ||
      testId.includes('dropdown') ||
      lowerLabel.includes('send later') ||
      lowerLabel.includes('schedule') ||
      lowerLabel.includes('comment')
    ) {
      return false;
    }

    if (
      testId === 'send-button' ||
      testId === 'send-and-archive-button' ||
      testId.includes('composer-send')
    ) {
      return true;
    }

    return /^send(\s*(&|and)\s*(archive|snooze)|\s+(reply|message|email))?(\s*\([^)]*\))?$/i.test(
      label,
    );
  },
};

const AI_CHAT_ADAPTER: SiteAdapter = {
  id: 'ai-chat',
  matchesHost: (h) =>
    h === 'chatgpt.com' ||
    h.endsWith('.chatgpt.com') ||
    h === 'claude.ai' ||
    h.endsWith('.claude.ai'),
  composerSelectors: [
    '#prompt-textarea',
    'div.ProseMirror[contenteditable="true"]',
    'fieldset [contenteditable="true"]',
    'textarea',
  ],
  customerMessageSelectors: [
    '[data-message-author-role="user"]',
    '[data-testid="user-message"]',
    '.font-user-message',
  ],
  isSendButton(btn) {
    const testId = (btn.getAttribute('data-testid') || '').toLowerCase();
    if (testId === 'send-button' || testId.includes('send')) return true;
    const label = getButtonLabel(btn);
    return /^send(\s+(message|prompt))?(\s*\([^)]*\))?$/i.test(label);
  },
};

const GENERIC_ADAPTER: SiteAdapter = {
  id: 'generic',
  matchesHost: () => true,
  composerSelectors: [
    'textarea',
    '[contenteditable="true"]',
    '[role="textbox"]',
  ],
  customerMessageSelectors: [
    '[data-diffloop-context]',
    '[data-ticket-body]',
    '[data-message-author-role="user"]',
    '.ticket-message',
    'article',
  ],
  isSendButton(btn) {
    if (btn.hasAttribute('data-diffloop-send')) return true;
    if (btn instanceof HTMLInputElement && btn.type === 'submit') return true;
    if (btn instanceof HTMLButtonElement && btn.type === 'submit') return true;

    const testId = (btn.getAttribute('data-testid') || btn.getAttribute('data-test-id') || '').toLowerCase();
    if (testId === 'send-button' || testId === 'submit_button-button') return true;

    const label = getButtonLabel(btn);
    return /^(send(\s+(reply|message|and\s+close|email))?|submit(\s+as\s+[\w-]+)?|post\s+reply|reply)(\s*\([^)]*\))?$/i.test(
      label,
    );
  },
};

const REGISTERED_ADAPTERS: SiteAdapter[] = [
  GMAIL_ADAPTER,
  ZENDESK_ADAPTER,
  INTERCOM_ADAPTER,
  GORGIAS_ADAPTER,
  FRESHDESK_ADAPTER,
  FRONT_ADAPTER,
  AI_CHAT_ADAPTER,
];

export function resolveSiteAdapter(hostname: string): SiteAdapter {
  const cleanHost = hostname.trim().toLowerCase();
  return REGISTERED_ADAPTERS.find((a) => a.matchesHost(cleanHost)) ?? GENERIC_ADAPTER;
}

export function isAdapterSendTrigger(target: EventTarget | null, hostname: string): boolean {
  if (!(target instanceof Element)) return false;
  const btn = target.closest('button, [role="button"], input[type="submit"]');
  if (!btn) return false;
  if (btn.hasAttribute('data-diffloop-send')) return true;
  if (btn.hasAttribute('data-diffloop-dismiss') || btn.hasAttribute('data-diffloop-revert')) {
    return false;
  }

  const adapter = resolveSiteAdapter(hostname);
  // Once a known host matches a dedicated adapter, its button exclusions/rules are authoritative.
  return adapter.isSendButton(btn);
}

const QUOTED_REPLY_SELECTOR = '.gmail_quote, .gmail_extra, blockquote, [data-quoted-text]';

function readNodeCleanText(el: Element): string {
  const hasQuotedChildren =
    typeof el.querySelector === 'function' && Boolean(el.querySelector(QUOTED_REPLY_SELECTOR));
  if (hasQuotedChildren) {
    const clone = el.cloneNode(true) as Element;
    for (const quoted of Array.from(clone.querySelectorAll(QUOTED_REPLY_SELECTOR))) {
      quoted.remove();
    }
    const stripped = (clone.textContent || '').replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (stripped) return stripped;
  }
  if (el instanceof HTMLElement) {
    return (el.innerText || el.textContent || '').trim();
  }
  return (el.textContent || '').trim();
}

function truncateMiddleClean(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 3).trimEnd()}...`;
}

/**
 * Extracts conversation context preceding the reply composer while keeping
 * multi-turn thread continuity (up to the last 4 deduplicated messages, stripping
 * nested email quote tails so earlier policy details stay intact without bloat).
 */
export function extractCustomerContextForSite(
  doc: Document,
  hostname: string,
  composer?: HTMLElement | null,
): string {
  const adapter = resolveSiteAdapter(hostname);
  const selectorGroups =
    adapter.id === 'generic'
      ? [adapter.customerMessageSelectors]
      : [adapter.customerMessageSelectors, GENERIC_ADAPTER.customerMessageSelectors];

  for (const group of selectorGroups) {
    const combinedSelector = group.join(', ');
    const nodes = Array.from(doc.querySelectorAll(combinedSelector)).filter((node) => {
      if (composer && (composer.contains(node) || node.contains(composer))) {
        return false;
      }
      return readNodeCleanText(node).length > 0;
    });

    if (nodes.length === 0) continue;

    // Prefer messages that appear BEFORE the composer in DOM order;
    // if composer sits at top or isn't provided, use all visible thread turns.
    let ordered = nodes;
    if (composer) {
      const beforeComposer = nodes.filter(
        (node) =>
          Boolean(
            node.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING,
          ),
      );
      if (beforeComposer.length > 0) {
        ordered = beforeComposer;
      }
    }

    // Deduplicate identical consecutive messages and keep the latest 4 turns.
    const turns: string[] = [];
    for (const node of ordered) {
      const text = readNodeCleanText(node);
      if (!text) continue;
      if (turns.length > 0 && turns[turns.length - 1] === text) continue;
      turns.push(text);
    }

    if (turns.length === 0) continue;
    const recentTurns = turns.slice(-4);

    if (recentTurns.length === 1) {
      return recentTurns[0].slice(0, 1400);
    }

    const earlier = recentTurns.slice(0, -1);
    const latest = recentTurns[recentTurns.length - 1];
    const parts = earlier.map(
      (msg, idx) => `[Earlier #${idx + 1}] ${truncateMiddleClean(msg, 360)}`,
    );
    parts.push(`[Latest message] ${truncateMiddleClean(latest, 1000)}`);
    return parts.join('\n\n').slice(0, 2200);
  }

  return `Page: ${doc.title || hostname}`;
}
