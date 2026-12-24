import { api } from '@/hooks/api';

/**
 * Web Push plumbing: browser support detection, subscription lifecycle, and the
 * per-device enable/disable behind the Account page toggle.
 *
 * Platform notes:
 *  - iOS 16.4+ only pushes when TaskForge is installed to the Home Screen, hence
 *    the `needs-install` state instead of a broken toggle.
 *  - `vite dev` registers no service worker, so `getRegistration()` (not
 *    `ready`, which would hang) keeps state detection resolving in dev.
 */

export type PushState =
  | 'unsupported' // browser lacks serviceWorker/PushManager/Notification
  | 'needs-install' // iOS browser tab — push requires the Home Screen install
  | 'unavailable' // APIs exist but no service worker is registered (vite dev)
  | 'denied' // Notification permission was denied
  | 'unsubscribed' // supported, not subscribed
  | 'subscribed'; // a push subscription exists on this device

export function urlBase64ToUint8Array(base64Url: string): Uint8Array {
  const padded = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const padding = '='.repeat((4 - (padded.length % 4)) % 4);
  const raw = atob(padded + padding);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export function isIosDevice(): boolean {
  if (/iPad|iPhone|iPod/.test(navigator.userAgent)) return true;
  // iPadOS Safari defaults to a desktop Macintosh UA; touch support exposes it.
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}

export function isStandalonePwa(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as any).standalone === true
  );
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function getPushState(): Promise<PushState> {
  if (isIosDevice() && !isStandalonePwa()) return 'needs-install';
  if (!pushSupported()) return 'unsupported';

  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return 'unavailable';
  if (Notification.permission === 'denied') return 'denied';

  const subscription = await registration.pushManager.getSubscription();
  return subscription ? 'subscribed' : 'unsubscribed';
}

function toBytes(value: ArrayBuffer | ArrayBufferView | null | undefined): Uint8Array | null {
  if (!value) return null;
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Object.prototype.toString.call(value) === '[object ArrayBuffer]') {
    return new Uint8Array(value as ArrayBuffer);
  }
  return null;
}

function keysMatch(
  existing: ArrayBuffer | ArrayBufferView | null | undefined,
  expected: Uint8Array,
): boolean {
  const actual = toBytes(existing);
  if (!actual || actual.length !== expected.length) return false;
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] !== expected[i]) return false;
  }
  return true;
}

export async function enablePush(): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission === 'denied') {
    throw new Error('Notifications are blocked in your browser settings.');
  }
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.');
  }

  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) {
    throw new Error('Service worker is not registered');
  }

  const { publicKey } = await api.push.vapidKey();
  const applicationServerKey = urlBase64ToUint8Array(publicKey);

  const existing = await registration.pushManager.getSubscription();
  let subscription = existing;
  if (existing && !keysMatch(existing.options?.applicationServerKey, applicationServerKey)) {
    // Bound to an old/rotated VAPID key — replace it instead of silently reusing.
    await existing.unsubscribe();
    subscription = null;
  }

  const active =
    subscription ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey as BufferSource,
    }));

  try {
    const json = active.toJSON();
    await api.push.subscribe({
      endpoint: active.endpoint,
      keys: { p256dh: json.keys!.p256dh, auth: json.keys!.auth },
    });
  } catch (err) {
    // Roll back the browser subscription so getPushState() cannot report
    // "subscribed" while the server has no row for this device.
    try {
      await active.unsubscribe();
    } catch {
      // best effort — preserve the original registration error
    }
    throw err;
  }
}

export async function disablePush(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;

  // Server first: stop delivery even if the browser-side unsubscribe fails.
  await api.push.unsubscribe(subscription.endpoint);
  await subscription.unsubscribe();
}

/** Local-only cleanup for the 401/forced-logout path, where no valid token exists. */
export async function clearPushSubscription(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    await subscription?.unsubscribe();
  } catch {
    // best effort
  }
}

/** Logout cleanup: remove the server row, then the browser subscription. Never throws. */
export async function unsubscribeThisDeviceSilently(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;

    try {
      await api.push.unsubscribe(subscription.endpoint);
    } catch {
      // token may already be invalid; the browser unsubscribe below still removes
      // the device, and the orphaned row is pruned on the next 404/410 send.
    }
    try {
      await subscription.unsubscribe();
    } catch {
      // best effort
    }
  } catch {
    // best effort
  }
}
