import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { dispatchBoardCommand } from '@/lib/board-commands';
import { dispatchTaskCommand } from '@/lib/task-commands';
import { isCoarsePointer, isTypingTarget } from '@/lib/keyboard';

interface KeyboardShortcutOptions {
  /** Opens (or, from the deck, toggles) the command palette. */
  onOpenPalette: () => void;
  /** Opens the `?` shortcut help overlay. */
  onOpenHelp: () => void;
  /** While a modal owns the screen, plain-key shortcuts stay inert. */
  modalOpen?: boolean;
  /** Closes the open palette/help overlay on Escape. */
  onCloseModal?: () => void;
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
 *   S         subscribe toggle      M then B / R  blocked-by / related picker
 *
 * Guards, in order: open modals (state or any Radix dialog already in the
 * DOM), touch-first devices, typing targets (input / textarea / select /
 * contenteditable / ARIA textbox), auto-repeat, and unhandled events. The `G`
 * and `M` prefixes are two-key sequences with a 1.5s window; any other key
 * cancels them instead of firing.
 *
 * Two listeners, on purpose:
 *  - capture — Cmd/Ctrl+K and Escape-while-a-modal-is-open. These must win
 *    before inner handlers: cmdk inputs bind Ctrl+K to "select previous" and
 *    call preventDefault, which used to swallow the palette shortcut; Radix's
 *    Escape lives per DismissableLayer stack and must not be the only owner.
 *  - bubble — the plain-key layer. It runs after inner widgets so an already
 *    handled key stays handled.
 */
export function useKeyboardShortcuts({
  onOpenPalette,
  onOpenHelp,
  modalOpen = false,
  onCloseModal,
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

  const closeModalRef = useRef(onCloseModal);
  closeModalRef.current = onCloseModal;

  useEffect(() => {
    let pending: 'g' | 'm' | null = null;
    let timer: number | undefined;

    const clearPending = () => {
      pending = null;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
    };

    // Capture phase: must beat cmdk's Ctrl+K vim binding and Radix's Escape.
    const capture = (event: KeyboardEvent) => {
      if (event.repeat) return;

      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        paletteRef.current();
        return;
      }

      if (event.key === 'Escape' && modalRef.current) {
        event.preventDefault();
        closeModalRef.current?.();
      }
    };

    // Bubble phase: plain-key shortcuts only after inner widgets declined them.
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (modalRef.current) return;
      if (event.repeat) return;
      if (isCoarsePointer()) return;
      if (isTypingTarget(event.target)) return;
      // A Radix dialog may be open without the deck knowing about it (the
      // create-issue dialog, a properties Sheet, a relation picker). Plain
      // letters must not act behind a modal.
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;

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

      if (pending === 'm') {
        clearPending();
        const lowered = key.toLowerCase();
        if (lowered === 'b') {
          event.preventDefault();
          dispatchTaskCommand({ type: 'open-relation-picker', target: 'blocked-by' });
        } else if (lowered === 'r') {
          event.preventDefault();
          dispatchTaskCommand({ type: 'open-relation-picker', target: 'related' });
        }
        return;
      }

      if (key === 'g') {
        pending = 'g';
        timer = window.setTimeout(clearPending, SEQUENCE_TIMEOUT_MS);
        return;
      }

      if (key === 'm') {
        pending = 'm';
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

      // Task-detail shortcuts dispatch to whichever TaskDetailView is mounted
      // (full page or inbox pane). Shift+S is deliberately not bound.
      if (key.toLowerCase() === 's' && !event.shiftKey) {
        event.preventDefault();
        dispatchTaskCommand({ type: 'toggle-subscribe' });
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

    document.addEventListener('keydown', capture, true);
    document.addEventListener('keydown', down);
    return () => {
      document.removeEventListener('keydown', capture, true);
      document.removeEventListener('keydown', down);
      clearPending();
    };
  }, [navigate]);
}
