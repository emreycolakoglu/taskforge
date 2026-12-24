# Web Push Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send a push notification to each subscribed device whenever a notification lands in a user's TaskForge inbox, using native Web Push (VAPID) with zero external provider accounts.

**Architecture:** The API owns a VAPID keypair (generated lazily into a new `push_config` singleton row) and a `push_subscriptions` row per browser/device. `NotificationsService` asks `PushService` to send the existing notification summary to each device's subscription via `web-push`; expired subscriptions (404/410) are pruned. The web app's existing inert service worker gains `push` and `notificationclick` handlers (still no `fetch` handler), and the Account page gets a per-device enable/disable toggle.

**Tech Stack:** NestJS 11, Prisma 6 / SQLite, `web-push` 3.x, React 19, vite-plugin-pwa (injectManifest), Vitest.

**Spec:** "Analysis & design" below (this document).

---

## Analysis & Design

### Intent

A TaskForge user wants their device to buzz when an inbox notification is created — a comment on a subscribed task, a task moved to another status, an @-mention, or an assignment — even when TaskForge is not open. The app is already an installable PWA, so the native Web Push standard covers this without Firebase or any third-party account.

### Decisions (agreed with user)

- **Native Web Push with VAPID, no provider.** No Firebase, no BYO-provider config, no admin settings UI. The server generates its own keypair on first use and persists it in the database.
- **Per-device opt-in.** Each browser/device registers its own subscription; the Account page gets a "Notifications on this device" toggle. No global preference column.
- **iPhone is acceptable only via Home Screen.** On iOS 16.4+, Web Push works only when TaskForge is added to the Home Screen; the UI explains this instead of offering a broken toggle.
- **All inbox notifications push.** Same events that create `Notification` rows: `commented`, `moved`, `mentioned`, `assigned`.
- **Always push, even if a tab is open.** No presence-based suppression in v1.

### Non-goals

- Firebase Cloud Messaging / OneSignal / ntfy or any provider adapter.
- Native mobile app wrappers.
- Due-date reminders or any notification type that doesn't already land in the inbox.
- `pushsubscriptionchange` auto-resubscribe, admin push settings, digest/quiet hours, or per-type preferences.
- Suppressing pushes when the user has an open tab.

### Constraints

- **HTTPS (or localhost) required** — Web Push and PWA install need a secure context. Docker deployments behind plain HTTP will not work for push.
- **Service worker stays network-inert.** It may handle `push` and `notificationclick`, but must never gain a `fetch` handler, precache, runtime caching, or workbox runtime import (`apps/web/src/sw.test.ts` guards this).
- **Zero-config persistence** — the VAPID keypair lives in SQLite (`/data` volume in Docker), so redeploys keep existing subscriptions. Wiping the DB rotates the keys; devices must re-enable.
- Follow `design.md` for UI; reuse `Card`/`Switch`/`Button`/`Label` primitives and tokens.
- API is CommonJS and `strict: false`; Web is ESM and `strict: true`.
- Dependency policy: `web-push` on the 3.x line; do not jump majors.
- Kebap-case filenames, unit tests for each change, and an AGENTS.md doc section.
- VAPID subject: `process.env.VAPID_SUBJECT || 'mailto:admin@taskforge.local'`.

### Data model

```prisma
model PushConfig {
  id             String   @id @default("singleton")
  vapidPublicKey String
  vapidPrivateKey String
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  @@map("push_config")
}

model PushSubscription {
  id        String   @id @default(cuid())
  userId    String
  endpoint  String   @unique
  p256dh    String
  auth      String
  userAgent String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
  @@map("push_subscriptions")
}
```

`User` gains `pushSubscriptions PushSubscription[]`. `PushConfig` is separate from the admin `Settings` singleton so key generation can never create a settings row that would break onboarding (`SettingsService.initialize` rejects if a row exists).

### API surface (all authenticated; global AuthGuard)

- `GET /api/push/vapid-key` → `{ publicKey: string }`. Generates and persists the keypair on first call. Private key never leaves the server.
- `POST /api/push/subscribe` body `{ endpoint, keys: { p256dh, auth } }` → `{ subscribed: true }`. Upserts by `endpoint`; if another user previously owned that endpoint, it is reassigned to the caller (single row per browser).
- `DELETE /api/push/subscribe` body `{ endpoint }` → `{ subscribed: false }`. Deletes only a row owned by the caller.

### Push payload & delivery

`NotificationsService` sends one push per created `Notification` row, after the existing socket emit:

```json
{
  "title": "TaskForge",
  "body": "<notification.summary>",
  "url": "/inbox/<notification.id>",
  "tag": "<notification.id>"
}
```

`PushService.sendToUser` calls `webpush.sendNotification` per device with `TTL: 86400` and `vapidDetails` carrying the stored keys and subject. A 404 or 410 prunes that subscription row; any other error is logged and swallowed so push never blocks or fails notification creation. Clicking the OS notification focuses an existing same-origin window (navigating it to the inbox URL) or opens a new window.

