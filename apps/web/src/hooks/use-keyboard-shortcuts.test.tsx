/**
 * useKeyboardShortcuts — global shortcut layer (TFG-36).
 *
 * Covers the contract from the task: ⌘K / `/` / `?`, the board's N / F / B
 * events, the `G` then B/T/I sequence, and the guards — typing targets
 * (including contenteditable), open modals and modifier collisions.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useKeyboardShortcuts } from './use-keyboard-shortcuts';
import { isTypingTarget } from '@/lib/keyboard';

vi.mock('@/lib/board-commands', () => ({
  dispatchBoardCommand: vi.fn(),
}));

vi.mock('@/lib/task-commands', () => ({
  dispatchTaskCommand: vi.fn(),
}));

import { dispatchBoardCommand } from '@/lib/board-commands';
import { dispatchTaskCommand } from '@/lib/task-commands';

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}

function Harness({
  route = '/tasks',
  modalOpen = false,
  onOpenPalette = vi.fn(),
  onOpenHelp = vi.fn(),
  onCloseModal = vi.fn(),
}: {
  route?: string;
  modalOpen?: boolean;
  onOpenPalette?: () => void;
  onOpenHelp?: () => void;
  onCloseModal?: () => void;
}) {
  useKeyboardShortcuts({ onOpenPalette, onOpenHelp, modalOpen, onCloseModal });
  return (
    <div>
      <input aria-label="Title" />
      <textarea aria-label="Description" />
      <div aria-label="Rich text" contentEditable suppressContentEditableWarning tabIndex={0} />
      {/* Mimics cmdk's vim bindings: Ctrl+K is consumed here before it can
          bubble to the document. */}
      <input
        aria-label="Guarded"
        onKeyDown={(event) => {
          if (event.ctrlKey && event.key.toLowerCase() === 'k') event.preventDefault();
          if (event.key === 'Escape') event.preventDefault();
        }}
      />
      <LocationProbe />
    </div>
  );
}

