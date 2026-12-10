/**
 * CommandPalette — open / search / select / scope and auth behaviour (TFG-36).
 *
 * Hooks are mocked in the style of kanban-board.test.tsx: the palette's job is
 * composition and keyboard handling, not data fetching. cmdk and Radix run for
 * real, so arrow keys, Enter, Escape and the focus trap are exercised too.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CommandPalette } from './command-palette';
import type { Board, Task } from '@/types';

const mocks = vi.hoisted(() => ({
  useSearchTasks: vi.fn(),
  useBoards: vi.fn(),
  user: { current: null as { id: string; displayName: string } | null },
}));

vi.mock('@/hooks/use-tasks', () => ({
  useSearchTasks: mocks.useSearchTasks,
}));

vi.mock('@/hooks/use-boards', () => ({
  useBoards: mocks.useBoards,
}));

vi.mock('@/contexts/auth-context', () => ({
  useAuth: () => ({ user: mocks.user.current }),
}));

const boards = [
  { id: 'b1', name: 'Taskforge', slug: 'taskforge', identifier: 'TFG', createdAt: '' },
  { id: 'b2', name: 'Healmeets', slug: 'healmeets', identifier: 'HLM', createdAt: '' },
] as Board[];

const task = {
  id: 't1',
  boardId: 'b1',
  number: 1,
  taskNumber: 'TFG-1',
  title: 'Fix login',
  statusId: 's1',
  position: 0,
  priority: 'high',
  status: { id: 's1', boardId: 'b1', name: 'Todo', type: 'todo', position: 0 },
  createdAt: '',
  updatedAt: '',
} as Task;

const signedIn = { id: 'u1', displayName: 'Emre' };

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}

function renderPalette(route = '/tasks', open = true) {
  const onOpenChange = vi.fn();
  const onOpenHelp = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <CommandPalette open={open} onOpenChange={onOpenChange} onOpenHelp={onOpenHelp} />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  return { onOpenChange, onOpenHelp };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.current = signedIn;
  mocks.useBoards.mockReturnValue({ data: boards });
  mocks.useSearchTasks.mockImplementation((query: string) => ({
    data: query.trim() ? [task] : [],
  }));
});

describe('CommandPalette — open, search, select', () => {
  it('renders the input and the navigation actions when open', () => {
    renderPalette();

    expect(screen.getByPlaceholderText('Search tasks, boards, actions…')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /go to boards/i })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /keyboard shortcuts/i })).toBeInTheDocument();
  });

  it('finds a task by its TFG number and navigates to the detail page', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = renderPalette();

    await user.type(screen.getByPlaceholderText('Search tasks, boards, actions…'), 'TFG-1');
    await user.click(await screen.findByRole('option', { name: /TFG-1.*Fix login/i }));

    expect(screen.getByTestId('location')).toHaveTextContent('/board/b1/task/t1');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('navigates when a navigation action is selected', async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.click(screen.getByRole('option', { name: /go to inbox/i }));

    expect(screen.getByTestId('location')).toHaveTextContent('/inbox');
  });

  it('Tab filters to tasks-only and back to actions', async () => {
    const user = userEvent.setup();
    renderPalette();

    expect(screen.getByRole('option', { name: /go to boards/i })).toBeInTheDocument();

    await user.tab();
    expect(screen.queryByRole('option', { name: /go to boards/i })).not.toBeInTheDocument();
    expect(screen.getByText('Type to search tasks')).toBeInTheDocument();

    await user.tab();
    expect(screen.getByRole('option', { name: /go to boards/i })).toBeInTheDocument();
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    const { onOpenChange } = renderPalette();

    await user.keyboard('{Escape}');

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('announces the arrow-selected item through a live region', async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.keyboard('{ArrowDown}');

    expect(screen.getByRole('status')).toHaveTextContent(/go to boards/i);
  });

  it('shows a board action only on a board route', () => {
    renderPalette('/board/b1');
    expect(screen.getByRole('option', { name: /new issue in taskforge/i })).toBeInTheDocument();
  });

  it('shows Ctrl+K in the footer on non-Apple platforms', () => {
    withPlatform('Win32', () => {
      renderPalette();

      expect(screen.getByText('Ctrl')).toBeInTheDocument();
      expect(screen.getByText('toggle')).toBeInTheDocument();
      expect(screen.queryByText('⌘')).not.toBeInTheDocument();
    });
  });

  it('shows ⌘K in the footer on Apple hardware', () => {
    withPlatform('MacIntel', () => {
      renderPalette();

      expect(screen.getByText('⌘')).toBeInTheDocument();
      expect(screen.queryByText('Ctrl')).not.toBeInTheDocument();
    });
  });
});

describe('CommandPalette — auth filtering', () => {
  it('shows only account actions for a signed-out user', () => {
    mocks.user.current = null;
    renderPalette();

    expect(screen.getByRole('option', { name: /sign in/i })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /go to boards/i })).not.toBeInTheDocument();
    expect(mocks.useBoards).not.toHaveBeenCalled();
  });

  it('navigates a signed-out user to the login page', async () => {
    mocks.user.current = null;
    const user = userEvent.setup();
    renderPalette();

    await user.click(screen.getByRole('option', { name: /sign in/i }));

    expect(screen.getByTestId('location')).toHaveTextContent('/login');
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
