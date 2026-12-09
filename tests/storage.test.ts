import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildCapturedDiff } from '../src/core/capturePipeline';
import {
  approveCaptureToDataset,
  bumpDatasetVersion,
  clearAllWorkspaceData,
  closeStorageConnection,
  createDefaultSettings,
  exportWorkspaceJson,
  getCapture,
  getSettings,
  importWorkspaceJson,
  listCaptures,
  listDatasets,
  listEvalRuns,
  saveCapture,
  saveEvalRun,
  saveSettings,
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
      aiDraft: 'Sorry, all sales are final after 14 days for ORD-88421.',
      humanFinal:
        'Hi sarah.chen@example.com, per our 30-day return policy, I initiated a full refund for ORD-88421.',
      sourceDomain: 'localhost',
      sourceUrl: 'http://localhost:4173/demo.html',
      settings: createDefaultSettings(),
    });

    expect(captured).not.toBeNull();
    await saveCapture(captured!);

    const fetched = await getCapture(captured!.id);
    expect(fetched?.aiDraft).not.toContain('ORD-88421');
    expect(fetched?.humanFinal).not.toContain('sarah.chen@example.com');

    const { dataset } = await approveCaptureToDataset(captured!.id, {
      newDatasetName: 'Support Refunds',
      tags: ['wrong_policy'],
      qaNote: '30-day policy applies.',
    });

    expect(dataset.version).toBe('v1.0');
    expect(dataset.cases).toHaveLength(1);
    expect(dataset.cases[0].rubric.mustContain.length).toBeGreaterThan(0);

    const v11 = await bumpDatasetVersion(dataset.id);
    expect(v11.version).toBe('v1.1');
    expect(v11.cases).toHaveLength(1);

    const evalRun = await runEvalSuite(v11, { mode: 'offline_rubric' });
    await saveEvalRun(evalRun);

    const exportedJson = await exportWorkspaceJson();

    // Wipe database completely
    await clearAllWorkspaceData();
    expect(await listCaptures()).toHaveLength(0);
    expect(await listDatasets()).toHaveLength(0);
    expect(await listEvalRuns()).toHaveLength(0);

    // Import and verify full round-trip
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
});