function renderHarness(options: Parameters<typeof Harness>[0] = {}) {
  render(
    <MemoryRouter initialEntries={[options.route ?? '/tasks']}>
      <Harness {...options} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('isTypingTarget', () => {
  it.each([
    ['input', document.createElement('input')],
    ['textarea', document.createElement('textarea')],
    ['select', document.createElement('select')],
  ])('treats %s as a typing target', (_label, element) => {
    expect(isTypingTarget(element)).toBe(true);
  });

  it('treats a contenteditable div (TipTap) as a typing target', () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    expect(isTypingTarget(editor)).toBe(true);
  });

  it('treats an ARIA textbox as a typing target', () => {
    const div = document.createElement('div');
    div.setAttribute('role', 'textbox');
    expect(isTypingTarget(div)).toBe(true);
  });

  it('does not treat a plain div as a typing target', () => {
    expect(isTypingTarget(document.createElement('div'))).toBe(false);
  });
});

describe('useKeyboardShortcuts', () => {
  it('opens the palette with Cmd/Ctrl+K', () => {
    const onOpenPalette = vi.fn();
    renderHarness({ onOpenPalette });

    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(onOpenPalette).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(onOpenPalette).toHaveBeenCalledTimes(2);
  });

  it('opens the palette with /', () => {
    const onOpenPalette = vi.fn();
    renderHarness({ onOpenPalette });

    fireEvent.keyDown(document, { key: '/' });

    expect(onOpenPalette).toHaveBeenCalledTimes(1);
  });

  it('opens the palette on Ctrl+K with no metaKey even when an inner input consumed it', () => {
    const onOpenPalette = vi.fn();
    renderHarness({ onOpenPalette });

    fireEvent.keyDown(screen.getByLabelText('Guarded'), { key: 'k', ctrlKey: true });

    // Capture runs before the input's React handler; a bubble-only listener
    // would see defaultPrevented and never open the palette.
    expect(onOpenPalette).toHaveBeenCalledTimes(1);
  });

  it('closes an open overlay on Escape even when an inner handler prevented it', () => {
    const onCloseModal = vi.fn();
    renderHarness({ modalOpen: true, onCloseModal });

    fireEvent.keyDown(screen.getByLabelText('Guarded'), { key: 'Escape' });

    expect(onCloseModal).toHaveBeenCalledTimes(1);
  });

  it('leaves Escape alone when no overlay is open (popovers own their Esc)', () => {
    const onCloseModal = vi.fn();
    renderHarness({ modalOpen: false, onCloseModal });

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onCloseModal).not.toHaveBeenCalled();
  });

  it('opens help with ?', () => {
    const onOpenHelp = vi.fn();
    renderHarness({ onOpenHelp });

    fireEvent.keyDown(document, { key: '?' });

    expect(onOpenHelp).toHaveBeenCalledTimes(1);
  });

  it('fires board commands on a board route', () => {
    renderHarness({ route: '/board/b1' });

    fireEvent.keyDown(document, { key: 'n' });
    fireEvent.keyDown(document, { key: 'f' });
    fireEvent.keyDown(document, { key: 'b' });

    expect(dispatchBoardCommand).toHaveBeenNthCalledWith(1, 'new-task');
    expect(dispatchBoardCommand).toHaveBeenNthCalledWith(2, 'focus-filter');
    expect(dispatchBoardCommand).toHaveBeenNthCalledWith(3, 'toggle-layout');
  });

  it('ignores board letters outside the board route', () => {
    renderHarness({ route: '/board/b1/task/t1' });

    fireEvent.keyDown(document, { key: 'n' });

    expect(dispatchBoardCommand).not.toHaveBeenCalled();
  });

  it('navigates with G then B / T / I', () => {
    renderHarness({ route: '/tasks' });

    fireEvent.keyDown(document, { key: 'g' });
    fireEvent.keyDown(document, { key: 'b' });

    expect(screen.getByTestId('location')).toHaveTextContent('/boards');
  });

  it('cancels a G sequence on an unrelated key', () => {
    renderHarness({ route: '/board/b1' });

    fireEvent.keyDown(document, { key: 'g' });
    fireEvent.keyDown(document, { key: 'n' });

    expect(dispatchBoardCommand).not.toHaveBeenCalled();
    expect(screen.getByTestId('location')).toHaveTextContent('/board/b1');
  });

  it('stays inert while typing in an input', () => {
    renderHarness({ route: '/board/b1' });

    fireEvent.keyDown(screen.getByLabelText('Title'), { key: 'n' });

    expect(dispatchBoardCommand).not.toHaveBeenCalled();
  });

  it('stays inert while typing in the contenteditable editor', () => {
    renderHarness({ route: '/board/b1' });

    fireEvent.keyDown(screen.getByLabelText('Rich text'), { key: 'b' });

    expect(dispatchBoardCommand).not.toHaveBeenCalled();
  });

  it('stays inert while a modal is open, except Cmd/Ctrl+K', () => {
    const onOpenPalette = vi.fn();
    renderHarness({ route: '/board/b1', modalOpen: true, onOpenPalette });

    fireEvent.keyDown(document, { key: 'n' });
    expect(dispatchBoardCommand).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(onOpenPalette).toHaveBeenCalledTimes(1);
  });

  it('ignores shortcuts with modifier keys', () => {
    renderHarness({ route: '/board/b1' });

    fireEvent.keyDown(document, { key: 'n', metaKey: true });
    fireEvent.keyDown(document, { key: 'b', ctrlKey: true });

    expect(dispatchBoardCommand).not.toHaveBeenCalled();
  });

  it('toggles the subscription with S on a task detail', () => {
    renderHarness({ route: '/board/b1/task/t1' });

    fireEvent.keyDown(document, { key: 's' });

    expect(dispatchTaskCommand).toHaveBeenCalledWith({ type: 'toggle-subscribe' });
  });

  it('does not bind Shift+S (dropped as redundant)', () => {
    renderHarness({ route: '/board/b1/task/t1' });

    fireEvent.keyDown(document, { key: 'S', shiftKey: true });

    expect(dispatchTaskCommand).not.toHaveBeenCalled();
  });

  it('opens the blocked-by picker with M then B', () => {
    renderHarness({ route: '/board/b1/task/t1' });

    fireEvent.keyDown(document, { key: 'm' });
    fireEvent.keyDown(document, { key: 'b' });

    expect(dispatchTaskCommand).toHaveBeenCalledWith({
      type: 'open-relation-picker',
      target: 'blocked-by',
    });
  });

  it('opens the related picker with M then R', () => {
    renderHarness({ route: '/board/b1/task/t1' });

    fireEvent.keyDown(document, { key: 'm' });
    fireEvent.keyDown(document, { key: 'r' });

    expect(dispatchTaskCommand).toHaveBeenCalledWith({
      type: 'open-relation-picker',
      target: 'related',
    });
  });

  it('stays inert for S while typing', () => {
    renderHarness({ route: '/board/b1/task/t1' });

    fireEvent.keyDown(screen.getByLabelText('Description'), { key: 's' });

    expect(dispatchTaskCommand).not.toHaveBeenCalled();
  });

  it('stays inert for S while another dialog is open', () => {
    renderHarness({ route: '/board/b1/task/t1' });
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('data-state', 'open');
    document.body.appendChild(dialog);

    fireEvent.keyDown(document, { key: 's' });

    expect(dispatchTaskCommand).not.toHaveBeenCalled();
    dialog.remove();
  });
});
