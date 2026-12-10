/**
 * ShortcutHelpDialog — the `?` overlay (TFG-36).
 *
 * The list must describe shortcuts that actually exist; this test pins the
 * three groups and a representative row from each.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ShortcutHelpDialog } from './shortcut-help-dialog';

describe('ShortcutHelpDialog', () => {
  it('lists the shortcut groups by context', () => {
    render(<ShortcutHelpDialog open onOpenChange={vi.fn()} />);

    expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'General' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Navigation' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Task detail' })).toBeInTheDocument();

    expect(screen.getAllByText('Open command palette')).toHaveLength(2);
    expect(screen.getByText('Go to boards')).toBeInTheDocument();
    expect(screen.getByText('Toggle board / list view')).toBeInTheDocument();
    expect(screen.getByText('Subscribe / unsubscribe')).toBeInTheDocument();
    expect(screen.getByText('Mark as blocked by…')).toBeInTheDocument();
  });

  it('does not render while closed', () => {
    render(<ShortcutHelpDialog open={false} onOpenChange={vi.fn()} />);

    expect(screen.queryByText('Keyboard shortcuts')).not.toBeInTheDocument();
  });
});
