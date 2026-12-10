import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { dispatchBoardCommand } from '@/lib/board-commands';
import { isCoarsePointer, isTypingTarget } from '@/lib/keyboard';

interface KeyboardShortcutOptions {
  /** Opens (or, from the deck, toggles) the command palette. */
  onOpenPalette: () => void;
  /** Opens the `?` shortcut help overlay. */
  onOpenHelp: () => void;
  /** While a modal owns the screen, plain-key shortcuts stay inert. */
  modalOpen?: boolean;
}

const GO_TO_ROUTES: Record<string, string> = {
  b: '/boards',
  t: '/tasks',
  i: '/inbox',
};

const SEQUENCE_TIMEOUT_MS = 1500;

/**
 * App-wide keyboard shortcuts (TFG-36).
 *
 * Registered once by the command deck, above the routes:
 *   ⌘/Ctrl+K  toggle palette        /  open palette
 *   ?         shortcut help          G then B / T / I  go to boards / tasks / inbox
 *   N         new issue (board)     F  focus filters (board)   B  board/list (board)
 *
 * Guards, in order: modifier-only shortcuts, open modals, touch-first devices,
 * typing targets (input / textarea / select / contenteditable / ARIA textbox),
 * auto-repeat, and unhandled events. The `G` prefix is a two-key sequence with
 * a 1.5s window; any other key cancels it instead of firing.
 */
export function useKeyboardShortcuts({
  onOpenPalette,
  onOpenHelp,
  modalOpen = false,
}: KeyboardShortcutOptions): void {
  const navigate = useNavigate();
  const location = useLocation();

  const paletteRef = useRef(onOpenPalette);
  const helpRef = useRef(onOpenHelp);
  paletteRef.current = onOpenPalette;
  helpRef.current = onOpenHelp;

  const pathRef = useRef(location.pathname);
  pathRef.current = location.pathname;

  const modalRef = useRef(modalOpen);
  modalRef.current = modalOpen;

  useEffect(() => {
    let pending: 'g' | null = null;
    let timer: number | undefined;

    const clearPending = () => {
      pending = null;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    };

    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;

      // Cmd/Ctrl+K works from anywhere, including palette inputs, so it can
      // also close the palette the way it opened it.
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        paletteRef.current();
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (modalRef.current) return;
      if (event.repeat) return;
      if (isCoarsePointer()) return;
      if (isTypingTarget(event.target)) return;

      const key = event.key;

      if (pending === 'g') {
        clearPending();
        const route = GO_TO_ROUTES[key.toLowerCase()];
        if (route) {
          event.preventDefault();
          navigate(route);
        }
        return;
      }

      if (key === 'g') {
        pending = 'g';
        timer = window.setTimeout(clearPending, SEQUENCE_TIMEOUT_MS);
        return;
      }

      if (key === '/') {
        event.preventDefault();
        paletteRef.current();
        return;
      }

      if (key === '?') {
        event.preventDefault();
        helpRef.current();
        return;
      }

      // Board-only shortcuts. The board route is exactly /board/:id — task
      // detail, settings and docs pages sit below it and must not intercept.
      if (!/^\/board\/[^/]+$/.test(pathRef.current)) return;

      switch (key.toLowerCase()) {
        case 'n':
          event.preventDefault();
          dispatchBoardCommand('new-task');
          break;
        case 'f':
          event.preventDefault();
          dispatchBoardCommand('focus-filter');
          break;
        case 'b':
          event.preventDefault();
          dispatchBoardCommand('toggle-layout');
          break;
      }
    };

    document.addEventListener('keydown', down);
    return () => {
      document.removeEventListener('keydown', down);
      clearPending();
    };
  }, [navigate]);
}
