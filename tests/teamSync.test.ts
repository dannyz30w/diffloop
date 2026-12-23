import { describe, expect, it, vi } from 'vitest';
import {
  createDefaultTeamSync,
  detectPlainNumericIds,
  dropLineFromCapture,
  isTeamSyncConfigured,
  maskTermInCapturePreview,
  pullCapturesFromTeam,
  pushCaptureToTeam,
  testTeamSyncConnection,
} from '../src/core/teamSync';
import type { CapturedDiff, TeamSyncConfig } from '../src/core/types';

function makeRedactedCapture(id: string, domain = 'brand.gorgias.com'): CapturedDiff {
  return {
    id,
    createdAt: '2026-12-21T12:00:00.000Z',
    sourceDomain: domain,
    sourceUrlRedacted: `https://${domain}/tickets/123`,
    customerContext: 'Customer asked about [ORDER_1] from [EMAIL_1].',
    aiDraft: 'Sorry, sales are final after 14 days.',
    humanFinal: 'Under our 30-day return policy, we refunded [ORDER_1] 🎉.',
    diffHunks: [
      { value: 'Sorry, sales are final after 14 days.', removed: true },
      { value: 'Under our 30-day return policy, we refunded [ORDER_1] 🎉.', added: true },
    ],
    changeRatio: 0.85,
    redactionReport: {
      totalRedacted: 2,
      counts: { email: 1, phone: 0, ssn: 0, creditCard: 0, orderId: 1, customTerm: 0 },
    },
    status: 'pending',
    tags: [],
    captureSource: 'pasted_draft',
  };
}

