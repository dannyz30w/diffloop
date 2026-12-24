import { DEMO_TICKETS } from '../demo/tickets';
import { buildCapturedDiff } from './capturePipeline';
import { runEvalSuite } from './evalRunner';
import {
  approveCaptureToDataset,
  getSettings,
  saveCapture,
  saveDataset,
  saveEvalRun,
} from './storage';
import type { CaptureSource, ErrorTag } from './types';

export interface SeedSampleWorkspaceResult {
  totalCaptures: number;
  pendingCaptures: number;
  approvedCases: number;
  staleCases: number;
  oneOffCaptures: number;
  datasetId: string;
}

const SAMPLE_APPROVAL_METADATA: Record<
  string,
  {
    approve: boolean;
    tags: ErrorTag[];
    qaNote: string;
    domain: string;
    capturedBy: string;
    captureSource: CaptureSource;
  }
> = {
  'ticket-refund': {
    approve: true,
    tags: ['wrong_policy'],
    qaNote: 'Return window updated to 30-day full refunds (3-5 business days).',
    domain: 'brand.gorgias.com',
    capturedBy: 'Maya (DTC Pod)',
    captureSource: 'passive_copilot',
  },
  'ticket-promo': {
    approve: true,
    tags: ['wrong_tone', 'wrong_policy'],
    qaNote: 'Grant 48-hour promo grace credit on checkout timeouts and avoid robotic refusals.',
    domain: 'app.intercom.com',
    capturedBy: 'Jordan (SaaS Pod)',
    captureSource: 'pasted_draft',
  },
  'ticket-duplicate': {
    approve: true,
    tags: ['missing_step'],
    qaNote: 'Verify settled captures and issue an immediate reversal instead of deflecting to bank.',
    domain: 'mail.google.com',
    capturedBy: 'Maya (DTC Pod)',
    captureSource: 'pasted_draft',
  },
  'ticket-shipment': {
    approve: false,
    tags: ['hallucinated_fact'],
    qaNote: 'Never invent carrier delivery guarantees when tracking has stalled.',
    domain: 'harborroast.zendesk.com',
    capturedBy: 'Alex (Fulfillment)',
    captureSource: 'passive_copilot',
  },
  'ticket-warranty': {
    approve: false,
    tags: ['wrong_policy'],
    qaNote: 'Never ask customers to mail back broken glass.',
    domain: 'support.freshdesk.com',
    capturedBy: 'Sam (Warranty)',
    captureSource: 'pasted_draft',
  },
};