### Web behaviour

- `getPushState()` reports one of: `unsupported`, `needs-install` (iOS browser tab, not standalone), `unavailable` (no service worker registration, e.g. `vite dev`), `denied`, `unsubscribed`, `subscribed`.
- Account page card "Push Notifications" shows state-appropriate copy and, for `unsubscribed`/`subscribed`, a switch labelled "Notifications on this device". Enabling requests permission from a user gesture, subscribes via `PushManager` with the server's VAPID public key, then POSTs the subscription.
- Logout unsubscribes the device (server row + browser subscription) before clearing the token so a shared browser stops receiving the previous user's notifications. A 401-triggered session loss clears the browser subscription locally. Both are best-effort and never block logout.

---

## Global Constraints (restated for executors)

- Prettier formatting (`pnpm format` / `pnpm format:check`); print width 100, single quotes, semicolons, trailing commas.
- API `tsconfig` stays `strict: false`, lib `ES2022`, CommonJS. Web stays ESM/`strict: true`.
- Do not add an ESLint config; `pnpm lint` is known broken/absent in CI.
- Web `build` does not typecheck — run `cd apps/web && npx tsc --noEmit`; **4 pre-existing errors are the baseline**.
- API tests are integration-style against a temp SQLite DB (`createTestPrisma()` runs `prisma db push`). Web tests run in Vitest + jsdom.
- Service worker contract: no `fetch` handler, no workbox runtime import, no precache. `apps/web/src/sw.test.ts` must keep passing.
- Use `@/` path alias in web code; API uses relative imports.

---

## Review Focus

Failure modes/inputs the spec implies but a naive implementation could miss. Each is pinned by a test in the owning task:

1. **Recipient has no push subscriptions** → `sendToUser` resolves without calling `web-push` and without generating a VAPID keypair (Task 1).
2. **Push provider returns 500 / network error** → error is swallowed, subscription row kept, notification creation still succeeds (Task 1 + Task 3).
3. **Expired subscription (404/410)** → row is deleted so future sends don't keep failing (Task 1).
4. **Same browser endpoint re-subscribed after a different user logs in** → one row, owned by the latest user, old user stops receiving (Task 1).
5. **VAPID keys are reused across calls and service instances** → persisted once, never regenerated per request (Task 1).
6. **iPhone Safari tab / missing service worker (dev) / denied permission** → card shows the right explanatory state and no switch; toggle only shown when actionable (Task 5 + Task 6).
7. **Logout on a shared browser, including failing cleanup** → device unsubscribed before token clear, logout still completes (Task 6).
8. **Notification click with relative `/inbox/<id>` URL** → service worker resolves it against its origin, focuses an existing same-origin window and navigates it, or opens a new window (Task 4).

---

## Task 1: Push data model + `PushService`

**Files:**

- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/<generated>_add_push_subscriptions/migration.sql` (via CLI)
- Modify: `apps/api/test/setup.ts` (add `seedPushSubscription`)
- Modify: `apps/api/package.json` (add `web-push`, `@types/web-push`)
- Create: `apps/api/src/push/push.service.ts`
- Test: `apps/api/src/push/push.service.spec.ts`

**Interfaces:**

- Consumes: `PrismaService` (global), existing `createTestPrisma`, `seedUser` in `test/setup.ts`.
- Produces (exact):

  ```ts
  export interface PushPayload {
    title: string;
    body: string;
    url: string;
    tag: string;
  }

  // create apps/api/src/push/push.types.ts with the above interface

  export class PushService {
    constructor(prisma: PrismaService);
    getVapidPublicKey(): Promise<{ publicKey: string }>;
    subscribe(
      userId: string,
      dto: { endpoint: string; keys: { p256dh: string; auth: string } },
      userAgent?: string | null,
    ): Promise<{ subscribed: true }>;
    unsubscribe(
      userId: string,
      endpoint: string,
    ): Promise<{ subscribed: false }>;
    sendToUser(userId: string, payload: PushPayload): Promise<void>;
  }
  ```

- [ ] **Step 1: Install dependency and update schema/migration**

Run:

```bash
pnpm --filter @taskforge/api add web-push
pnpm --filter @taskforge/api add -D @types/web-push
```

Add `PushConfig`, `PushSubscription`, and `User.pushSubscriptions` to `schema.prisma` exactly as in "Analysis & design → Data model". Then:

```bash
pnpm --filter @taskforge/api prisma:migrate -- --name add_push_subscriptions
pnpm --filter @taskforge/api prisma:generate
```

Expected: a new migration file containing `CREATE TABLE "push_config"` and `CREATE TABLE "push_subscriptions"`.

Add to `apps/api/test/setup.ts`:

```ts
export async function seedPushSubscription(
  prisma: PrismaClient,
  userId: string,
  overrides: Partial<{
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent: string;
  }> = {},
) {
  const id = randomUUID().slice(0, 8);
  return prisma.pushSubscription.create({
    data: {
      userId,
      endpoint: `https://push.example.com/${id}`,
      p256dh: "p256dh-key",
      auth: "auth-key",
      ...overrides,
    },
  });
}
```

- [ ] **Step 2: Write the failing service test**

Create `apps/api/src/push/push.service.spec.ts` mocking the `web-push` module:

```ts
jest.mock("web-push", () => ({
  generateVAPIDKeys: jest.fn(() => ({
    publicKey: "vapid-public",
    privateKey: "vapid-private",
  })),
  sendNotification: jest.fn(),
}));
import * as webpush from "web-push";
import { PushService } from "./push.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  createTestPrisma,
  seedPushSubscription,
  seedUser,
} from "../../test/setup";
```

Seed a `push_config` row in `beforeEach`? No — let the tests control it. Clean `pushSubscription`, `pushConfig`, `user` in `afterEach`.

Tests to write:

1. `getVapidPublicKey generates and persists keys once` — call twice, expect same `publicKey`, `pushConfig.count() === 1`, return value is exactly `{ publicKey: 'vapid-public' }` (no `privateKey`), and a fresh `new PushService(prisma)` returns the same key.
2. `subscribe stores a subscription row with optional user agent` — assert row fields.
3. `subscribe reassigns an existing endpoint to the new user` — user A subscribes, user B subscribes same endpoint; count for that endpoint is 1 and `userId === B.id`.
4. `unsubscribe deletes only the caller's row` — user B cannot delete user A's endpoint; user A can.
5. `sendToUser is a no-op without subscriptions` — no `sendNotification` call and `pushConfig.count() === 0`.
6. `sendToUser sends the JSON payload to every device` — seed 2 subscriptions, call with `{ title: 'TaskForge', body: 'Alice commented on TFG-1 "Fix"', url: '/inbox/n1', tag: 'n1' }`; expect `sendNotification` called twice with `{ endpoint, keys: { p256dh, auth } }`, `JSON.stringify(payload)`, and options containing `vapidDetails: { subject: expect.stringMatching(/^(mailto:|https:)/), publicKey: 'vapid-public', privateKey: 'vapid-private' }` and `TTL: 86400`.
7. `sendToUser prunes subscriptions on 404 and 410` — mock `sendNotification` rejecting `{ statusCode: 410 }` (and separately 404); row deleted, promise resolves.
8. `sendToUser swallows other errors and keeps the row` — mock rejecting `{ statusCode: 500, message: 'boom' }`; row remains, promise resolves.

Run: `pnpm --filter @taskforge/api test -- --testPathPatterns=push.service`
Expected: FAIL (module `./push.service` not found).

- [ ] **Step 3: Implement `PushService` and `PushPayload`**

Create `push.types.ts` with the interface. In `push.service.ts`:

- `getOrCreateVapidKeys()` (private): read `pushConfig` singleton; if present return keys; else `webpush.generateVAPIDKeys()`, then `pushConfig.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', vapidPublicKey, vapidPrivateKey }, update: {} })`, then re-read and return the stored row's keys (so concurrent first callers converge on the same pair).
- `VAPID_SUBJECT` constant: `process.env.VAPID_SUBJECT || 'mailto:admin@taskforge.local'`.
- `subscribe` uses `pushSubscription.upsert({ where: { endpoint }, update: { userId, p256dh, auth, userAgent: userAgent ?? null }, create: { ... } })`; returns `{ subscribed: true }`.
- `unsubscribe` uses `deleteMany({ where: { userId, endpoint } })`; returns `{ subscribed: false }`.
- `sendToUser`: fetch rows by `userId`; if empty return before touching `pushConfig`; else get keys and `await Promise.all(...)` one `webpush.sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(payload), { vapidDetails: { subject: VAPID_SUBJECT, publicKey, privateKey }, TTL: 86400 })` per row. Catch per subscription: `err?.statusCode === 404 || err?.statusCode === 410` → `deleteMany({ where: { id: sub.id } })`; otherwise `Logger.warn` and continue.

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter @taskforge/api test -- --testPathPatterns=push.service`
Expected: PASS (all 8 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/api/prisma apps/api/src/push apps/api/test/setup.ts apps/api/package.json pnpm-lock.yaml
git commit -m "feat(api): add push subscription model and PushService"
```

---

## Task 2: Push HTTP API + module wiring

**Files:**

- Create: `apps/api/src/push/dto/push-subscription.dto.ts`
- Create: `apps/api/src/push/push.controller.ts`
- Create: `apps/api/src/push/push.module.ts`
- Modify: `apps/api/src/app.module.ts`
- Test: `apps/api/src/push/dto/push-subscription.dto.spec.ts`
- Test: `apps/api/src/push/push.controller.spec.ts`

