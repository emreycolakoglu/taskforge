import { useEffect, useRef } from 'react';

/**
 * Board commands — a tiny bridge between the app-wide shortcut layer (mounted
 * above the routes) and the board page (mounted per route).
 *
 * The palette and the keyboard layer do not own board state: the create dialog,
 * the filter row and the board/list toggle live in KanbanBoard. Rather than
 * lifting that state into a global provider, the shortcut layer dispatches a
 * named window event and the mounted board subscribes. Nothing listens when a
 * board isn't on screen, which is exactly the desired scope.
 */
export type BoardCommand = 'new-task' | 'focus-filter' | 'toggle-layout';

const EVENT_NAME = 'taskforge:board-command';

export function dispatchBoardCommand(command: BoardCommand): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<BoardCommand>(EVENT_NAME, { detail: command }));
}

export function useBoardCommand(command: BoardCommand, handler: () => void): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    const listener = (event: Event) => {
      if ((event as CustomEvent<BoardCommand>).detail === command) handlerRef.current();
    };
    window.addEventListener(EVENT_NAME, listener);
    return () => window.removeEventListener(EVENT_NAME, listener);
  }, [command]);
}
