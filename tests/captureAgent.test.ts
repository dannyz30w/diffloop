import { beforeEach, describe, expect, it } from 'vitest';
import {
  ensureDomListenersAttached,
  getArmedStateForTests,
  initCaptureAgent,
  isDomainAllowed,
  isSelfManagedDemoPage,
  isSensitiveField,
  resetCaptureAgentForTests,
  setActiveConfigForTests,
  shouldAutoSnapshotInsertion,
} from '../src/content/captureAgent';

describe('captureAgent passive heuristics & security guards', () => {
  beforeEach(() => {
    resetCaptureAgentForTests();
    document.body.innerHTML = '';
  });

  it('auto-snapshots bulk programmatic or pasted AI drafts while ignoring normal human typing', () => {
    const aiDraft =
      'Hi Sarah, thank you for contacting support regarding order ORD-88421. Per our return policy, please note all sales are final after 14 days.';

    expect(
      shouldAutoSnapshotInsertion({
        prevText: '',
        nextText: aiDraft,
        timeSinceTypingKeyMs: 1800,
        isPasteOrProgrammatic: false,
        hasExistingDraft: false,
      }),
    ).toBe(true);

    expect(
      shouldAutoSnapshotInsertion({
        prevText: 'Hi Sarah,',
        nextText: aiDraft,
        timeSinceTypingKeyMs: 40,
        isPasteOrProgrammatic: true,
        hasExistingDraft: false,
      }),
    ).toBe(true);

    expect(
      shouldAutoSnapshotInsertion({
        prevText: aiDraft.slice(0, -1),
        nextText: aiDraft,
        timeSinceTypingKeyMs: 30,
        isPasteOrProgrammatic: false,
        hasExistingDraft: false,
      }),
    ).toBe(false);

    expect(
      shouldAutoSnapshotInsertion({
        prevText: '',
        nextText: aiDraft,
        timeSinceTypingKeyMs: 5000,
        isPasteOrProgrammatic: true,
        hasExistingDraft: true,
      }),
    ).toBe(false);
  });

  it('does NOT report domArmed before allowlisting, and attaches listeners once allowlisted', async () => {
    // jsdom default hostname is "localhost"; exclude it initially
    setActiveConfigForTests({ allowlistedDomains: ['zendesk.com'] });
    await initCaptureAgent();

    expect(getArmedStateForTests().runtimeReady).toBe(true);
    expect(getArmedStateForTests().domArmed).toBe(false);

    // User clicks "Allowlist & Activate localhost" in Side Panel
    setActiveConfigForTests({ allowlistedDomains: ['zendesk.com', 'localhost'] });
    const armed = ensureDomListenersAttached();
    expect(armed).toBe(true);
    expect(getArmedStateForTests().domArmed).toBe(true);
  });

  it('passively snapshots silent programmatic textarea.value = draft inserts on focus/keydown', async () => {
    setActiveConfigForTests({ allowlistedDomains: ['localhost'] });
    await initCaptureAgent();

    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);

    const silentCopilotDraft =
      'Hi Sarah, thank you for contacting support regarding order ORD-88421. Unfortunately, all sales are final after 14 days.';
    // Silent assignment without dispatching an 'input' event
    textarea.value = silentCopilotDraft;

    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));

    expect(getArmedStateForTests().lastAiDraft).toBe(silentCopilotDraft);

    // Clicking the one-click × dismiss button clears lastAiDraft, hides pill, and prevents re-arming
    const pill = document.getElementById('diffloop-draft-pill');
    expect(pill).not.toBeNull();
    expect(pill?.style.display).toBe('flex');

    const dismissBtn = pill?.querySelector('[data-diffloop-dismiss="true"]') as HTMLButtonElement;
    expect(dismissBtn).not.toBeNull();
    dismissBtn.click();

    expect(getArmedStateForTests().lastAiDraft).toBe('');
    expect(pill?.style.display).toBe('none');

    // Re-focusing the same pre-filled human draft must NOT re-arm the pill
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(getArmedStateForTests().lastAiDraft).toBe('');
  });

  it('strictly ignores password, hidden, credit-card autocomplete, and ignored inputs', () => {
    const pw = document.createElement('input');
    pw.type = 'password';
    expect(isSensitiveField(pw)).toBe(true);

    const hidden = document.createElement('input');
    hidden.type = 'hidden';
    expect(isSensitiveField(hidden)).toBe(true);

    const cc = document.createElement('input');
    cc.type = 'text';
    cc.autocomplete = 'cc-number';
    expect(isSensitiveField(cc)).toBe(true);

    const textarea = document.createElement('textarea');
    expect(isSensitiveField(textarea)).toBe(false);
  });

  it('enforces domain allowlist matching (exact + subdomain) and self-managed demo detection', () => {
    const allowlist = ['mail.google.com', 'zendesk.com', 'chatgpt.com'];
    expect(isDomainAllowed('mail.google.com', allowlist, '/mail/u/0')).toBe(true);
    expect(isDomainAllowed('acme.zendesk.com', allowlist, '/agent/tickets/1')).toBe(true);
    expect(isDomainAllowed('untrusted.example.com', allowlist, '/chat')).toBe(false);
    expect(isDomainAllowed('untrusted.example.com', allowlist, '/demo.html')).toBe(true);

    expect(isSelfManagedDemoPage(document)).toBe(false);
    const root = document.createElement('div');
    root.setAttribute('data-diffloop-self-managed', 'true');
    document.body.appendChild(root);
    expect(isSelfManagedDemoPage(document)).toBe(true);
  });

  it('captures edited replies synchronously even when Send immediately clears and removes the composer', async () => {
    setActiveConfigForTests({ allowlistedDomains: ['localhost'] });
    await initCaptureAgent();

    const contextNode = document.createElement('article');
    contextNode.setAttribute('data-ticket-body', 'true');
    contextNode.textContent =
      'Hi, I am Sarah Chen (sarah@example.com). Order ORD-99412 needs a refund.';
    document.body.appendChild(contextNode);

    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.setAttribute('data-testid', 'send-button');
    sendBtn.textContent = 'Send';
    document.body.appendChild(sendBtn);

    // Simulate Gmail/Zendesk synchronously emptying AND removing the composer on Send click
    sendBtn.addEventListener('click', () => {
      textarea.value = '';
      textarea.remove();
    });

    const capturedEvents: Array<{ humanFinal: string; aiDraft: string; redactionReport: { totalRedacted: number } }> = [];
    const onCaptured = (evt: Event) => {
      capturedEvents.push((evt as CustomEvent).detail);
    };
    window.addEventListener('diffloop:captured', onCaptured);

    try {
      const aiDraft =
        'Hi Sarah, unfortunately order ORD-99412 is past our 14-day window and all sales are final.';
      textarea.value = aiDraft;
      textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 10));
      expect(getArmedStateForTests().lastAiDraft).toBe(aiDraft);

      // Human edits reply and clicks Send (twice rapidly to also verify zero duplicate captures)
      textarea.value =
        'Hi Sarah, good news! Order ORD-99412 qualifies for a 30-day full refund to sarah@example.com in 3-5 business days.';
      sendBtn.click();
      sendBtn.click();
      await new Promise((r) => setTimeout(r, 30));

      expect(document.contains(textarea)).toBe(false);
      expect(capturedEvents).toHaveLength(1);
      expect(capturedEvents[0].humanFinal).toContain('30-day full refund');
      expect(capturedEvents[0].humanFinal).not.toContain('sarah@example.com');
      expect(capturedEvents[0].humanFinal).not.toContain('ORD-99412');
      expect(capturedEvents[0].redactionReport.totalRedacted).toBeGreaterThanOrEqual(2);
    } finally {
      window.removeEventListener('diffloop:captured', onCaptured);
    }
  });

  it('shows Pure AI vs Manually edited status in the pill and supports 1-click Revert AI / Restore Edit', async () => {
    setActiveConfigForTests({ allowlistedDomains: ['localhost'] });
    await initCaptureAgent();

    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);

    const aiDraft =
      'Hi Sarah, unfortunately order ORD-88421 is past our 14-day return window and cannot be refunded.';
    textarea.value = aiDraft;
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 15));

    const pill = document.getElementById('diffloop-draft-pill');
    expect(pill?.textContent).toContain('Pure AI draft');

    const revertBtn = pill?.querySelector('[data-diffloop-revert="true"]') as HTMLButtonElement;
    expect(revertBtn).not.toBeNull();
    expect(revertBtn.style.display).toBe('none');

    // User manually edits the AI reply
    const editedReply =
      'Hi Sarah, good news! Order ORD-88421 qualifies for a 30-day full refund processed in 3-5 business days.';
    textarea.value = editedReply;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    expect(pill?.textContent).toContain('Manually edited');
    expect(revertBtn.style.display).toBe('inline-flex');
    expect(revertBtn.textContent).toBe('Revert AI');

    // Click Revert AI -> restores original AI draft and switches button to Restore Edit
    revertBtn.click();
    expect(textarea.value).toBe(aiDraft);
    expect(pill?.textContent).toContain('Pure AI draft');
    expect(revertBtn.textContent).toBe('Restore Edit');

    // Click Restore Edit -> restores the user's edited reply
    revertBtn.click();
    expect(textarea.value).toBe(editedReply);
    expect(pill?.textContent).toContain('Manually edited');
    expect(revertBtn.textContent).toBe('Revert AI');
  });
});