**Interfaces:**

- Consumes: `PushService` from Task 1.
- Produces:
  - `SubscribePushDto { endpoint: string; keys: { p256dh: string; auth: string } }`
  - `UnsubscribePushDto { endpoint: string }`
  - `PushController` routes `GET /api/push/vapid-key`, `POST /api/push/subscribe`, `DELETE /api/push/subscribe`; `PushModule` exporting `PushService`.

- [ ] **Step 1: Write failing DTO and controller tests**

DTO spec (`dto/push-subscription.dto.spec.ts`) using `plainToInstance` + `validate` from `class-validator`:

- valid `{ endpoint: 'https://push.example.com/abc', keys: { p256dh: 'p', auth: 'a' } }` → no errors.
- rejects missing `keys`, missing `keys.auth`, empty endpoint, and non-HTTPS endpoint (`http://...`).

Controller spec with a mocked `PushService`:

- `getVapidKey()` returns `{ publicKey: 'pub' }`.
- `subscribe(dto, req)` calls `push.subscribe(req.user.id, dto, 'agent/1')` when `req.headers['user-agent'] === 'agent/1'`, returns `{ subscribed: true }`.
- `unsubscribe(dto, req)` calls `push.unsubscribe(req.user.id, dto.endpoint)`, returns `{ subscribed: false }`.

Run: `pnpm --filter @taskforge/api test -- --testPathPatterns=push`
Expected: FAIL (new files/modules missing).

- [ ] **Step 2: Implement DTOs, controller, module**

DTO validation details:

```ts
export class PushKeysDto {
  @IsString() @IsNotEmpty() p256dh: string;
  @IsString() @IsNotEmpty() auth: string;
}
export class SubscribePushDto {
  @IsUrl({ protocols: ["https"], require_protocol: true }) endpoint: string;
  @ValidateNested() @Type(() => PushKeysDto) keys: PushKeysDto;
}
export class UnsubscribePushDto {
  @IsString() @IsNotEmpty() endpoint: string;
}
```

Controller:

```ts
@Controller("api/push")
export class PushController {
  constructor(private readonly push: PushService) {}
  @Get("vapid-key") getVapidKey() {
    return this.push.getVapidPublicKey();
  }
  @Post("subscribe") subscribe(
    @Body() dto: SubscribePushDto,
    @Req() req: Request,
  ) {
    const user = (req as any).user as { id: string };
    return this.push.subscribe(user.id, dto, req.headers["user-agent"] ?? null);
  }
  @Delete("subscribe") unsubscribe(
    @Body() dto: UnsubscribePushDto,
    @Req() req: Request,
  ) {
    const user = (req as any).user as { id: string };
    return this.push.unsubscribe(user.id, dto.endpoint);
  }
}
```

`PushModule`: `controllers: [PushController]`, `providers: [PushService]`, `exports: [PushService]`. Add `PushModule` to `AppModule.imports`. No `@Public()` anywhere — global AuthGuard protects it.

- [ ] **Step 3: Run tests**