describe('teamSync (Free BYO Google Sheet / Webhook & Private GitHub Repo)', () => {
  it('validates configuration per sync mode', () => {
    const off = createDefaultTeamSync();
    expect(isTeamSyncConfigured(off)).toBe(false);

    expect(
      isTeamSyncConfigured({
        ...off,
        mode: 'webhook',
        webhookUrl: 'https://script.google.com/macros/s/abc/exec',
      }),
    ).toBe(true);

    // Enforce HTTPS for remote webhooks while permitting http:// on localhost
    expect(
      isTeamSyncConfigured({
        ...off,
        mode: 'webhook',
        webhookUrl: 'http://evil.example.com/hook',
      }),
    ).toBe(false);

    expect(
      isTeamSyncConfigured({
        ...off,
        mode: 'webhook',
        webhookUrl: 'http://localhost:8787/sync',
      }),
    ).toBe(true);

    expect(
      isTeamSyncConfigured({
        ...off,
        mode: 'github',
        githubRepo: 'acme/diffloop-inbox',
        githubToken: 'github_pat_test',
      }),
    ).toBe(true);

    expect(
      isTeamSyncConfigured({
        ...off,
        mode: 'github',
        githubRepo: 'not-a-valid-repo',
        githubToken: 'github_pat_test',
      }),
    ).toBe(false);
  });

  it('pushes and pulls redacted captures via Google Sheet / Webhook mode with deduplication', async () => {
    const config: TeamSyncConfig = {
      ...createDefaultTeamSync(),
      mode: 'webhook',
      repLabel: 'Maya (DTC Pod)',
      webhookUrl: 'https://script.google.com/macros/s/demo/exec',
      webhookSecret: 'team-secret-123',
    };

    const cap = makeRedactedCapture('cap_sheet_1');
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body.secret).toBe('team-secret-123');
        expect(body.capture.capturedBy).toBe('Maya (DTC Pod)');
        expect(body.capture.id).toBe('cap_sheet_1');
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes('action=pull')) {
        expect(url).toContain('secret=team-secret-123');
        return new Response(
          JSON.stringify({
            ok: true,
            captures: [
              cap,
              makeRedactedCapture('cap_sheet_2', 'acme.zendesk.com'),
              { broken: true },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;

    const pushed = await pushCaptureToTeam(cap, config, mockFetch);
    expect(pushed.ok).toBe(true);

    const ping = await testTeamSyncConnection(config, mockFetch);
    expect(ping.ok).toBe(true);

    const pulled = await pullCapturesFromTeam(config, new Set(['cap_sheet_1']), mockFetch);
    expect(pulled.ok).toBe(true);
    expect(pulled.skippedExisting).toBe(1);
    expect(pulled.captures).toHaveLength(1);
    expect(pulled.captures[0].id).toBe('cap_sheet_2');
  });

  it('supports UTF-8 base64 push and incremental pull via Private GitHub Repo mode', async () => {
    const config: TeamSyncConfig = {
      ...createDefaultTeamSync(),
      mode: 'github',
      repLabel: 'Jordan (SaaS Pod)',
      githubRepo: 'acme/diffloop-inbox',
      githubBranch: 'main',
      githubPath: 'inbox',
      githubToken: 'github_pat_secret',
    };

    const cap1 = makeRedactedCapture('cap_gh_1', 'app.intercom.com');
    const storedFiles = new Map<string, string>();

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'PUT' && url.includes('/contents/inbox/cap_gh_1.json')) {
        const body = JSON.parse(String(init.body));
        storedFiles.set('cap_gh_1.json', body.content);
        return new Response(JSON.stringify({ content: { name: 'cap_gh_1.json' } }), { status: 201 });
      }
      if (url.endsWith('/repos/acme/diffloop-inbox')) {
        return new Response(
          JSON.stringify({ full_name: 'acme/diffloop-inbox', private: true }),
          { status: 200 },
        );
      }
      if (url.includes('/contents/inbox?ref=main')) {
        return new Response(
          JSON.stringify([
            {
              name: 'cap_gh_1.json',
              type: 'file',
              url: 'https://api.github.com/repos/acme/diffloop-inbox/contents/inbox/cap_gh_1.json',
            },
            {
              name: 'cap_already_local.json',
              type: 'file',
              url: 'https://api.github.com/repos/acme/diffloop-inbox/contents/inbox/cap_already_local.json',
            },
          ]),
          { status: 200 },
        );
      }
      if (url.endsWith('/contents/inbox/cap_gh_1.json')) {
        return new Response(
          JSON.stringify({ content: storedFiles.get('cap_gh_1.json') }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const pushed = await pushCaptureToTeam(cap1, config, mockFetch);
    expect(pushed.ok).toBe(true);

    const conn = await testTeamSyncConnection(config, mockFetch);
    expect(conn.ok).toBe(true);
    expect(conn.message).toContain('private');

    const pulled = await pullCapturesFromTeam(config, new Set(['cap_already_local']), mockFetch);
    expect(pulled.ok).toBe(true);
    expect(pulled.skippedExisting).toBe(1);
    expect(pulled.captures).toHaveLength(1);
    expect(pulled.captures[0].capturedBy).toBe('Jordan (SaaS Pod)');
    expect(pulled.captures[0].humanFinal).toContain('🎉');
  });

  it('supports pre-upload line dropping and 6-digit customer ID masking in Team Sync preview', () => {
    const cap = makeRedactedCapture('cap_preview_1');
    cap.customerContext = 'Refund request for [ORDER_1]\nInternal ID: 482910';
    cap.aiDraft = 'No refunds after 14 days.\nCustomer ID: 482910';
    cap.humanFinal = 'Full refund issued for [ORDER_1].\nCustomer ID: 482910';

    expect(detectPlainNumericIds(cap)).toEqual(['482910']);

    const dropped = dropLineFromCapture(cap, 'Internal ID: 482910', 'customerContext');
    expect(dropped.customerContext).toBe('Refund request for [ORDER_1]');
    expect(dropped.customerContext).not.toContain('482910');
    expect(dropped.aiDraft).toContain('482910');

    const masked = maskTermInCapturePreview(dropped, '482910');
    expect(masked.replacements).toBe(2);
    expect(masked.placeholder).toBe('[ID_1]');
    expect(masked.capture.aiDraft).toContain('[ID_1]');
    expect(masked.capture.humanFinal).toContain('[ID_1]');
    expect(masked.capture.aiDraft).not.toContain('482910');
    expect(masked.capture.humanFinal).not.toContain('482910');
    expect(detectPlainNumericIds(masked.capture)).toEqual([]);

    // Second distinct term auto-increments to [ID_2] instead of colliding with [ID_1]
    const withSecondId = { ...masked.capture, customerContext: 'Ref [ID_1] and account 991204' };
    expect(detectPlainNumericIds(withSecondId)).toEqual(['991204']);
    const masked2 = maskTermInCapturePreview(withSecondId, '991204');
    expect(masked2.placeholder).toBe('[ID_2]');
    expect(masked2.capture.customerContext).toBe('Ref [ID_1] and account [ID_2]');
  });
});
