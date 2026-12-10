import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DiffViewer } from '../src/shared/DiffViewer';

describe('DiffViewer Inline / Side-by-Side modes', () => {
  const sampleHunks = [
    { value: 'Hi Priya, ' },
    { value: 'your package arrives tomorrow.', removed: true },
    { value: 'we dispatched a free overnight replacement.', added: true },
  ];

  it('defaults to Side-by-Side view when changeRatio > 0.65 and toggles to Inline', () => {
    render(<DiffViewer hunks={sampleHunks} changeRatio={0.84} captureId="cap_heavy" />);

    expect(screen.getByText('AI Draft (Before)')).toBeInTheDocument();
    expect(screen.getByText('Human Final Sent (After)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Inline/i }));
    expect(screen.queryByText('AI Draft (Before)')).not.toBeInTheDocument();
    expect(screen.getByText('Inline word-level diff')).toBeInTheDocument();
  });

  it('defaults to Inline view when changeRatio <= 0.65 and toggles to Side-by-Side', () => {
    render(<DiffViewer hunks={sampleHunks} changeRatio={0.32} captureId="cap_light" />);

    expect(screen.queryByText('AI Draft (Before)')).not.toBeInTheDocument();
    expect(screen.getByText('Inline word-level diff')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Side-by-Side/i }));
    expect(screen.getByText('AI Draft (Before)')).toBeInTheDocument();
    expect(screen.getByText('Human Final Sent (After)')).toBeInTheDocument();
  });
});
