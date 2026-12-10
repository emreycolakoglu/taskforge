import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Search,
  LayoutGrid,
  ListChecks,
  FolderKanban,
  Inbox,
  Settings,
  Plus,
  Columns3,
  SlidersHorizontal,
  Keyboard,
  LogIn,
  KeyRound,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from '@/components/ui/command';
import { Badge } from '@/components/ui/badge';
import { Kbd } from '@/components/kbd';
import { useAuth } from '@/contexts/auth-context';
import { useSearchTasks } from '@/hooks/use-tasks';
import { useBoards } from '@/hooks/use-boards';
import { dispatchBoardCommand } from '@/lib/board-commands';
import { modifierKeyLabel } from '@/lib/keyboard';
import { cn } from '@/lib/utils';

type Scope = 'all' | 'tasks' | 'actions';

const SCOPES: Scope[] = ['all', 'tasks', 'actions'];
const SCOPE_LABEL: Record<Scope, string> = {
  all: 'All',
  tasks: 'Tasks',
  actions: 'Actions',
};

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenHelp?: () => void;
}

/**
 * CommandPalette — the ⌘K / `/` surface.
 *
 * Three kinds of result share one list: tasks (server-side search over title,
 * description and `TFG-12` numbers), actions (create issue, toggle layout,
 * shortcut help) and navigation (boards, tasks, projects, inbox, settings).
 * Tab cycles the result scope; the footer exposes the same control as a button
 * for touch users. cmdk keeps arrow/Enter/Esc, Radix's Dialog supplies the
 * focus trap and aria-modal, and a polite live region announces the item the
 * arrow keys land on.
 *
 * Logged-out callers (reachable on /login) get only account actions — the
 * task and board hooks mount only for an authenticated user, so no request is
 * fired with a missing session.
 */
export function CommandPalette({ open, onOpenChange, onOpenHelp }: CommandPaletteProps) {
  const { user } = useAuth();
  const [selected, setSelected] = useState('');

  useEffect(() => {
    if (open) setSelected('');
  }, [open]);

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      label="Command palette"
      shouldFilter={false}
      loop
      vimBindings={false}
      value={selected}
      onValueChange={setSelected}
      className="p-0"
    >
      <PaletteBody
        authenticated={!!user}
        selected={selected}
        onSelectedChange={setSelected}
        onClose={() => onOpenChange(false)}
        onOpenHelp={onOpenHelp}
      />
    </CommandDialog>
  );
}

interface PaletteBodyProps {
  authenticated: boolean;
  selected: string;
  onSelectedChange: (value: string) => void;
  onClose: () => void;
  onOpenHelp?: () => void;
}

function PaletteBody({
  authenticated,
  selected,
  onSelectedChange,
  onClose,
  onOpenHelp,
}: PaletteBodyProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const cycleScope = (direction: 1 | -1 = 1) => {
    onSelectedChange('');
    setScope((current) => {
      const index = SCOPES.indexOf(current);
      return SCOPES[(index + direction + SCOPES.length) % SCOPES.length];
    });
  };

  const run = (action: () => void) => {
    onClose();
    action();
  };

  return (
    <>
      <CommandInput
        ref={inputRef}
        placeholder="Search tasks, boards, actions…"
        value={query}
        onValueChange={(value) => {
          setQuery(value);
          onSelectedChange('');
        }}
        onKeyDown={(event) => {
          if (event.key === 'Tab') {
            event.preventDefault();
            cycleScope(event.shiftKey ? -1 : 1);
          }
        }}
        className="h-11"
      />

      <CommandList className="max-h-80">
        <CommandEmpty>
          {!query.trim()
            ? scope === 'tasks'
              ? 'Type to search tasks'
              : 'No actions available'
            : 'No results found'}
        </CommandEmpty>

        <PaletteTasks
          query={authenticated ? query : ''}
          scope={scope}
          onDone={run}
          authenticated={authenticated}
        />

        {authenticated ? (
          <PaletteActions query={query} scope={scope} onDone={run} onOpenHelp={onOpenHelp} />
        ) : (
          <GuestActions query={query} scope={scope} onDone={run} />
        )}
      </CommandList>

      <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-1.5">
        <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
          <span className="hidden items-center gap-1 sm:flex">
            <Kbd>{modifierKeyLabel()}</Kbd>
            <Kbd>K</Kbd>
            <span>toggle</span>
          </span>
          <span className="hidden items-center gap-1 sm:flex">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            <span>navigate</span>
          </span>
          <span className="hidden items-center gap-1 sm:flex">
            <Kbd>↵</Kbd>
            <span>select</span>
          </span>
          <span className="flex items-center gap-1">
            <Kbd>Esc</Kbd>
            <span>close</span>
          </span>
        </div>
        <button
          type="button"
          onClick={() => cycleScope()}
          className="flex items-center gap-1 rounded-sm px-1 py-0.5 font-mono text-[10px] uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          aria-label={`Filter results: ${SCOPE_LABEL[scope]}. Activate to change.`}
        >
          <span className="hidden sm:inline">Tab</span>
          <span aria-hidden="true" className="hidden sm:inline">
            ·
          </span>
          <span>{SCOPE_LABEL[scope]}</span>
        </button>
      </div>

      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {selected}
      </span>
    </>
  );
}

