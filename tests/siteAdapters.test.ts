import { beforeEach, describe, expect, it } from 'vitest';
import {
  extractCustomerContextForSite,
  isAdapterSendTrigger,
  resolveSiteAdapter,
} from '../src/content/siteAdapters';

describe('siteAdapters (Gmail, Zendesk, Intercom, Gorgias, Freshdesk, Front, ChatGPT/Claude, Generic)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('matches Gmail Send buttons with keyboard shortcut hints and extracts the latest .a3s.aiL message', () => {
    expect(resolveSiteAdapter('mail.google.com').id).toBe('gmail');

    // Gmail injects directional unicode chars around (⌘Enter) / (Ctrl-Enter)
    const sendBtn = document.createElement('div');
    sendBtn.setAttribute('role', 'button');
    sendBtn.setAttribute('aria-label', 'Send \u202a(⌘Enter)\u202c');
    document.body.appendChild(sendBtn);

    const scheduleBtn = document.createElement('div');
    scheduleBtn.setAttribute('role', 'button');
    scheduleBtn.setAttribute('aria-label', 'More send options');
    document.body.appendChild(scheduleBtn);

    expect(isAdapterSendTrigger(sendBtn, 'mail.google.com')).toBe(true);
    expect(isAdapterSendTrigger(scheduleBtn, 'mail.google.com')).toBe(false);

    // Even a <button type="submit"> with excluded Gmail text must NOT leak through generic fallback
    const submitFeedbackBtn = document.createElement('button');
    submitFeedbackBtn.type = 'submit';
    submitFeedbackBtn.textContent = 'Send feedback';
    document.body.appendChild(submitFeedbackBtn);
    expect(isAdapterSendTrigger(submitFeedbackBtn, 'mail.google.com')).toBe(false);

    const submitScheduleBtn = document.createElement('button');
    submitScheduleBtn.type = 'submit';
    submitScheduleBtn.textContent = 'Schedule send';
    document.body.appendChild(submitScheduleBtn);
    expect(isAdapterSendTrigger(submitScheduleBtn, 'mail.google.com')).toBe(false);

    // Multi-message Gmail thread: keeps chronological thread context up to latest customer message
    document.body.innerHTML = `
      <article>Sidebar navigation noise</article>
      <div class="a3s aiL">Oldest thread email from 3 days ago</div>
      <div class="a3s aiL">Latest customer email: My order ORD-88421 arrived damaged today!</div>
      <div role="textbox" aria-label="Message Body" contenteditable="true">Draft reply</div>
    `;
    const composer = document.querySelector('[role="textbox"]') as HTMLElement;
    const ctx = extractCustomerContextForSite(document, 'mail.google.com', composer);
    expect(ctx).toContain('[Earlier #1] Oldest thread email from 3 days ago');
    expect(ctx).toContain('[Latest message] Latest customer email: My order ORD-88421 arrived damaged today!');
  });

  it('matches Zendesk "Submit as Solved/Pending/Open" buttons and Intercom "Send and close"', () => {
    expect(resolveSiteAdapter('acme.zendesk.com').id).toBe('zendesk');
    expect(resolveSiteAdapter('app.intercom.com').id).toBe('intercom');

    const zdBtn = document.createElement('button');
    zdBtn.textContent = 'Submit as Solved';
    expect(isAdapterSendTrigger(zdBtn, 'acme.zendesk.com')).toBe(true);

    const zdPending = document.createElement('button');
    zdPending.textContent = 'Submit as Pending';
    expect(isAdapterSendTrigger(zdPending, 'acme.zendesk.com')).toBe(true);

    const icBtn = document.createElement('button');
    icBtn.textContent = 'Send and close';
    expect(isAdapterSendTrigger(icBtn, 'app.intercom.com')).toBe(true);
  });

  it('matches Gorgias Send / Send & Close buttons, excludes internal notes, and extracts latest ticket body', () => {
    expect(resolveSiteAdapter('brand.gorgias.com').id).toBe('gorgias');
    expect(resolveSiteAdapter('gorgias.com').id).toBe('gorgias');

    const sendBtn = document.createElement('button');
    sendBtn.textContent = 'Send';
    expect(isAdapterSendTrigger(sendBtn, 'brand.gorgias.com')).toBe(true);

    const sendCloseBtn = document.createElement('button');
    sendCloseBtn.textContent = 'Send & Close (⌘⇧Enter)';
    expect(isAdapterSendTrigger(sendCloseBtn, 'brand.gorgias.com')).toBe(true);

    const sendTestIdBtn = document.createElement('button');
    sendTestIdBtn.setAttribute('data-testid', 'send-and-close-button');
    sendTestIdBtn.textContent = 'Confirm';
    expect(isAdapterSendTrigger(sendTestIdBtn, 'brand.gorgias.com')).toBe(true);

    // Internal note buttons must NOT trigger customer reply capture even with type="submit"
    const internalNoteBtn = document.createElement('button');
    internalNoteBtn.type = 'submit';
    internalNoteBtn.textContent = 'Send internal note';
    expect(isAdapterSendTrigger(internalNoteBtn, 'brand.gorgias.com')).toBe(false);

    const addInternalNoteBtn = document.createElement('button');
    addInternalNoteBtn.type = 'submit';
    addInternalNoteBtn.textContent = 'Add internal note';
    expect(isAdapterSendTrigger(addInternalNoteBtn, 'brand.gorgias.com')).toBe(false);

    const optionsBtn = document.createElement('button');
    optionsBtn.setAttribute('aria-label', 'More send options');
    expect(isAdapterSendTrigger(optionsBtn, 'brand.gorgias.com')).toBe(false);

    document.body.innerHTML = `
      <div data-testid="ticket-message-body">Initial order question from yesterday</div>
      <div data-testid="ticket-message-body">Follow-up: Can I exchange order ORD-99214 for a medium?</div>
      <div data-testid="ticket-composer">
        <div role="textbox" contenteditable="true">Draft reply</div>
      </div>
    `;
    const composer = document.querySelector('[role="textbox"]') as HTMLElement;
    const ctx = extractCustomerContextForSite(document, 'brand.gorgias.com', composer);
    expect(ctx).toContain('[Earlier #1] Initial order question from yesterday');
    expect(ctx).toContain('[Latest message] Follow-up: Can I exchange order ORD-99214 for a medium?');
  });

  it('matches Freshdesk and Front send buttons while excluding internal notes and scheduled sends', () => {
    expect(resolveSiteAdapter('acme.freshdesk.com').id).toBe('freshdesk');
    expect(resolveSiteAdapter('app.frontapp.com').id).toBe('front');

    const fdSend = document.createElement('button');
    fdSend.textContent = 'Send and set as Resolved';
    expect(isAdapterSendTrigger(fdSend, 'acme.freshdesk.com')).toBe(true);

    const fdPrivate = document.createElement('button');
    fdPrivate.type = 'submit';
    fdPrivate.textContent = 'Add private note';
    expect(isAdapterSendTrigger(fdPrivate, 'acme.freshdesk.com')).toBe(false);

    const frontSend = document.createElement('button');
    frontSend.textContent = 'Send & Archive';
    expect(isAdapterSendTrigger(frontSend, 'app.frontapp.com')).toBe(true);

    const frontLater = document.createElement('button');
    frontLater.type = 'submit';
    frontLater.textContent = 'Send later';
    expect(isAdapterSendTrigger(frontLater, 'app.frontapp.com')).toBe(false);

    const frontComment = document.createElement('button');
    frontComment.type = 'submit';
    frontComment.textContent = 'Comment';
    expect(isAdapterSendTrigger(frontComment, 'app.frontapp.com')).toBe(false);

    document.body.innerHTML = `
      <div data-testid="message-body">Older thread context</div>
      <div data-testid="message-body">Latest Front customer email about billing invoice</div>
      <div data-testid="composer"><div contenteditable="true" role="textbox">Reply</div></div>
    `;
    const composer = document.querySelector('[role="textbox"]') as HTMLElement;
    const frontCtx = extractCustomerContextForSite(document, 'app.frontapp.com', composer);
    expect(frontCtx).toContain('[Earlier #1] Older thread context');
    expect(frontCtx).toContain('[Latest message] Latest Front customer email about billing invoice');
  });

  it('preserves up to the last 4 thread messages, strips nested Gmail quote blocks, and keeps single messages clean', () => {
    // Single-message thread stays unprefixed
    document.body.innerHTML = `
      <article>Single customer ticket about invoice #442</article>
      <textarea id="reply-single"></textarea>
    `;
    expect(
      extractCustomerContextForSite(
        document,
        'support.customcrm.io',
        document.getElementById('reply-single') as HTMLElement,
      ),
    ).toBe('Single customer ticket about invoice #442');

    // 5-message Gmail thread with nested .gmail_quote block: keeps last 4 turns without quote duplication
    document.body.innerHTML = `
      <div class="a3s aiL">Message 1 (dropped because older than 4-turn window)</div>
      <div class="a3s aiL">Message 2: I am on the v1 legacy workspace plan.</div>
      <div class="a3s aiL">Message 3: Can you confirm your order ID?<div class="gmail_quote">On Mon wrote: duplicated quote noise</div></div>
      <div class="a3s aiL">Message 4: Order ORD-55210, shipped Tuesday.</div>
      <div class="a3s aiL">Message 5: Yes, please switch me to a refund instead.<blockquote class="gmail_quote">Old quoted chain</blockquote></div>
      <div role="textbox" aria-label="Message Body" contenteditable="true">Draft</div>
    `;
    const composer = document.querySelector('[role="textbox"]') as HTMLElement;
    const ctx = extractCustomerContextForSite(document, 'mail.google.com', composer);
    expect(ctx).not.toContain('Message 1');
    expect(ctx).not.toContain('duplicated quote noise');
    expect(ctx).not.toContain('Old quoted chain');
    expect(ctx).toContain('[Earlier #1] Message 2: I am on the v1 legacy workspace plan.');
    expect(ctx).toContain('[Earlier #2] Message 3: Can you confirm your order ID?');
    expect(ctx).toContain('[Earlier #3] Message 4: Order ORD-55210, shipped Tuesday.');
    expect(ctx).toContain('[Latest message] Message 5: Yes, please switch me to a refund instead.');
  });
});
