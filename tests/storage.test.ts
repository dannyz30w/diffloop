import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildCapturedDiff } from '../src/core/capturePipeline';
import { replayStoredDraftsDeterminismCheck } from '../src/core/determinism';
import { seedSampleWorkspace } from '../src/core/sampleWorkspace';
import {
  approveCaptureToDataset,
  bumpDatasetVersion,
  clearAllWorkspaceData,
  clearCaseOverrideLog,
  closeStorageConnection,
  createDefaultSettings,
  deriveRubricFromCapture,
  detectCandidateNamesInCapture,
  exportWorkspaceJson,
  getCapture,
  getSettings,
  importWorkspaceJson,
  keepCaseInDataset,
  listCaptures,
  listDatasets,
  listEvalRuns,
  manualScrubCaptureTerm,
  markCaptureAsOneOff,
  mergeIncomingCaptures,
  pruneStaleCasesFromDataset,
  recordRuleMatchActivity,
  removeCaseFromDataset,
  saveCapture,
  saveDataset,
  saveEvalRun,
  saveSettings,
  updateCaseRule,
} from '../src/core/storage';
import { runEvalSuite } from '../src/core/evalRunner';

describe('storage (IndexedDB via fake-indexeddb)', () => {
  beforeEach(async () => {
    await clearAllWorkspaceData();
  });

  afterEach(async () => {
    await closeStorageConnection();
  });

  it('performs CRUD, approves capture into dataset, versions datasets, and round-trips export -> wipe -> import', async () => {
    const settings = await getSettings();
    expect(settings.captureEnabled).toBe(true);
    await saveSettings({ customRedactionTerms: ['AcmeInternal'] });

    const updatedSettings = await getSettings();
    expect(updatedSettings.customRedactionTerms).toEqual(['AcmeInternal']);

    const captured = buildCapturedDiff({
      customerContext: 'Order ORD-88421 from sarah.chen@example.com (AcmeInternal).',
      aiDraft: 'Hi Sarah, sorry, all sales are final after 14 days for ORD-88421.',
      humanFinal:
        'Hi Sarah, thanks for reaching out! Per our 30-day return policy, I initiated a full refund for ORD-88421 in 3-5 business days.',
      sourceDomain: 'localhost',
      sourceUrl: 'http://localhost:4173/demo.html',
      settings: createDefaultSettings(),
    });

    expect(captured).not.toBeNull();
    await saveCapture(captured!);

    // Verify smart rubric derivation extracts policy terms and skips greeting noise ("Hi Sarah")
    const derived = deriveRubricFromCapture(captured!);
    expect(derived.mustContain.some((p) => p.toLowerCase().includes('30-day'))).toBe(true);
    expect(derived.mustContain.some((p) => p.toLowerCase().includes('hi sarah'))).toBe(false);
    expect(derived.mustNotContain.some((p) => p.toLowerCase().includes('14 days'))).toBe(true);
    expect(derived.minNgramSimilarity).toBeUndefined();

    const fetched = await getCapture(captured!.id);
    expect(fetched?.aiDraft).not.toContain('ORD-88421');

    const { dataset } = await approveCaptureToDataset(captured!.id, {
      newDatasetName: 'Support Refunds',
      tags: ['wrong_policy'],
      qaNote: '30-day policy applies.',
    });

    expect(dataset.version).toBe('v1.0');
    expect(dataset.cases).toHaveLength(1);

    const v11 = await bumpDatasetVersion(dataset.id);
    expect(v11.version).toBe('v1.1');
    expect(v11.cases).toHaveLength(1);

    const evalRun = await runEvalSuite(v11, { mode: 'offline_rubric' });
    await saveEvalRun(evalRun);

    const exportedJson = await exportWorkspaceJson();

    await clearAllWorkspaceData();
    expect(await listCaptures()).toHaveLength(0);
    expect(await listDatasets()).toHaveLength(0);
    expect(await listEvalRuns()).toHaveLength(0);

    await importWorkspaceJson(exportedJson);

    const restoredCaptures = await listCaptures();
    const restoredDatasets = await listDatasets();
    const restoredRuns = await listEvalRuns();
    const restoredSettings = await getSettings();

    expect(restoredCaptures).toHaveLength(1);
    expect(restoredCaptures[0].status).toBe('approved');
    expect(restoredDatasets).toHaveLength(2);
    expect(restoredRuns).toHaveLength(1);
    expect(restoredSettings.customRedactionTerms).toEqual(['AcmeInternal']);
  });

  it('strips BYOK API keys from exports by default and supports non-destructive team merge imports', async () => {
    await saveSettings({
      minChangeRatio: 0,
      customRedactionTerms: ['LeadSecretTerm'],
      byokKeys: {
        ...createDefaultSettings().byokKeys,
        openaiApiKey: 'sk-live-super-secret-key',
        anthropicApiKey: 'sk-ant-secret',
        geminiApiKey: 'AIza-secret',
      },
    });

    // Save 1 local QA lead capture
    const leadCapture = buildCapturedDiff({
      customerContext: 'Ticket ORD-10001',
      aiDraft: 'All sales are final after 14 days.',
      humanFinal: 'Per our 30-day policy, your full refund is processed.',
      sourceDomain: 'zendesk.com',
      sourceUrl: 'https://acme.zendesk.com/agent/tickets/1',
      settings: await getSettings(),
    })!;
    await saveCapture(leadCapture);
    await approveCaptureToDataset(leadCapture.id, {
      newDatasetName: 'Core QA Suite',
      tags: ['wrong_policy'],
    });

    // Verify default export strips all 3 secret API keys
    const safeExport = await exportWorkspaceJson();
    expect(safeExport).not.toContain('sk-live-super-secret-key');
    expect(safeExport).not.toContain('sk-ant-secret');
    expect(safeExport).not.toContain('AIza-secret');
    const parsedExport = JSON.parse(safeExport);
    expect(parsedExport.settings.minChangeRatio).toBe(0);
    expect(parsedExport.settings.byokKeys.openaiApiKey).toBe('');

    // Simulate a teammate's exported JSON containing 1 new capture + 1 overlapping pending capture
    const teammateCapture = buildCapturedDiff({
      customerContext: 'Duplicate billing on INV-90214',
      aiDraft: 'Contact your bank directly to dispute.',
      humanFinal: 'I issued an immediate reversal of $149 (2-4 business days).',
      sourceDomain: 'mail.google.com',
      sourceUrl: 'https://mail.google.com/mail/u/0',
      settings: createDefaultSettings(),
    })!;

    const teammatePayload = JSON.stringify({
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      captures: [
        teammateCapture,
        { ...leadCapture, status: 'pending' }, // must NOT downgrade already-approved leadCapture
      ],
      datasets: [],
      evalRuns: [],
      settings: {
        ...createDefaultSettings(),
        customRedactionTerms: ['RepCustomTerm'],
      },
    });

    const mergeRes = await importWorkspaceJson(teammatePayload, { mode: 'merge' });
    expect(mergeRes.summary.mode).toBe('merge');
    expect(mergeRes.summary.addedCaptures).toBe(1);
    expect(mergeRes.summary.totalCaptures).toBe(2);

    // Local approved capture, dataset, and secret BYOK keys must remain intact!
    const allCaptures = await listCaptures();
    expect(allCaptures).toHaveLength(2);
    expect(allCaptures.find((c) => c.id === leadCapture.id)?.status).toBe('approved');
    expect(await listDatasets()).toHaveLength(1);

    const postMergeSettings = await getSettings();
    expect(postMergeSettings.byokKeys.openaiApiKey).toBe('sk-live-super-secret-key');
    expect(postMergeSettings.customRedactionTerms).toEqual(
      expect.arrayContaining(['LeadSecretTerm', 'RepCustomTerm']),
    );
  });

  it('supports manual unstructured PII scrubbing, single-case dataset removal, and 1-click sample seeding', async () => {
    const seeded = await seedSampleWorkspace();
    expect(seeded.totalCaptures).toBe(7);
    expect(seeded.pendingCaptures).toBe(2);
    expect(seeded.approvedCases).toBe(4);
    expect(seeded.staleCases).toBe(1);
    expect(seeded.oneOffCaptures).toBe(1);

    const pending = await listCaptures('pending');
    const priyaCap = pending.find((c) => c.aiDraft.includes('Priya'))!;
    expect(priyaCap).toBeDefined();
    expect(detectCandidateNamesInCapture(priyaCap)).toContain('Priya');

    const scrubbed = await manualScrubCaptureTerm(priyaCap.id, 'Priya', 'NAME', true);
    expect(scrubbed.aiDraft).toContain('[NAME_1]');
    expect(scrubbed.humanFinal).toContain('[NAME_1]');
    expect(scrubbed.aiDraft).not.toContain('Priya');
    expect((await getSettings()).customRedactionTerms).toContain('Priya');

    // Unmatched manual scrub term must leave totalRedacted unchanged so UI can warn accurately
    const noMatch = await manualScrubCaptureTerm(priyaCap.id, 'NonExistentNameXYZ', 'NAME', false);
    expect(noMatch.redactionReport.totalRedacted).toBe(scrubbed.redactionReport.totalRedacted);

    const datasets = await listDatasets();
    expect(datasets[0].cases).toHaveLength(4);

    // Verify no filler words ("updated", "Unfortunately", "after") leaked into Case #1 rubric
    const refundCase = datasets[0].cases[0];
    expect(refundCase.rubric.mustContain).toContain('30-day');
    expect(refundCase.rubric.mustContain).toContain('full refund');
    expect(refundCase.rubric.mustContain).not.toContain('updated');
    expect(refundCase.rubric.mustNotContain).not.toContain('Unfortunately');
    expect(refundCase.rubric.mustNotContain).not.toContain('after');

    // Manual scrub on an ALREADY-APPROVED capture must propagate into existing dataset cases
    // and collapse internal whitespace when stripping a mid-phrase name from rubric keywords
    expect(refundCase.expectedHumanOutput).toContain('Sarah');
    await saveDataset({
      ...datasets[0],
      cases: datasets[0].cases.map((c) =>
        c.id === refundCase.id
          ? {
              ...c,
              rubric: {
                ...c.rubric,
                mustContain: [...c.rubric.mustContain, 'ask Sarah directly'],
              },
            }
          : c,
      ),
    });
    await manualScrubCaptureTerm(refundCase.sourceCaptureId, 'Sarah', 'NAME', false);
    const refreshedDatasets = await listDatasets();
    const refreshedRefundCase = refreshedDatasets[0].cases.find((c) => c.id === refundCase.id)!;
    expect(refreshedRefundCase.expectedHumanOutput).toContain('[NAME_1]');
    expect(refreshedRefundCase.expectedHumanOutput).not.toContain('Sarah');
    expect(refreshedRefundCase.badAiOutput).not.toContain('Sarah');
    expect(refreshedRefundCase.rubric.mustContain).toContain('ask directly');
    expect(refreshedRefundCase.rubric.mustContain).not.toContain('ask  directly');

    const updatedDs = await removeCaseFromDataset(datasets[0].id, datasets[0].cases[0].id);
    expect(updatedDs.cases).toHaveLength(3);
  });

  it('strips Team Sync secrets from exports and merges incoming team captures idempotently', async () => {
    await saveSettings({
      teamSync: {
        ...createDefaultSettings().teamSync,
        mode: 'github',
        repLabel: 'Maya (DTC Pod)',
        webhookSecret: 'super-secret-hook',
        githubRepo: 'acme/diffloop-inbox',
        githubToken: 'github_pat_secret_123',
      },
    });

    const exported = await exportWorkspaceJson({ includeByokKeys: false });
    expect(exported).not.toContain('super-secret-hook');
    expect(exported).not.toContain('github_pat_secret_123');

    // Replace restore with stripped backup preserves local Team Sync credentials
    await importWorkspaceJson(exported, { mode: 'replace' });
    const restored = await getSettings();
    expect(restored.teamSync.webhookSecret).toBe('super-secret-hook');
    expect(restored.teamSync.githubToken).toBe('github_pat_secret_123');

    const c1 = buildCapturedDiff({
      customerContext: 'Order ORD-44551 question',
      aiDraft: 'No refunds after 14 days.',
      humanFinal: 'Happy to process a 30-day full refund for ORD-44551.',
      sourceDomain: 'brand.gorgias.com',
      sourceUrl: 'https://brand.gorgias.com/tickets/1',
      settings: restored,
      capturedBy: 'Maya (DTC Pod)',
      captureSource: 'pasted_draft',
    })!;

    const firstMerge = await mergeIncomingCaptures([c1]);
    expect(firstMerge.added).toBe(1);
    expect(firstMerge.total).toBe(1);

    const dupMerge = await mergeIncomingCaptures([c1]);
    expect(dupMerge.added).toBe(0);
    expect(dupMerge.total).toBe(1);
  });

  it('tracks rule match activity and prunes rules inactive for 30+ days', async () => {
    const seeded = await seedSampleWorkspace();
    const datasets = await listDatasets();
    const ds = datasets.find((d) => d.id === seeded.datasetId)!;
    expect(ds.cases).toHaveLength(4);
    expect(ds.cases[0].matchCount).toBe(1);
    expect(ds.cases[0].lastMatchedAt).toBeTruthy();

    // Mark case #1 as active again via recordRuleMatchActivity
    const refreshed = await recordRuleMatchActivity(ds.id, [ds.cases[0].id]);
    expect(refreshed?.cases[0].matchCount).toBe(2);

    // Sample workspace already includes 1 backdated 45-day-old seasonal rule (case #4)
    const pruned = await pruneStaleCasesFromDataset(ds.id, 30);
    expect(pruned.removedCount).toBe(1);
    expect(pruned.dataset.cases).toHaveLength(3);
    expect(pruned.dataset.cases.some((c) => c.id === ds.cases[3].id)).toBe(false);
    expect(pruned.dataset.cases.some((c) => c.id === ds.cases[0].id)).toBe(true);

    // Marking an already-approved capture as One-Off unlinks and removes its case from datasets
    const approvedCapId = pruned.dataset.cases[0].sourceCaptureId;
    const demoted = await markCaptureAsOneOff(approvedCapId, 'Rare VIP exception');
    expect(demoted.status).toBe('one_off');
    expect(demoted.datasetId).toBeUndefined();
    const afterDemote = (await listDatasets()).find((d) => d.id === ds.id)!;
    expect(afterDemote.cases).toHaveLength(2);
    expect(afterDemote.cases.some((c) => c.sourceCaptureId === approvedCapId)).toBe(false);
  });

  it('persists rule scopes on approval and lets QA leads Keep stale rules without faking lastMatchedAt', async () => {
    const seeded = await seedSampleWorkspace();
    const initialDs = (await listDatasets()).find((d) => d.id === seeded.datasetId)!;
    const staleCase = initialDs.cases[3];
    const originalLastMatched = staleCase.lastMatchedAt;
    const originalMatchCount = staleCase.matchCount;

    // Keeping the stale case records lastReviewedAt without deleting or faking firing history
    const keptDs = await keepCaseInDataset(initialDs.id, staleCase.id);
    const updatedStale = keptDs.cases.find((c) => c.id === staleCase.id)!;
    expect(updatedStale.lastReviewedAt).toBeTruthy();
    expect(updatedStale.lastMatchedAt).toBe(originalLastMatched);
    expect(updatedStale.matchCount).toBe(originalMatchCount);

    // Approving a capture with an explicit scope persists scope on both capture and EvalCase
    const pending = (await listCaptures('pending'))[0];
    const approved = await approveCaptureToDataset(pending.id, {
      datasetId: initialDs.id,
      tags: ['wrong_tone'],
      qaNote: 'Internal ops escalation tone',
      scope: 'internal_notes',
    });
    expect(approved.capture.scope).toBe('internal_notes');
    expect(approved.evalCase.scope).toBe('internal_notes');
  });

  it('bumps per-case ruleVersion on edits, logs conflict overrides for drift tracking, and passes CI replay on seeded sample workspace', async () => {
    const seeded = await seedSampleWorkspace();
    const ds = (await listDatasets()).find((d) => d.id === seeded.datasetId)!;

    // Seeded workspace passes CI Replay Gate cleanly (including backdated stale case ruleHash)
    const replay = replayStoredDraftsDeterminismCheck(ds);
    expect(replay.passed).toBe(true);
    expect(replay.failedCasesCount).toBe(0);

    const targetCase = ds.cases[0];
    expect(targetCase.ruleVersion).toBe(1);
    const v1Hash = targetCase.ruleHash;
    expect(v1Hash).toMatch(/^rule_[0-9a-f]{10}$/);

    // No-op update leaves ruleVersion at 1
    const unchangedDs = await updateCaseRule(ds.id, targetCase.id, {
      rubric: { mustContain: [...targetCase.rubric.mustContain] },
    });
    expect(unchangedDs.cases[0].ruleVersion).toBe(1);
    expect(unchangedDs.cases[0].ruleHash).toBe(v1Hash);

    // Real rubric edit increments ruleVersion to 2 and rotates ruleHash
    const editedDs = await updateCaseRule(ds.id, targetCase.id, {
      rubric: { mustContain: [...targetCase.rubric.mustContain, 'no restocking fee'] },
    });
    expect(editedDs.cases[0].ruleVersion).toBe(2);
    expect(editedDs.cases[0].ruleHash).not.toBe(v1Hash);

    // Explicit rule tier update persists and bumps ruleVersion to 3
    const tieredDs = await updateCaseRule(ds.id, targetCase.id, {
      tier: 'tone_voice',
    });
    expect(tieredDs.cases[0].tier).toBe('tone_voice');
    expect(tieredDs.cases[0].ruleVersion).toBe(3);

    // Approving a conflicting capture with overriddenRules appends an audit entry onto the overridden rule
    const pending = (await listCaptures('pending'))[0];
    const overriddenApproval = await approveCaptureToDataset(pending.id, {
      datasetId: ds.id,
      tags: ['wrong_policy'],
      scope: 'customer_replies',
      overrideReason: 'Temporary holiday exception',
      overriddenRules: [{ existingCaseId: targetCase.id, severity: 'blocking' }],
    });

    const overriddenTarget = overriddenApproval.dataset.cases.find((c) => c.id === targetCase.id)!;
    expect(overriddenTarget.overrideLog).toHaveLength(1);
    expect(overriddenTarget.overrideLog?.[0].severity).toBe('blocking');
    expect(overriddenTarget.overrideLog?.[0].reason).toBe('Temporary holiday exception');
    expect(overriddenTarget.overrideLog?.[0].overriddenByCaptureId).toBe(pending.id);

    // Clearing the override log after review resets drift tracking cleanly
    const clearedDs = await clearCaseOverrideLog(ds.id, targetCase.id);
    expect(clearedDs.cases.find((c) => c.id === targetCase.id)?.overrideLog).toHaveLength(0);
  });
});