export async function seedSampleWorkspace(): Promise<SeedSampleWorkspaceResult> {
  const settings = await getSettings();
  let datasetId = '';
  let approvedCases = 0;
  let pendingCaptures = 0;

  for (const ticket of DEMO_TICKETS) {
    const meta = SAMPLE_APPROVAL_METADATA[ticket.id] ?? {
      approve: false,
      tags: ['wrong_policy'] as ErrorTag[],
      qaNote: '',
      domain: 'localhost',
      capturedBy: '',
      captureSource: 'sandbox' as CaptureSource,
    };

    const captured = buildCapturedDiff({
      customerContext: ticket.customerMessage,
      aiDraft: ticket.flawedAiDraft,
      humanFinal: ticket.suggestedSopFix,
      sourceDomain: meta.domain,
      sourceUrl: `https://${meta.domain}/tickets/${ticket.id}`,
      settings,
      forcePin: true,
      capturedBy: meta.capturedBy,
      captureSource: meta.captureSource,
    });

    if (!captured) continue;
    await saveCapture(captured);

    if (meta.approve) {
      const approved = await approveCaptureToDataset(captured.id, {
        datasetId: datasetId || undefined,
        newDatasetName: datasetId ? undefined : 'Support QA Suite',
        tags: meta.tags,
        qaNote: meta.qaNote,
      });
      datasetId = approved.dataset.id;
      approvedCases = approved.dataset.cases.length;

      if (approvedCases === 3) {
        const initialRun = await runEvalSuite(approved.dataset, {
          mode: 'offline_rubric',
          baselineLabel: 'Original AI Drafts',
          candidateLabel: 'Approved Human Replies',
        });
        await saveEvalRun(initialRun);
      }
    } else {
      pendingCaptures += 1;
    }
  }

  const staleIso = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
  let staleCases = 0;
  let oneOffCaptures = 0;

  // Seed 1 realistic 45-day-old seasonal rule so Stale Rule Pruning (>30d) is testable in 1 click
  const staleCapture = buildCapturedDiff({
    customerContext:
      'Hi, can I still get the December 18 holiday express shipping cutoff on order ORD-30114? Email: guest@example.com',
    aiDraft:
      'Yes, our Dec 18 holiday cutoff still guarantees free overnight holiday express delivery on ORD-30114.',
    humanFinal:
      'The Dec 18 seasonal promotion has ended, so standard 3-5 business day shipping applies to ORD-30114. Let us know if you want to upgrade to expedited shipping.',
    sourceDomain: 'brand.gorgias.com',
    sourceUrl: 'https://brand.gorgias.com/tickets/seasonal-cutoff',
    settings,
    forcePin: true,
    capturedBy: 'Maya (DTC Pod)',
    captureSource: 'passive_copilot',
  });

  if (staleCapture && datasetId) {
    staleCapture.createdAt = staleIso;
    await saveCapture(staleCapture);
    const approvedStale = await approveCaptureToDataset(staleCapture.id, {
      datasetId,
      tags: ['wrong_policy'],
      qaNote: 'Legacy seasonal holiday express cutoff rule (unused for 45 days).',
    });
    // Backdate the legacy case activity timestamp by 45 days so it surfaces for 1-click pruning
    await saveDataset({
      ...approvedStale.dataset,
      cases: approvedStale.dataset.cases.map((c) =>
        c.id === approvedStale.evalCase.id
          ? {
              ...c,
              rubric: {
                mustContain: ['standard 3-5 business day shipping'],
                mustNotContain: ['Dec 18 holiday cutoff'],
              },
              ruleHash: undefined,
              createdAt: staleIso,
              lastMatchedAt: staleIso,
              matchCount: 1,
            }
          : c,
      ),
    });
    approvedCases += 1;
    staleCases = 1;
  }

  // Seed 1 realistic One-Off negative control (rare VIP courtesy call) so anti-overfitting checks work on load
  const oneOffCapture = buildCapturedDiff({
    customerContext:
      'Long-time VIP customer (member since 2021) asked if we could include a handwritten birthday note on ORD-51009. Email: vip.alex@example.com',
    aiDraft:
      'Thank you for your order ORD-51009. Unfortunately we do not offer custom handwritten notes.',
    humanFinal:
      'Happy birthday! Because you have been with us since 2021, I asked our fulfillment lead to tuck a handwritten birthday card into ORD-51009 as a one-time thank you.',
    sourceDomain: 'mail.google.com',
    sourceUrl: 'https://mail.google.com/mail/u/0/#inbox/vip-birthday',
    settings,
    forcePin: true,
    capturedBy: 'Jordan (SaaS Pod)',
    captureSource: 'pasted_draft',
  });

  if (oneOffCapture) {
    oneOffCapture.status = 'one_off';
    oneOffCapture.tags = ['wrong_tone'];
    oneOffCapture.qaNote =
      'One-off VIP birthday courtesy tone call. Excluded from compiled rules to avoid overfitting.';
    await saveCapture(oneOffCapture);
    oneOffCaptures = 1;
  }

  return {
    totalCaptures: approvedCases + pendingCaptures + oneOffCaptures,
    pendingCaptures,
    approvedCases,
    staleCases,
    oneOffCaptures,
    datasetId,
  };
}
