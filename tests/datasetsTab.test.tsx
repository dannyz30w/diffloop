import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllWorkspaceData,
  closeStorageConnection,
  createDataset,
  listDatasets,
} from '../src/core/storage';
import type { EvalDataset } from '../src/core/types';
import { DatasetsTab } from '../src/dashboard/DatasetsTab';

function DatasetsTabHarness({ initial }: { initial: EvalDataset[] }) {
  const [datasets, setDatasets] = useState<EvalDataset[]>(initial);

  async function refresh(): Promise<void> {
    setDatasets(await listDatasets());
  }

  return <DatasetsTab datasets={datasets} captures={[]} onRefresh={refresh} />;
}

describe('DatasetsTab selection & delete confirmation', () => {
  beforeEach(async () => {
    await clearAllWorkspaceData();
  });

  afterEach(async () => {
    await closeStorageConnection();
  });

  it('selects newly created dataset after refresh and requires two-step confirmation before deleting it', async () => {
    const existing = await createDataset('Existing Suite', 'v1.0');
    render(<DatasetsTabHarness initial={[existing]} />);

    const select = screen.getByRole('combobox', { name: 'Select test set' }) as HTMLSelectElement;
    expect(select.value).toBe(existing.id);

    // Developer & CI Exports stay tucked away by default and expand cleanly in 1 click
    expect(
      screen.queryByRole('combobox', { name: 'DPO ungrounded lookup handling' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Developer & CI Exports/i }));

    const dpoModeSelect = screen.getByRole('combobox', {
      name: 'DPO ungrounded lookup handling',
    }) as HTMLSelectElement;
    expect(dpoModeSelect.value).toBe('skip');
    fireEvent.change(dpoModeSelect, { target: { value: 'ask_for_info' } });
    expect(dpoModeSelect.value).toBe('ask_for_info');

    const input = screen.getByPlaceholderText('New dataset name...');
    fireEvent.change(input, { target: { value: 'Temp Suite' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(async () => {
      const all = await listDatasets();
      const created = all.find((d) => d.name === 'Temp Suite');
      expect(created).toBeDefined();
      expect(
        (screen.getByRole('combobox', { name: 'Select test set' }) as HTMLSelectElement).value,
      ).toBe(created!.id);
    });

    // Clicking delete icon opens confirmation without immediately deleting Temp Suite
    fireEvent.click(screen.getByTitle('Delete dataset'));
    expect(screen.getByText('Delete dataset?')).toBeInTheDocument();
    expect((await listDatasets()).some((d) => d.name === 'Temp Suite')).toBe(true);

    // Confirm deletes Temp Suite while leaving Existing Suite intact
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(async () => {
      const remaining = await listDatasets();
      expect(remaining.map((d) => d.name)).toEqual(['Existing Suite']);
    });
  });
});
