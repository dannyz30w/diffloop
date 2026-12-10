import { beforeEach, describe, expect, it } from 'vitest';
import {
  isDomainAllowed,
  isSelfManagedDemoPage,
  isSensitiveField,
  resetCaptureAgentForTests,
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

    // Programmatic AI copilot insertion into empty composer (no recent single-char keystroke)
    expect(
      shouldAutoSnapshotInsertion({
        prevText: '',
        nextText: aiDraft,
        timeSinceTypingKeyMs: 1800,
        isPasteOrProgrammatic: false,
        hasExistingDraft: false,
      }),
    ).toBe(true);

    // Clipboard paste of AI draft even right after pressing a shortcut
    expect(
      shouldAutoSnapshotInsertion({
        prevText: 'Hi Sarah,',
        nextText: aiDraft,
        timeSinceTypingKeyMs: 40,
        isPasteOrProgrammatic: true,
        hasExistingDraft: false,
      }),
    ).toBe(true);

    // Gradual human typing (1 character added right after keystroke) -> must NOT trigger
    expect(
      shouldAutoSnapshotInsertion({
        prevText: aiDraft.slice(0, -1),
        nextText: aiDraft,
        timeSinceTypingKeyMs: 30,
        isPasteOrProgrammatic: false,
        hasExistingDraft: false,
      }),
    ).toBe(false);

    // Already has a snapshotted draft -> must NOT overwrite baseline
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
});
