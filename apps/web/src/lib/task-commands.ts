import { useEffect, useRef } from 'react';

/**
 * Task commands — the task-detail counterpart to board-commands.
 *
 * The shortcut layer lives above the routes and cannot reach the detail view's
 * subscription mutation or the relation picker's open state. It dispatches one
 * of these commands instead; the mounted TaskDetailView (full page or inbox
 * pane) is the only listener, so the command is a no-op when no detail is on
 * screen.
 */
export type RelationPickerTarget = 'blocked-by' | 'related';

export type TaskCommand =
  { type: 'toggle-subscribe' } | { type: 'open-relation-picker'; target: RelationPickerTarget };

const EVENT_NAME = 'taskforge:task-command';

export function dispatchTaskCommand(command: TaskCommand): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<TaskCommand>(EVENT_NAME, { detail: command }));
}

export function useTaskCommand(handler: (command: TaskCommand) => void): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    const listener = (event: Event) => {
      const command = (event as CustomEvent<TaskCommand>).detail;
      if (command?.type) handlerRef.current(command);
    };
    window.addEventListener(EVENT_NAME, listener);
    return () => window.removeEventListener(EVENT_NAME, listener);
  }, []);
}
