import { computeDiff, shouldCapture } from './diffEngine';
import { createId } from './defaults';
import { computeDiffSignatureHash, ENGINE_PIN_HASH } from './determinism';
import { createPiiRedactorSession, mergeRedactionReports } from './piiRedactor';
import type { CapturedDiff, CaptureSource, WorkspaceSettings } from './types';

export interface BuildCaptureInput {
  customerContext: string;
  aiDraft: string;
  humanFinal: string;
  sourceDomain: string;
  sourceUrl: string;
  settings: Pick<
    WorkspaceSettings,
    'minChangeRatio' | 'piiToggles' | 'customRedactionTerms'
  >;
  forcePin?: boolean;
  capturedBy?: string;
  captureSource?: CaptureSource;
}

export function redactUrl(rawUrl: string, session = createPiiRedactorSession()): string {
  try {
    const parsed = new URL(rawUrl);
    const { redactedText } = session.redact(`${parsed.origin}${parsed.pathname}`);
    return redactedText;
  } catch {
    return session.redact(rawUrl).redactedText;
  }
}

export function buildCapturedDiff(input: BuildCaptureInput): CapturedDiff | null {
  if (!input.humanFinal.trim()) {
    return null;
  }

  const session = createPiiRedactorSession(
    input.settings.customRedactionTerms,
    input.settings.piiToggles,
  );

  const ctxRes = session.redact(input.customerContext);
  const aiRes = session.redact(input.aiDraft);
  const humanRes = session.redact(input.humanFinal);
  const urlRedacted = redactUrl(input.sourceUrl, session);

  if (
    !shouldCapture(
      aiRes.redactedText,
      humanRes.redactedText,
      input.settings.minChangeRatio,
      Boolean(input.forcePin),
    )
  ) {
    return null;
  }

  const { diffHunks, changeRatio } = computeDiff(aiRes.redactedText, humanRes.redactedText);
  const redactionReport = mergeRedactionReports([
    ctxRes.report,
    aiRes.report,
    humanRes.report,
  ]);

  return {
    id: createId('cap'),
    createdAt: new Date().toISOString(),
    sourceDomain: input.sourceDomain,
    sourceUrlRedacted: urlRedacted,
    customerContext: ctxRes.redactedText,
    aiDraft: aiRes.redactedText,
    humanFinal: humanRes.redactedText,
    diffHunks,
    changeRatio,
    redactionReport,
    status: 'pending',
    tags: [],
    capturedBy: input.capturedBy?.trim() || undefined,
    captureSource: input.captureSource,
    enginePinHash: ENGINE_PIN_HASH,
    diffHash: computeDiffSignatureHash(aiRes.redactedText, humanRes.redactedText, diffHunks),
  };
}
