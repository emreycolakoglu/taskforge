import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/hooks/api', () => ({
  api: {
    push: {
      vapidKey: vi.fn(),
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
    },
  },
}));

import { api } from '@/hooks/api';
import {
  urlBase64ToUint8Array,
  getPushState,
  isIosDevice,
  enablePush,
  disablePush,
  clearPushSubscription,
  unsubscribeThisDeviceSilently,
} from './push';

const apiPushMocked = vi.mocked(api.push, true);

/** Replaces navigator/window APIs temporarily; restores on afterEach. */
const restorers: Array<() => void> = [];
function stub(obj: object, key: string, value: unknown) {
  const target = obj as any;
  const had = key in target;
  const original = had ? Object.getOwnPropertyDescriptor(target, key) : undefined;
  Object.defineProperty(target, key, { configurable: true, value });
  restorers.push(() => {
    if (original) Object.defineProperty(target, key, original);
    else delete target[key];
  });
}

function stubPushApis({
  permission = 'default',
  requestPermissionResult,
  getRegistrationResult,
  subscription = null,
}: {
  permission?: NotificationPermission | 'unsupported';
  requestPermissionResult?: NotificationPermission;
  getRegistrationResult?: unknown;
  subscription?: any;
}) {
  const registration = {
    pushManager: {
      getSubscription: vi.fn().mockResolvedValue(subscription),
      subscribe: vi.fn(),
    },
  };
  stub(window, 'PushManager', class {});
  if (permission === 'unsupported') {
    stub(globalThis, 'Notification', class {});
  } else {
    stub(
      globalThis,
      'Notification',
      class {
        static permission = permission;
        static requestPermission = vi.fn().mockResolvedValue(requestPermissionResult ?? permission);
      },
    );
  }
  stub(window.navigator, 'serviceWorker', {
    getRegistration: vi
      .fn()
      .mockResolvedValue(
        getRegistrationResult === undefined ? registration : getRegistrationResult,
      ),
  });
  return { registration };
}

beforeEach(() => {
  vi.clearAllMocks();
  apiPushMocked.vapidKey.mockResolvedValue({ publicKey: 'AQID' });
  apiPushMocked.subscribe.mockResolvedValue({ subscribed: true });
  apiPushMocked.unsubscribe.mockResolvedValue({ subscribed: false });
});

afterEach(() => {
  for (const restore of restorers.splice(0).reverse()) restore();
});

function makeSubscription(endpoint: string, applicationServerKey: ArrayBuffer | null = null) {
  return {
    endpoint,
    options: applicationServerKey ? { applicationServerKey } : {},
    p256dh: undefined,
    auth: undefined,
    toJSON: () => ({ endpoint, options: {}, keys: { p256dh: 'p-key', auth: 'a-key' } }),
    unsubscribe: vi.fn().mockResolvedValue(true),
  };
}

describe('urlBase64ToUint8Array', () => {
  it('converts standard base64url input', () => {
    expect(Array.from(urlBase64ToUint8Array('AQID'))).toEqual([1, 2, 3]);
  });

  it('handles URL-safe characters and missing padding', () => {
    // '-_' are the URL-safe forms of '+/': '-_8' unpadded == '+/8='
    expect(Array.from(urlBase64ToUint8Array('-_8'))).toEqual([251, 255]);
    expect(Array.from(urlBase64ToUint8Array('AQID'))).toEqual([1, 2, 3]);
  });
});

describe('getPushState', () => {
  it('needs-install on an iOS browser tab even without PushManager', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)');
    stub(window, 'matchMedia', vi.fn().mockReturnValue({ matches: false }));
    await expect(getPushState()).resolves.toBe('needs-install');
  });

  it('needs-install on an iPadOS browser tab with a Macintosh user agent', async () => {
    stub(
      window.navigator,
      'userAgent',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
    );
    stub(window.navigator, 'platform', 'MacIntel');
    stub(window.navigator, 'maxTouchPoints', 5);
    stub(window, 'matchMedia', vi.fn().mockReturnValue({ matches: false }));
    await expect(getPushState()).resolves.toBe('needs-install');
  });

  it('does not misdetect a desktop Mac as iOS', async () => {
    stub(
      window.navigator,
      'userAgent',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
    );
    stub(window.navigator, 'platform', 'MacIntel');
    stub(window.navigator, 'maxTouchPoints', 0);
    expect(isIosDevice()).toBe(false);
    stubPushApis({ permission: 'granted' });
    await expect(getPushState()).resolves.toBe('unsubscribed');
  });

  it('unsupported when the browser lacks the APIs', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Firefox/140.0');
    await expect(getPushState()).resolves.toBe('unsupported');
  });

  it('unavailable when no service worker is registered (vite dev)', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    stub(window, 'PushManager', class {});
    stub(
      globalThis,
      'Notification',
      class {
        static permission = 'default';
      },
    );
    stub(window.navigator, 'serviceWorker', {
      getRegistration: vi.fn().mockResolvedValue(undefined),
    });
    await expect(getPushState()).resolves.toBe('unavailable');
  });

  it('denied when permission is denied', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    stubPushApis({ permission: 'denied' });
    await expect(getPushState()).resolves.toBe('denied');
  });

  it('subscribed when a push subscription exists', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    stubPushApis({
      permission: 'granted',
      subscription: makeSubscription('https://push.example.com/x'),
    });
    await expect(getPushState()).resolves.toBe('subscribed');
  });

  it('unsubscribed when supported and no subscription', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    stubPushApis({ permission: 'granted' });
    await expect(getPushState()).resolves.toBe('unsubscribed');
  });
});

