import { useState } from 'react';
import { Search } from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard-shortcuts';
import { CommandPalette } from '@/components/command-palette';
import { ShortcutHelpDialog } from '@/components/shortcut-help-dialog';

/**
 * AppCommandDeck — owns the palette and shortcut-help surfaces plus the
 * app-wide keyboard layer.
 *
 * Mounted inside AuthProvider but above the routes, so Cmd/Ctrl+K and `/` work
 * on every page (including the signed-out /login screen, where the palette
 * shows account actions only) without dragging SidebarLayout into routes that
 * must not have it.
 */
export function AppCommandDeck() {
  const { user } = useAuth();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  useKeyboardShortcuts({
    onOpenPalette: () => {
      setHelpOpen(false);
      setPaletteOpen((open) => !open);
    },
    onOpenHelp: () => {
      if (!user) return;
      setPaletteOpen(false);
      setHelpOpen(true);
    },
    modalOpen: paletteOpen || helpOpen,
    onCloseModal: () => {
      setPaletteOpen(false);
      setHelpOpen(false);
    },
  });

  return (
    <>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onOpenHelp={() => {
          if (!user) return;
          setPaletteOpen(false);
          setHelpOpen(true);
        }}
      />
      <ShortcutHelpDialog open={helpOpen} onOpenChange={setHelpOpen} />

      {/* Mobile palette entry point. Neutral surface, not Lime: the board's
          New Issue button is the screen's single primary CTA. */}
      {user && (
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Open command palette"
          className="fixed bottom-5 right-5 z-40 flex size-12 items-center justify-center rounded-full border border-border bg-secondary text-muted-foreground shadow-xl transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
        >
          <Search className="size-5" />
        </button>
      )}
    </>
  );
}
