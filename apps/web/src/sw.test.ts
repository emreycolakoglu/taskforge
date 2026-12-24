import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Guards the "cosmetic" contract of the service worker as an installability shim —
 * and, since Web Push, its push-handling behavior. The two things that would
 * silently reintroduce the white-screen bug are a `fetch` handler (starts serving
 * stale/precached files) and an import of the workbox runtime (brings precaching +
 * cleanupOutdatedCaches back with it). `push` and `notificationclick` are the only
 * event additions; they never touch the network.
 */
const sw = readFileSync(join(__dirname, 'sw.js'), 'utf8');

describe('service worker passthrough', () => {
  it('never intercepts network requests', () => {
    expect(sw).not.toMatch(/\bfetch\s*:/);
    expect(sw).not.toMatch(/\bfetch\s*\(/);
  });

  it('does not import the workbox runtime', () => {
    expect(sw).not.toMatch(/import.*workbox|importScripts/);
  });

  it('keeps the registration alive by claiming control', () => {
    expect(sw).toMatch(/skipWaiting\s*\(/);
    expect(sw).toMatch(/clients\.claim\s*\(/);
  });
});

/**
 * Evaluates the worker script against a fake `self` so push/event behavior can be
 * exercised without a browser.
 */
function loadWorker() {
  const listeners: Record<string, (event: any) => void> = {};
  const self = {
    __WB_MANIFEST: [],
    skipWaiting: vi.fn(),
    activate: undefined,
    addEventListener: (type: string, fn: (event: any) => void) => {
      listeners[type] = fn;
    },
    clients: {
      claim: vi.fn(),
      matchAll: vi.fn().mockResolvedValue([]),
      openWindow: vi.fn().mockResolvedValue(null),
    },
    registration: { showNotification: vi.fn().mockResolvedValue(undefined) },
    location: { origin: 'https://tf.test' },
  };
  new Function('self', sw)(self as any);
  return { self, listeners };
}

describe('service worker push handling', () => {
  function dispatchPush(payload: any) {
    const worker = loadWorker();
    const waits: Promise<unknown>[] = [];
    worker.listeners.push({
      data: payload === null ? null : { json: () => payload },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    return { worker, waits };
  }

  it('shows a notification built from the JSON payload', async () => {
    const { worker, waits } = dispatchPush({
      title: 'TaskForge',
      body: 'Alice commented',
      url: '/inbox/n1',
      tag: 'n1',
    });
    await Promise.all(waits);
    expect(worker.listeners.push).toBeDefined();
    expect(worker.self.registration.showNotification).toHaveBeenCalledWith(
      'TaskForge',
      expect.objectContaining({
        body: 'Alice commented',
        tag: 'n1',
        data: { url: '/inbox/n1' },
      }),
    );
  });

  it('falls back to defaults on empty data', async () => {
    const { worker, waits } = dispatchPush(null);
    await Promise.all(waits);
    expect(worker.listeners.push).toBeDefined();
    expect(worker.self.registration.showNotification).toHaveBeenCalledWith(
      'TaskForge',
      expect.objectContaining({ body: '', data: { url: '/inbox' } }),
    );
  });

  it('opens the inbox URL on notification click when no window exists', async () => {
    const { self, listeners } = loadWorker();
    expect(listeners.notificationclick).toBeDefined();
    const waits: Promise<unknown>[] = [];
    listeners.notificationclick({
      notification: { close: vi.fn(), data: { url: '/inbox/n1' } },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits);
    expect(self.clients.openWindow).toHaveBeenCalledWith('https://tf.test/inbox/n1');
  });

  it('focuses and navigates an existing same-origin window on click', async () => {
    const { self, listeners } = loadWorker();
    const client = {
      url: 'https://tf.test/boards',
      focus: vi.fn().mockResolvedValue(undefined),
      navigate: vi.fn().mockResolvedValue(undefined),
    };
    self.clients.matchAll.mockResolvedValue([client]);
    const waits: Promise<unknown>[] = [];
    listeners.notificationclick({
      notification: { close: vi.fn(), data: { url: '/inbox/n1' } },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits);
    expect(client.focus).toHaveBeenCalled();
    expect(client.navigate).toHaveBeenCalledWith('https://tf.test/inbox/n1');
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });
});