interface PaletteTasksProps {
  query: string;
  scope: Scope;
  authenticated: boolean;
  onDone: (action: () => void) => void;
}

function PaletteTasks({ query, scope, authenticated, onDone }: PaletteTasksProps) {
  const navigate = useNavigate();
  const { data: tasks = [] } = useSearchTasks(query.trim());

  const priorityColor = (priority: string) => {
    switch (priority) {
      case 'urgent':
        return 'text-destructive';
      case 'high':
        return 'text-[#eb5757]';
      case 'medium':
        return 'text-[#5e6ad2]';
      default:
        return 'text-muted-foreground';
    }
  };

  if (!authenticated || scope === 'actions' || !query.trim() || tasks.length === 0) return null;

  return (
    <CommandGroup heading="Tasks">
      {tasks.map((task) => (
        <CommandItem
          key={task.id}
          value={`${task.taskNumber} ${task.title}`}
          onSelect={() => onDone(() => navigate(`/board/${task.boardId}/task/${task.id}`))}
        >
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">
            {task.taskNumber}
          </span>
          <span className="flex-1 truncate text-sm text-foreground">{task.title}</span>
          <span
            className={cn(
              'shrink-0 text-[11px] font-medium capitalize',
              priorityColor(task.priority),
            )}
          >
            {task.priority}
          </span>
          {task.status?.name && (
            <Badge
              variant="secondary"
              className="shrink-0 rounded-sm border-0 bg-muted px-1.5 py-0.5 text-[10px]"
            >
              {task.status.name}
            </Badge>
          )}
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

interface PaletteActionsProps {
  query: string;
  scope: Scope;
  onDone: (action: () => void) => void;
  onOpenHelp?: () => void;
}

interface PaletteAction {
  id: string;
  label: string;
  keywords: string;
  icon: LucideIcon;
  run: () => void;
}

function PaletteActions({ query, scope, onDone, onOpenHelp }: PaletteActionsProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { data: boards = [] } = useBoards();

  const boardMatch = location.pathname.match(/^\/board\/([^/]+)$/);
  const currentBoardId = boardMatch?.[1] ?? null;
  const currentBoard = currentBoardId
    ? boards.find((board) => board.id === currentBoardId)
    : undefined;

  const q = query.trim().toLowerCase();
  const matches = (label: string, keywords: string) =>
    !q || label.toLowerCase().includes(q) || keywords.toLowerCase().includes(q);

  const boardActions: PaletteAction[] = currentBoardId
    ? [
        {
          id: 'new-task',
          label: `New issue in ${currentBoard?.name ?? 'this board'}`,
          keywords: 'create task add issue new',
          icon: Plus,
          run: () => dispatchBoardCommand('new-task'),
        },
        {
          id: 'toggle-view',
          label: 'Toggle board / list view',
          keywords: 'layout view board list',
          icon: Columns3,
          run: () => dispatchBoardCommand('toggle-layout'),
        },
        {
          id: 'focus-filter',
          label: 'Focus filters',
          keywords: 'filter label assignee',
          icon: SlidersHorizontal,
          run: () => dispatchBoardCommand('focus-filter'),
        },
      ]
    : [];

  const navigationActions: PaletteAction[] = [
    {
      id: 'go-boards',
      label: 'Go to boards',
      keywords: 'boards home',
      icon: LayoutGrid,
      run: () => navigate('/boards'),
    },
    {
      id: 'go-tasks',
      label: 'Go to all tasks',
      keywords: 'issues my tasks',
      icon: ListChecks,
      run: () => navigate('/tasks'),
    },
    {
      id: 'go-projects',
      label: 'Go to projects',
      keywords: 'roadmap projects',
      icon: FolderKanban,
      run: () => navigate('/projects'),
    },
    {
      id: 'go-inbox',
      label: 'Go to inbox',
      keywords: 'notifications inbox',
      icon: Inbox,
      run: () => navigate('/inbox'),
    },
    {
      id: 'go-settings',
      label: 'Go to settings',
      keywords: 'settings preferences',
      icon: Settings,
      run: () => navigate('/settings'),
    },
  ];

  const helpActions: PaletteAction[] = onOpenHelp
    ? [
        {
          id: 'shortcuts',
          label: 'Keyboard shortcuts',
          keywords: 'help keys ?',
          icon: Keyboard,
          run: onOpenHelp,
        },
      ]
    : [];

  const primaryActions = [...boardActions, ...helpActions].filter((action) =>
    matches(action.label, action.keywords),
  );
  const visibleNavigation = navigationActions.filter((action) =>
    matches(action.label, action.keywords),
  );

  const boardQuery = q;
  const boardResults = boardQuery
    ? boards.filter(
        (board) =>
          board.name.toLowerCase().includes(boardQuery) ||
          board.identifier.toLowerCase().includes(boardQuery),
      )
    : boards.slice(0, 6);

  if (scope === 'tasks') return null;

  return (
    <>
      {primaryActions.length > 0 && (
        <CommandGroup heading="Actions">
          {primaryActions.map((action) => (
            <ActionRow key={action.id} action={action} onDone={onDone} />
          ))}
        </CommandGroup>
      )}

      {visibleNavigation.length > 0 && (
        <CommandGroup heading="Navigation">
          {visibleNavigation.map((action) => (
            <ActionRow key={action.id} action={action} onDone={onDone} />
          ))}
        </CommandGroup>
      )}

      {boardResults.length > 0 && (
        <CommandGroup heading="Boards">
          {boardResults.map((board) => (
            <CommandItem
              key={board.id}
              value={board.name}
              onSelect={() => onDone(() => navigate(`/board/${board.id}`))}
            >
              <span className="shrink-0 text-base leading-none">{board.icon ?? '⭐'}</span>
              <span className="flex-1 truncate text-sm text-foreground">{board.name}</span>
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                {board.identifier}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </>
  );
}

function ActionRow({
  action,
  onDone,
}: {
  action: PaletteAction;
  onDone: (action: () => void) => void;
}) {
  const Icon = action.icon;
  return (
    <CommandItem value={action.label} onSelect={() => onDone(action.run)}>
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="flex-1 truncate text-sm text-foreground">{action.label}</span>
    </CommandItem>
  );
}

function GuestActions({
  query,
  scope,
  onDone,
}: {
  query: string;
  scope: Scope;
  onDone: (action: () => void) => void;
}) {
  const navigate = useNavigate();

  if (scope === 'tasks') return null;

  const q = query.trim().toLowerCase();
  const actions: PaletteAction[] = [
    {
      id: 'sign-in',
      label: 'Sign in',
      keywords: 'login account',
      icon: LogIn,
      run: () => navigate('/login'),
    },
    {
      id: 'forgot-password',
      label: 'Reset password',
      keywords: 'forgot password login',
      icon: KeyRound,
      run: () => navigate('/forgot-password'),
    },
  ].filter(
    (action) =>
      !q || action.label.toLowerCase().includes(q) || action.keywords.toLowerCase().includes(q),
  );

  if (actions.length === 0) return null;

  return (
    <CommandGroup heading="Account">
      {actions.map((action) => (
        <ActionRow key={action.id} action={action} onDone={onDone} />
      ))}
    </CommandGroup>
  );
}
