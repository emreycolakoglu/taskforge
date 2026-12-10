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

  it('shows Ctrl+K on Windows instead of ⌘K', () => {
    withPlatform('Win32', () => {
      render(<ShortcutHelpDialog open onOpenChange={vi.fn()} />);

      expect(screen.getByText('Ctrl')).toBeInTheDocument();
      expect(screen.queryByText('⌘')).not.toBeInTheDocument();
    });
  });

  it('shows ⌘K on Apple hardware', () => {
    withPlatform('MacIntel', () => {
      render(<ShortcutHelpDialog open onOpenChange={vi.fn()} />);

      expect(screen.getByText('⌘')).toBeInTheDocument();
      expect(screen.queryByText('Ctrl')).not.toBeInTheDocument();
    });
  });
});

function withPlatform(platform: string, run: () => void) {
  const own = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
  Object.defineProperty(window.navigator, 'platform', { configurable: true, value: platform });
  try {
    run();
  } finally {
    if (own) Object.defineProperty(window.navigator, 'platform', own);
    else delete (window.navigator as { platform?: string }).platform;
  }
}
