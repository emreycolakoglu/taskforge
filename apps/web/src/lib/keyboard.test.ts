/**
 * Platform labels are display-only: the handler accepts Meta+K and Ctrl+K
 * everywhere. These pin the label a Windows/Linux user is shown (Ctrl, never ⌘).
 */
import { describe, it, expect } from 'vitest';
import { isApplePlatform, modifierKeyLabel } from './keyboard';

describe('platform modifier labels', () => {
  it('detects Apple desktops from navigator.platform', () => {
    expect(isApplePlatform({ platform: 'MacIntel', userAgent: '' })).toBe(true);
  });

  it('detects iPhone/iPad', () => {
    expect(isApplePlatform({ platform: 'iPhone', userAgent: '' })).toBe(true);
    expect(isApplePlatform({ platform: 'iPad', userAgent: '' })).toBe(true);
  });

  it('treats Windows and Linux as non-Apple', () => {
    expect(isApplePlatform({ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' })).toBe(
      false,
    );
    expect(isApplePlatform({ platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11)' })).toBe(
      false,
    );
  });

  it('prefers userAgentData.platform and falls back to the user agent', () => {
    expect(
      isApplePlatform({ platform: 'Win32', userAgent: '', userAgentData: { platform: 'macOS' } }),
    ).toBe(true);
    expect(
      isApplePlatform({
        platform: '',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      }),
    ).toBe(true);
  });

  it('renders ⌘ on Apple and Ctrl elsewhere', () => {
    expect(modifierKeyLabel({ platform: 'MacIntel', userAgent: '' })).toBe('⌘');
    expect(modifierKeyLabel({ platform: 'Win32', userAgent: '' })).toBe('Ctrl');
    expect(modifierKeyLabel({ platform: 'Linux x86_64', userAgent: '' })).toBe('Ctrl');
  });
});
