/**
 * isTypingTarget — true when a keyboard event originated from a field the user
 * is typing into.
 *
 * Single-letter shortcuts (N, F, B, G…) must never fire while a caret is in an
 * input, a textarea, a select or a contenteditable surface. The TipTap editor
 * used by descriptions and comments is a contenteditable div, so checking
 * `contenteditable` is not optional — without it, typing "n" in a task
 * description would open the create-task dialog mid-word.
 *
 * Radix comboboxes and cmdk inputs put the caret in a real <input>, so the tag
 * check covers them; the ARIA roles are belt-and-braces for custom widgets.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return false;

  const tag = el.tagName?.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (el.isContentEditable) return true;

  return !!el.closest(
    '[contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="searchbox"]',
  );
}

/**
 * True on touch-first devices. Plain-key shortcuts make no sense there, so the
 * shortcut layer disables them while keeping Cmd/Ctrl+K (a hardware-keyboard
 * gesture an attached keyboard can still send).
 */
export function isCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

/**
 * True on Apple platforms, where the command key is written ⌘. Used only for
 * rendering shortcut hints: the handler accepts Meta+K everywhere and Ctrl+K
 * everywhere, so a wrong label never changes what works.
 */
export function isApplePlatform(
  nav:
    | { platform?: string; userAgent?: string; userAgentData?: { platform?: string } }
    | undefined = typeof navigator !== 'undefined' ? navigator : undefined,
): boolean {
  if (!nav) return false;
  const platform = nav.userAgentData?.platform || nav.platform || '';
  if (platform) return /mac|iphone|ipad|ipod/i.test(platform);
  return /mac os x|iphone|ipad|ipod/i.test(nav.userAgent ?? '');
}

/**
 * The platform's modifier key as humans write it: ⌘ on Apple hardware, Ctrl
 * everywhere else (Windows, Linux, ChromeOS).
 */
export function modifierKeyLabel(nav: Parameters<typeof isApplePlatform>[0] = undefined): string {
  return isApplePlatform(nav) ? '⌘' : 'Ctrl';
}