Run: `pnpm --filter @taskforge/api test -- --testPathPatterns=push`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/api/src/push apps/api/src/app.module.ts
git commit -m "feat(api): expose push subscription endpoints"
```

---

## Task 3: Deliver push from `NotificationsService`

**Files:**

- Modify: `apps/api/src/notifications/notifications.module.ts`
- Modify: `apps/api/src/notifications/notifications.service.ts`
- Test: `apps/api/src/notifications/notifications.service.spec.ts`
- Test: `apps/api/src/notifications/notifications.controller.spec.ts`

**Interfaces:**

- Consumes: `PushService.sendToUser(userId, payload)` from Task 1.
- Produces: every created inbox notification triggers one `sendToUser` call with `{ title: 'TaskForge', body: notification.summary, url: '/inbox/' + notification.id, tag: notification.id }`.

- [ ] **Step 1: Update existing specs to inject a mocked `PushService`, add failing expectations**

In both specs add a `push = { sendToUser: jest.fn().mockResolvedValue(undefined) }` provider `{ provide: PushService, useValue: push }` and `jest.clearAllMocks()` in `beforeEach`. Add tests:

- `dispatchFromActivity` on a `commented` activity: a notification row is created and `push.sendToUser` was called with `subscriber.id` and payload containing `body: <summary>`, `url: '/inbox/<created.id>'`, `tag: <created.id>`, `title: 'TaskForge'`.
- `notifyMentions` pushes the mention summary to each mentioned user.
- `notifyAssignment` pushes the assignment summary to the assignee.
- A push rejection does not fail notification creation: configure `push.sendToUser.mockRejectedValueOnce(new Error('boom'))` and expect `dispatchFromActivity` to still resolve with the notification row present. (The real `PushService` never rejects, but this pins the contract that `NotificationsService` doesn't depend on that.)

Run: `pnpm --filter @taskforge/api test -- --testPathPatterns=notifications`
Expected: FAIL (push mock never called).

- [ ] **Step 2: Wire `PushService` into `NotificationsService`**

- `NotificationsModule` imports `PushModule` (add `imports: [EventsModule, PushModule]`).
- Inject `private push: PushService` in `NotificationsService` constructor.
- Add private helper:
  ```ts
  private async pushNotification(n: { id: string; userId: string; summary: string }): Promise<void> {
    await this.push.sendToUser(n.userId, {
      title: 'TaskForge',
      body: n.summary,
      url: `/inbox/${n.id}`,
      tag: n.id,
    });
  }
  ```
- Call `await this.pushNotification(created)` immediately after each existing `this.events.emit('notification:created', ...)` — in `dispatchFromActivity`'s loop, `notifyMentions`'s loop, and `notifyAssignment`. Use the fetched `created` row (it has `id`, `userId`, `summary`).

- [ ] **Step 3: Run tests**

Run: `pnpm --filter @taskforge/api test -- --testPathPatterns=notifications`
Expected: PASS. Also run `pnpm --filter @taskforge/api test -- --testPathPatterns=mcp` since MCP specs may compile `NotificationsService` via module — fix any provider wiring they need the same way.

- [ ] **Step 4: Commit**

```bash
git add apps/api/src/notifications
git commit -m "feat(api): send web push for inbox notifications"
```

---

## Task 4: Service worker push + click handlers

**Files:**

- Modify: `apps/web/src/sw.js`
- Test: `apps/web/src/sw.test.ts`

**Interfaces:**

- Consumes payload shape `{ title, body, url, tag }` from Task 3.
- Produces: `push` listener showing a notification with `icon: '/icons/pwa-192.png'`, `tag`, `data: { url }`; `notificationclick` listener closing the notification and focusing/navigating an existing same-origin window or calling `self.clients.openWindow(target)`.

- [ ] **Step 1: Write failing worker-behavior tests**

Keep the existing source-text tests (no `fetch`, no workbox, keeps `skipWaiting`/`clients.claim`). Add a harness that evaluates the worker with a fake `self`:

```ts
function loadWorker() {
  const listeners: Record<string, (event: any) => void> = {};
  const self = {
    __WB_MANIFEST: [],
    skipWaiting: vi.fn(),
    addEventListener: (type: string, fn: (event: any) => void) => {
      listeners[type] = fn;
    },
    clients: {
      claim: vi.fn(),
      matchAll: vi.fn().mockResolvedValue([]),
      openWindow: vi.fn().mockResolvedValue(null),
    },
    registration: { showNotification: vi.fn().mockResolvedValue(undefined) },
    location: { origin: "https://tf.test" },
  };
  new Function("self", sw)(self);
  return { self, listeners };
}
```

Tests:

1. `push shows a notification built from the JSON payload` — dispatch `listeners.push({ data: { json: () => payload }, waitUntil: (p) => waits.push(p) })`; await `Promise.all(waits)`; expect `showNotification` called with `'TaskForge'` and objectContaining `{ body: 'Alice commented', tag: 'n1', data: { url: '/inbox/n1' } }`.
2. `push falls back to defaults on empty data` — `event.data = null`; expect `showNotification` called with `'TaskForge'` and `data: { url: '/inbox' }`.
3. `notificationclick opens the inbox URL when no window exists` — no clients; expect `notification.close()` called and `self.clients.openWindow('https://tf.test/inbox/n1')`.
4. `notificationclick focuses and navigates an existing same-origin window` — `clients.matchAll` resolves `[{ url: 'https://tf.test/boards', focus: vi.fn(), navigate: vi.fn() }]`; expect `focus`, then `navigate('https://tf.test/inbox/n1')`, and `openWindow` not called.

Run: `pnpm --filter @taskforge/web test -- src/sw.test.ts`
Expected: FAIL (no push/notificationclick listeners).

- [ ] **Step 2: Implement handlers in `sw.js`**

Keep the top comment, updating it to note that `push`/`notificationclick` are the only additions and the worker still never handles network requests. Append after the `activate` listener:

```js
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const options = {
    body: payload.body || "",
    icon: "/icons/pwa-192.png",
    tag: payload.tag,
    data: { url: payload.url || "/inbox" },
  };
  event.waitUntil(
    self.registration.showNotification(payload.title || "TaskForge", options),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(
    event.notification.data?.url || "/inbox",
    self.location.origin,
  ).href;
  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const sameOrigin = windowClients.filter(
        (c) => new URL(c.url).origin === self.location.origin,
      );
      const existing =
        sameOrigin.find((c) => c.url === target) ?? sameOrigin[0];
      if (existing) {
        await existing.focus();
        if (existing.url !== target && "navigate" in existing) {
          try {
            await existing.navigate(target);
          } catch {
            // Navigation not allowed for this window; leave it focused.
          }
        }
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
```

Do not use bare `clients` (the test fake attaches `clients` to `self` only).

- [ ] **Step 3: Run tests + build**

Run: `pnpm --filter @taskforge/web test -- src/sw.test.ts`
Expected: PASS (existing passthrough tests + new behavior tests).
Run: `pnpm --filter @taskforge/web build`
Expected: build succeeds and `dist/sw.js` contains the `push` handler (workbox injectManifest still accepts the marker).

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/sw.js apps/web/src/sw.test.ts
git commit -m "feat(web): handle push and notification clicks in service worker"
```

---

## Task 5: Web push helpers + API client

**Files:**

- Modify: `apps/web/src/types/index.ts` (add `PushSubscriptionInput`)
- Modify: `apps/web/src/hooks/api.ts` (add `api.push`)
- Create: `apps/web/src/lib/push.ts`
- Test: `apps/web/src/lib/push.test.ts`
- Test: `apps/web/src/hooks/api.test.ts`

**Interfaces:**

- Consumes: `api` request helper; Task 2 endpoints.
- Produces:

  ```ts
  export type PushState =
    | "unsupported"
    | "needs-install"
    | "unavailable"
    | "denied"
    | "unsubscribed"
    | "subscribed";

  export function urlBase64ToUint8Array(base64Url: string): Uint8Array;
  export function isIosDevice(): boolean;
  export function isStandalonePwa(): boolean;
  export function pushSupported(): boolean;
  export function getPushState(): Promise<PushState>;
  export function enablePush(): Promise<void>;
  export function disablePush(): Promise<void>;
  export function clearPushSubscription(): Promise<void>;
  export function unsubscribeThisDeviceSilently(): Promise<void>;
  ```

  `api.push`: `vapidKey(): Promise<{ publicKey: string }>`, `subscribe(data: PushSubscriptionInput): Promise<{ subscribed: boolean }>`, `unsubscribe(endpoint: string): Promise<{ subscribed: boolean }>`.

- [ ] **Step 1: Write failing tests**

`hooks/api.test.ts` additions (follow existing `global.fetch` mocking):

- `api.push.vapidKey()` GETs `/push/vapid-key`.
- `api.push.subscribe({ endpoint, keys })` POSTs JSON to `/push/subscribe`.
- `api.push.unsubscribe(endpoint)` sends DELETE to `/push/subscribe` with JSON `{ endpoint }`.

`lib/push.test.ts` (`vi.mock('@/hooks/api', ...)` exposing `api.push`):

- `urlBase64ToUint8Array` converts `'AQID'` → `[1, 2, 3]` and handles URL-safe characters/padding.
- `getPushState` returns `'needs-install'` when user agent is iPhone and not standalone, even if PushManager is missing.
- `getPushState` returns `'unsupported'` on a non-iOS browser without `serviceWorker`/`PushManager`/`Notification`.
- `getPushState` returns `'unavailable'` when APIs exist but `navigator.serviceWorker.getRegistration()` resolves `undefined`.
- `getPushState` returns `'denied'` when permission is `'denied'`.
- `getPushState` returns `'unsubscribed'`/`'subscribed'` from `registration.pushManager.getSubscription()`.
- `enablePush` requests permission, fetches the VAPID key, calls `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array })`, and POSTs `{ endpoint, keys }` via `api.push.subscribe`.
- `enablePush` throws `'Notifications are blocked in your browser settings.'` when permission is `'denied'`.
- `disablePush` calls `api.push.unsubscribe(endpoint)` then `subscription.unsubscribe()`.
- `unsubscribeThisDeviceSilently` swallows a failing API call and still unsubscribes the browser subscription.

Run: `pnpm --filter @taskforge/web test -- src/lib/push.test.ts src/hooks/api.test.ts`
Expected: FAIL.

- [ ] **Step 2: Add types, API methods, and `lib/push.ts`**

In `types/index.ts`:

```ts
export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
```

In `hooks/api.ts`, import the type and add a `push` section:

```ts
push: {
  vapidKey: () => request<{ publicKey: string }>('/push/vapid-key'),
  subscribe: (data: PushSubscriptionInput) =>
    request<{ subscribed: boolean }>('/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  unsubscribe: (endpoint: string) =>
    request<{ subscribed: boolean }>('/push/subscribe', {
      method: 'DELETE',
      body: JSON.stringify({ endpoint }),
    }),
},
```

Implementation notes for `lib/push.ts`:

- `urlBase64ToUint8Array`: replace `-`→`+`, `_`→`/`, pad with `=` to a multiple of 4, `atob`, map char codes into `Uint8Array`.
- `isIosDevice`: `/iPad|iPhone|iPod/.test(navigator.userAgent)`.
- `isStandalonePwa`: `window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true`.
- `pushSupported`: `'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window`.
- `getPushState` order: iOS non-standalone → `needs-install`; !pushSupported → `unsupported`; `await navigator.serviceWorker.getRegistration()` falsy → `unavailable`; `Notification.permission === 'denied'` → `denied`; existing subscription → `subscribed`; else `unsubscribed`. Use `getRegistration()` (not `serviceWorker.ready`) so dev mode resolves instead of hanging.
- `enablePush`: `Notification.requestPermission()`; throw blocked/not-granted errors on non-`granted`; get registration (throw `'Service worker is not registered'` if missing); `api.push.vapidKey()`; reuse existing subscription or `registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource })`; take `endpoint` + `toJSON().keys.{p256dh,auth}` from the subscription and call `api.push.subscribe(...)`.
- `disablePush`: get registration + subscription; if no subscription return; `await api.push.unsubscribe(sub.endpoint); await sub.unsubscribe();`.
- `clearPushSubscription`: best-effort local `sub.unsubscribe()` only, all errors swallowed.
- `unsubscribeThisDeviceSilently`: get registration/sub; if none return; try `api.push.unsubscribe(sub.endpoint)` (swallow), then try `sub.unsubscribe()` (swallow).

- [ ] **Step 3: Run tests**

Run: `pnpm --filter @taskforge/web test -- src/lib/push.test.ts src/hooks/api.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/web/src/lib/push.ts apps/web/src/lib/push.test.ts apps/web/src/types/index.ts apps/web/src/hooks/api.ts apps/web/src/hooks/api.test.ts
git commit -m "feat(web): add push subscription helpers and API client"
```

---

## Task 6: Account push card + logout cleanup

**Files:**

- Create: `apps/web/src/components/push-notifications-card.tsx`
- Create: `apps/web/src/components/push-notifications-card.test.tsx`
- Modify: `apps/web/src/pages/account-page.tsx`
- Modify: `apps/web/src/contexts/auth-context.tsx`
- Test: `apps/web/src/contexts/auth-context.test.tsx`

**Interfaces:**

- Consumes: `getPushState`, `enablePush`, `disablePush`, `unsubscribeThisDeviceSilently`, `clearPushSubscription` from Task 5.
- Produces: `<PushNotificationsCard />` renderable in the Account page with no props.

- [ ] **Step 1: Write failing component and auth-context tests**

`push-notifications-card.test.tsx` mocks `@/lib/push` and `sonner`, uses `userEvent`:

- `needs-install` state renders copy mentioning Home Screen and has no `switch` role.
- `unsupported`, `unavailable`, `denied` each render their state copy and no switch.
- `unsubscribed` renders an unchecked switch named `Notifications on this device`; clicking it calls `enablePush`, shows success toast, and refreshes state to `subscribed` (mock `getPushState` to return subscribed on second call).
- `subscribed` renders a checked switch; clicking calls `disablePush` and shows success toast.
- `enablePush` rejection shows error toast and refreshes state.

`auth-context.test.tsx`: add `vi.mock('@/lib/push', () => ({ unsubscribeThisDeviceSilently: vi.fn().mockResolvedValue(undefined), clearPushSubscription: vi.fn().mockResolvedValue(undefined) }))`. New tests:

- logout calls `unsubscribeThisDeviceSilently` before `api.auth.logout` (use call order array in mock implementations).
- logout still clears the token, clears user, and navigates to `/login` if `unsubscribeThisDeviceSilently` resolves (it never rejects by contract; wrap the call in try/catch anyway).
- a 401 during startup/current-user fetch calls `clearPushSubscription`.

Run: `pnpm --filter @taskforge/web test -- src/components/push-notifications-card.test.tsx src/contexts/auth-context.test.tsx`
Expected: FAIL (component missing; push not called on logout).

- [ ] **Step 2: Implement the card and wire the Account page**

`push-notifications-card.tsx`:

- `const [state, setState] = useState<PushState | null>(null)` loaded in an effect via `getPushState().then(setState).catch(() => setState('unsupported'))`.
- Render a `Card` with `CardHeader` title `Push Notifications`, description `Get a notification when something lands in your inbox, even when TaskForge isn't open.`
- In `CardContent`, pick copy by state:
  - `null`: small muted `Checking…` text.
  - `needs-install`: "On iPhone and iPad, add TaskForge to your Home Screen first, then open it from there and enable notifications."
  - `unsupported`: "This browser does not support push notifications."
  - `unavailable`: "Push notifications are available in the installed app or a production build."
  - `denied`: "Notifications are blocked for this site. Allow them in your browser settings, then reload."
  - `unsubscribed` / `subscribed`: a flex row with `<Label htmlFor="push-notifications-toggle">Notifications on this device</Label>` and `<Switch id="push-notifications-toggle" checked={state === 'subscribed'} disabled={busy} onCheckedChange={handleToggle} />`, plus muted helper "Applies to this device only. Enable it on each device you use."
- `handleToggle(checked: boolean)` is async: set busy; `await (checked ? enablePush() : disablePush())`; `toast.success(checked ? 'Push notifications enabled on this device' : 'Push notifications disabled on this device')`; on error `toast.error('Could not update push notifications', { description: err instanceof Error ? err.message : 'Unknown error' })`; finally refresh with `getPushState()`, set busy false. Wrap refresh in try/catch.
- Use design-system primitives/tokens only; no hardcoded colors.

In `account-page.tsx`, render `<PushNotificationsCard />` after the Change Password card and before the Admin card.

- [ ] **Step 3: Implement logout cleanup in `auth-context.tsx`**

- Import `{ clearPushSubscription, unsubscribeThisDeviceSilently }` from `@/lib/push`.
- In `logout`, before `api.auth.logout()` (while the token is still valid):
  ```ts
  try {
    await unsubscribeThisDeviceSilently();
  } catch {
    // best effort — never block logout
  }
  ```
- In `handleUnauthorized`, call `void clearPushSubscription();` alongside the token/socket reset.

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @taskforge/web test -- src/components/push-notifications-card.test.tsx src/contexts/auth-context.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/push-notifications-card.tsx apps/web/src/components/push-notifications-card.test.tsx apps/web/src/pages/account-page.tsx apps/web/src/contexts/auth-context.tsx apps/web/src/contexts/auth-context.test.tsx
git commit -m "feat(web): add per-device push toggle and logout cleanup"
```

---

## Task 7: Documentation + full verification

**Files:**

- Modify: `AGENTS.md`

**Interfaces:**

- Consumes: everything above.
- Produces: a "Push notifications" section in AGENTS.md and verified green runs.

- [ ] **Step 1: Add the AGENTS.md section**

Document, in the existing terse style after the PWA or Email section:

- Native Web Push with VAPID; no external provider; keypair auto-generated in `push_config` (private key never returned by any endpoint); separate from `Settings` so key generation can't create a pre-onboarding settings row.
- Endpoints: `GET /api/push/vapid-key`, `POST`/`DELETE /api/push/subscribe`; `PushSubscription` is one row per device endpoint, unique endpoint, reassigned on re-subscribe.
- Delivery: `NotificationsService` pushes every inbox notification (commented/moved/mentioned/assigned) with body = summary, url `/inbox/:notificationId`, tag = notification id; 404/410 prunes subscription, other errors logged/swallowed; always pushes even with an open tab.
- Web: `lib/push.ts` state machine; Account → Push Notifications toggle per device; logout unsubscribes; `sw.js` now handles `push` + `notificationclick` but **still has no `fetch` handler/cache** — `sw.test.ts` enforces both the passthrough contract and the handler behavior.
- Requirements/caveats: HTTPS secure context (localhost is fine); iOS 16.4+ only with Home Screen install; `vite dev` has no service worker, so test with `pnpm build` + API serving the built SPA; wiping the DB rotates VAPID keys and devices must re-enable; optional `VAPID_SUBJECT` env (default `mailto:admin@taskforge.local`).
- Mention the migration name `add_push_subscriptions`.

- [ ] **Step 2: Run full verification**

Run each and paste the actual result:

```bash
pnpm --filter @taskforge/api test
pnpm --filter @taskforge/web test
cd apps/web && npx tsc --noEmit
pnpm --filter @taskforge/api build
pnpm --filter @taskforge/web build
pnpm format:check
```

Expected:

- API tests all pass.
- Web tests all pass.
- `tsc --noEmit` shows no new errors beyond the 4 pre-existing ones (if unsure, compare against a baseline run before the branch).
- Both builds succeed; `apps/web/dist/sw.js` includes `push` and `notificationclick` listeners.
- Formatting check passes; if not, run `pnpm format` and re-check.

- [ ] **Step 3: Commit**

```bash
git add AGENTS.md
git commit -m "docs: document web push notifications"
```

---

## Self-review notes

- **Spec coverage:** native VAPID push (Tasks 1–3), iOS install-first state (Tasks 5–6), per-device opt-in (Tasks 5–6), service worker push/click without violating passthrough (Task 4), zero admin setup (Task 1 `PushConfig`), logout/shared-browser cleanup (Task 6), docs (Task 7). No provider option built, matching decision.
- **Type consistency:** `PushPayload` fields (`title`, `body`, `url`, `tag`) match producer (Task 3), transport (Task 1), and SW consumer (Task 4). `PushState` names match card copy mapping (Task 6). Endpoint paths/methods match API client (Task 5), controller (Task 2), and AGENTS.md (Task 7).
- **Review Focus:** each line maps to the task tests listed in that section.
