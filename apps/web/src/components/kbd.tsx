/**
 * Kbd — a keyboard hint.
 *
 * design.md: keyboard shortcuts are JetBrains Mono, never Inter. Small pill on
 * the Graphite hairline stack, muted text; this is metadata, not a CTA.
 */
export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-sm border border-border bg-secondary px-1 font-mono text-[10px] leading-none text-muted-foreground">
      {children}
    </kbd>
  );
}
