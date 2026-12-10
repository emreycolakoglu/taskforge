/**
 * AppCommandDeck — the palette opens with Ctrl+K (no Meta) and Escape closes
 * it (TFG-36 follow-up). The hook-level tests pin the capture-phase ownership;
 * this one drives the real deck + Radix dialog together.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppCommandDeck } from './app-command-deck';

vi.mock('@/contexts/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', displayName: 'Emre' } }),
}));

vi.mock('@/hooks/use-tasks', () => ({
  useSearchTasks: () => ({ data: [] }),
}));

vi.mock('@/hooks/use-boards', () => ({
  useBoards: () => ({ data: [] }),
}));

const PLACEHOLDER = 'Search tasks, boards, actions…';

function renderDeck() {
  render(
    <MemoryRouter>
      <AppCommandDeck />
    </MemoryRouter>,
  );
}

describe('AppCommandDeck — palette shortcut and Escape', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens on Ctrl+K with no metaKey and closes on Escape', async () => {
    renderDeck();

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(await screen.findByPlaceholderText(PLACEHOLDER)).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByPlaceholderText(PLACEHOLDER)).not.toBeInTheDocument();
    });
  });
});
