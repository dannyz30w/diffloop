import { beforeEach, describe, expect, it } from 'vitest';
import {
  extractCustomerContextForSite,
  isAdapterSendTrigger,
  resolveSiteAdapter,
} from '../src/content/siteAdapters';

describe('siteAdapters (Gmail, Zendesk, Intercom, ChatGPT/Claude, Generic)', () => {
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

    // Multi-message Gmail thread: must pick the LAST customer email above the reply composer
    document.body.innerHTML = `
      <article>Sidebar navigation noise</article>
      <div class="a3s aiL">Oldest thread email from 3 days ago</div>
      <div class="a3s aiL">Latest customer email: My order ORD-88421 arrived damaged today!</div>
      <div role="textbox" aria-label="Message Body" contenteditable="true">Draft reply</div>
    `;
    const composer = document.querySelector('[role="textbox"]') as HTMLElement;
    const ctx = extractCustomerContextForSite(document, 'mail.google.com', composer);
    expect(ctx).toBe('Latest customer email: My order ORD-88421 arrived damaged today!');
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

  it('selects the most recent message preceding the composer on generic multi-article threads', () => {
    document.body.innerHTML = `
      <article>First message (oldest)</article>
      <article>Second message</article>
      <article>Third message (most recent customer turn)</article>
      <textarea id="reply"></textarea>
    `;
    const composer = document.getElementById('reply') as HTMLElement;
    const ctx = extractCustomerContextForSite(document, 'support.customcrm.io', composer);
    expect(ctx).toBe('Third message (most recent customer turn)');
  });
});
