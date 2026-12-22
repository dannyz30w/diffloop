import { DEMO_TICKETS } from '../demo/tickets';
import { buildCapturedDiff } from './capturePipeline';
import { runEvalSuite } from './evalRunner';
import {
  approveCaptureToDataset,
  getSettings,
  saveCapture,
  saveEvalRun,
} from './storage';
import type { CaptureSource, ErrorTag } from './types';

export interface SeedSampleWorkspaceResult {
  totalCaptures: number;
  pendingCaptures: number;
  approvedCases: number;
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
    domain: 'acme.zendesk.com',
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

  return {
    totalCaptures: approvedCases + pendingCaptures,
    pendingCaptures,
    approvedCases,
    datasetId,
  };
}