describe('enablePush', () => {
  it('requests permission, subscribes, and registers with the server', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    const { registration } = stubPushApis({
      permission: 'default',
      requestPermissionResult: 'granted',
    });
    const subscription = makeSubscription('https://push.example.com/new');
    (registration.pushManager.subscribe as ReturnType<typeof vi.fn>).mockResolvedValue(
      subscription,
    );

    await enablePush();

    expect(globalThis.Notification.requestPermission).toHaveBeenCalled();
    expect(registration.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    });
    expect(apiPushMocked.vapidKey).toHaveBeenCalled();
    expect(apiPushMocked.subscribe).toHaveBeenCalledWith({
      endpoint: 'https://push.example.com/new',
      keys: { p256dh: 'p-key', auth: 'a-key' },
    });
  });

  it('throws the blocked message when permission is denied', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    stubPushApis({ permission: 'denied' });
    await expect(enablePush()).rejects.toThrow(
      'Notifications are blocked in your browser settings.',
    );
  });

  it('rolls back the browser subscription when server registration fails', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    const { registration } = stubPushApis({
      permission: 'default',
      requestPermissionResult: 'granted',
    });
    const subscription = makeSubscription('https://push.example.com/new');
    (registration.pushManager.subscribe as ReturnType<typeof vi.fn>).mockResolvedValue(
      subscription,
    );
    apiPushMocked.subscribe.mockRejectedValueOnce(new Error('server down'));

    await expect(enablePush()).rejects.toThrow('server down');
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('reuses an existing subscription whose VAPID key matches', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    const existing = makeSubscription(
      'https://push.example.com/existing',
      new Uint8Array([1, 2, 3]).buffer,
    );
    const { registration } = stubPushApis({
      permission: 'granted',
      requestPermissionResult: 'granted',
      subscription: existing,
    });

    await enablePush();

    expect(existing.unsubscribe).not.toHaveBeenCalled();
    expect(registration.pushManager.subscribe).not.toHaveBeenCalled();
    expect(apiPushMocked.subscribe).toHaveBeenCalledWith({
      endpoint: 'https://push.example.com/existing',
      keys: { p256dh: 'p-key', auth: 'a-key' },
    });
  });

  it('replaces an existing subscription bound to a different VAPID key', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    const existing = makeSubscription(
      'https://push.example.com/old',
      new Uint8Array([4, 5, 6]).buffer,
    );
    const fresh = makeSubscription('https://push.example.com/new');
    const { registration } = stubPushApis({
      permission: 'granted',
      requestPermissionResult: 'granted',
      subscription: existing,
    });
    (registration.pushManager.subscribe as ReturnType<typeof vi.fn>).mockResolvedValue(fresh);

    await enablePush();

    expect(existing.unsubscribe).toHaveBeenCalledTimes(1);
    expect(registration.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    });
    const subscribeArgs = (registration.pushManager.subscribe as ReturnType<typeof vi.fn>).mock
      .calls[0][0];
    expect(Array.from(subscribeArgs.applicationServerKey)).toEqual([1, 2, 3]);
    expect(apiPushMocked.subscribe).toHaveBeenCalledWith({
      endpoint: 'https://push.example.com/new',
      keys: { p256dh: 'p-key', auth: 'a-key' },
    });
  });
});

describe('disablePush', () => {
  it('unsubscribes from the server then the browser', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    const subscription = makeSubscription('https://push.example.com/x');
    const order: string[] = [];
    apiPushMocked.unsubscribe.mockImplementation(async () => {
      order.push('server');
      return { subscribed: false };
    });
    subscription.unsubscribe.mockImplementation(async () => {
      order.push('browser');
      return true;
    });
    stubPushApis({ permission: 'granted', subscription });

    await disablePush();
    expect(order).toEqual(['server', 'browser']);
  });
});

describe('clearPushSubscription', () => {
  it('locally unsubscribes without contacting the server', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    const subscription = makeSubscription('https://push.example.com/x');
    stub(window, 'PushManager', class {});
    stub(
      globalThis,
      'Notification',
      class {
        static permission = 'granted';
      },
    );
    stub(window.navigator, 'serviceWorker', {
      getRegistration: vi.fn().mockResolvedValue({
        pushManager: { getSubscription: vi.fn().mockResolvedValue(subscription) },
      }),
    });
    await clearPushSubscription();
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(apiPushMocked.unsubscribe).not.toHaveBeenCalled();
  });
});

describe('unsubscribeThisDeviceSilently', () => {
  it('swallows a failing API call and still unsubscribes the browser', async () => {
    stub(window.navigator, 'userAgent', 'Mozilla/5.0 (X11; Linux) Chrome/140.0');
    const subscription = makeSubscription('https://push.example.com/x');
    apiPushMocked.unsubscribe.mockRejectedValueOnce(new Error('network down'));
    stub(window, 'PushManager', class {});
    stub(
      globalThis,
      'Notification',
      class {
        static permission = 'granted';
      },
    );
    stub(window.navigator, 'serviceWorker', {
      getRegistration: vi.fn().mockResolvedValue({
        pushManager: { getSubscription: vi.fn().mockResolvedValue(subscription) },
      }),
    });
    await expect(unsubscribeThisDeviceSilently()).resolves.toBeUndefined();
    expect(apiPushMocked.unsubscribe).toHaveBeenCalledWith('https://push.example.com/x');
    expect(subscription.unsubscribe).toHaveBeenCalled();
  });
});
