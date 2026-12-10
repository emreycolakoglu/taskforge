import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Kbd } from '@/components/kbd';
import { modifierKeyLabel } from '@/lib/keyboard';

interface ShortcutHelpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface ShortcutRow {
  keys: string[];
  label: string;
}

interface ShortcutSection {
  title: string;
  rows: ShortcutRow[];
}

/**
 * Shortcut reference — what the app actually binds, nothing aspirational.
 * Any shortcut that does not work is worse than an unlisted one, so this list
 * is kept in sync with `useKeyboardShortcuts` and the command deck.
 *
 * `MOD` is replaced at render time with ⌘ on Apple hardware and Ctrl elsewhere.
 */
const SECTIONS: ShortcutSection[] = [
  {
    title: 'General',
    rows: [
      { keys: ['MOD', 'K'], label: 'Open command palette' },
      { keys: ['/'], label: 'Open command palette' },
      { keys: ['?'], label: 'Show keyboard shortcuts' },
    ],
  },
  {
    title: 'Navigation',
    rows: [
      { keys: ['G', 'B'], label: 'Go to boards' },
      { keys: ['G', 'T'], label: 'Go to all tasks' },
      { keys: ['G', 'I'], label: 'Go to inbox' },
    ],
  },
  {
    title: 'Board',
    rows: [
      { keys: ['N'], label: 'New issue' },
      { keys: ['F'], label: 'Focus filters' },
      { keys: ['B'], label: 'Toggle board / list view' },
    ],
  },
  {
    title: 'Task detail',
    rows: [
      { keys: ['S'], label: 'Subscribe / unsubscribe' },
      { keys: ['M', 'B'], label: 'Mark as blocked by…' },
      { keys: ['M', 'R'], label: 'Add related issue…' },
    ],
  },
];

export function ShortcutHelpDialog({ open, onOpenChange }: ShortcutHelpDialogProps) {
  const mod = modifierKeyLabel();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Shortcuts stay out of the way while you are typing in a field.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-5">
          {SECTIONS.map((section) => (
            <section key={section.title} aria-labelledby={`shortcuts-${section.title}`}>
              <h2
                id={`shortcuts-${section.title}`}
                className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground"
              >
                {section.title}
              </h2>
              <dl className="flex flex-col">
                {section.rows.map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-4 border-b border-border/60 py-1.5 last:border-b-0"
                  >
                    <dt className="text-sm text-foreground">{row.label}</dt>
                    <dd className="flex shrink-0 items-center gap-1">
                      {row.keys.map((key, index) => (
                        <span
                          key={`${row.label}-${key}-${index}`}
                          className="flex items-center gap-1"
                        >
                          {index > 0 && (
                            <span className="text-[10px] text-muted-foreground">then</span>
                          )}
                          <Kbd>{key === 'MOD' ? mod : key}</Kbd>
                        </span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
