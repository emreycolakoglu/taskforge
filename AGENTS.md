# TaskForge — Agent Guide

## Project

Full-stack Kanban task board for humans and AI agents. Three interfaces from one NestJS server: REST API (`/api/*`), MCP JSON-RPC endpoint (`/api/mcp`), and a React SPA. SQLite via Prisma. WebSocket events on `/ws`.

## Monorepo

Turborepo + pnpm workspaces. Two apps, no shared packages yet:

| Package          | Path        | Stack                                                             |
| ---------------- | ----------- | ----------------------------------------------------------------- |
| `@taskforge/api` | `apps/api/` | NestJS 11, Prisma 6, SQLite, Socket.IO, CommonJS, `strict: false` |
| `@taskforge/web` | `apps/web/` | React 19, Vite 6, Tailwind 4, shadcn/ui, ESM, `strict: true`      |

Run commands for a single package from root: `pnpm --filter @taskforge/api <cmd>`

## Setup (order matters)

Requires Node 24 LTS — the root `package.json` `engines` field declares `>=24` (pnpm warns rather than fails on a mismatch, and CI runs 24).

```bash
pnpm install
cd apps/api && pnpm prisma:generate && pnpm prisma:migrate
pnpm dev          # API on :3000, Web on :5173 (proxies /api and /ws to :3000)
```

The API will crash if Prisma client hasn't been generated. The web app needs the API running for data.

## Workflow

Direct pushes to `main` are fine for solo development — no PR required. Just make sure tests pass (`pnpm --filter @taskforge/api test` and `pnpm --filter @taskforge/web test`) before pushing. CI will still run on `main` pushes via `ci.yml`.

## Commands

| What                 | Command                                                                  |
| -------------------- | ------------------------------------------------------------------------ |
| Dev (both apps)      | `pnpm dev`                                                               |
| Build all            | `pnpm build`                                                             |
| Lint all             | `pnpm lint`                                                              |
| API tests (Jest)     | `pnpm --filter @taskforge/api test`                                      |
| Single API test      | `pnpm --filter @taskforge/api test -- --testPathPatterns=boards.service` |
| Web tests (Vitest)   | `pnpm --filter @taskforge/web test`                                      |
| Single web test      | `cd apps/web && npx vitest run src/hooks/api.test.ts`                    |
| Prisma generate      | `pnpm db:generate`                                                       |
| Prisma migrate       | `pnpm db:migrate` (use `-- --name <desc>` to create new migrations)      |
| Docker build         | `pnpm docker:build`                                                      |
| Regenerate PWA icons | `pnpm --filter @taskforge/web icons`                                     |
| Format all           | `pnpm format` (prettier --write .)                                       |
| Check formatting     | `pnpm format:check` (prettier --check .)                                 |

## Formatting

Prettier is the canonical formatter, configured in `.prettierrc.json` (single quotes, semicolons, trailing commas, print width 100). Run `pnpm format` before committing, or at least `pnpm format:check` to verify. `.prettierignore` excludes `node_modules`, build output, `apps/web/public` + `apps/web/assets` (generated PWA icons), `docs/task-detail` + `docs/task-board` (captured HTML/CSS artifacts), and `.hermes`. The whole repo is already formatted — keep it that way; do not hand-format around prettier.

## CI/CD

GitHub Actions workflows in `.github/workflows/`:

- **`ci.yml`** — runs on PRs and pushes to `main`: installs deps, generates Prisma client, runs API + web tests, verifies Docker build compiles (no push).
- **`release.yml`** — triggered by `ci` succeeding on `main` via `workflow_run`: bumps a semver tag (`vX.Y.Z`), builds multi-arch (amd64 + arm64) images, pushes to Docker Hub under `emreyc/taskforge` with tags `:latest`, `:X.Y.Z`, `:X.Y`, `:X`, `:sha-<short>`.

Required secrets: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN`.

Schema migrations run automatically on container startup via `apps/api/docker-entrypoint.sh` (runs `prisma migrate deploy` then `exec`s into node). To ship a schema change: run `pnpm --filter @taskforge/api prisma:migrate -- --name <desc>` locally, commit the new migration file, push to main.

## Gotchas

- **API `strict: false`** — the NestJS app deliberately does not use TypeScript strict mode (decorator metadata requires it). Do not add `strict: true` to `apps/api/tsconfig.json`.
- **API compiles with `lib: ES2022`** while `target` stays `ES2021`. `@types/node` 24 removed the `compatibility/indexable.d.ts` shim that used to declare `Array.prototype.at` for old libs, so the API specs only type-check with ES2022 libs. Don't lower it back to ES2021.
- **API is CommonJS, Web is ESM** — module resolution differs. Don't copy import patterns between apps.
- **PrismaModule is `@Global()`** — no need to import it into feature modules.
- **Authentication is global and on by default** — `AuthModule` binds `AuthGuard` as an `APP_GUARD`, so _every_ route requires an `Authorization: Bearer <token>` matching a live `Session` row unless it carries `@Public()`. Tokens are opaque `crypto.randomUUID()` session tokens (not JWTs); passwords are bcrypt cost 12. `@Admin()` gates admin-only routes on `user.role`. The public surface is small and deliberate: `auth/status`, `auth/onboard`, `auth/login`, `auth/forgot-password`, `auth/reset-password`, `auth/signup/:token`, two settings routes, and `public/tasks/:identifier/:number`.
- **Per-board authorization is write-gating only** — the `Member` model (`admin`/`member`/`viewer`) is enforced for **writes**: board update/delete (`BoardsService.assertBoardAdmin`), labels create/update/delete, statuses create/update/reorder/delete, and member management (`MembersService`). Global admins (`user.role === 'admin'`) pass every board gate; a board with zero admin Member rows ("legacy board") allows all writes as a fallback. **Reads are not scoped** — any authenticated user can read any board, task, comment, or label. `viewer` role is stored but gives no read restriction.
- **No ESLint config file** — lint scripts reference `eslint` but it's not installed in either app. `pnpm lint` will fail. CI does not run lint.
- **Dependencies are held at the newest patch/minor, not the newest major** — the `chore/dependency-update` pass keeps Nest on 11, Prisma on 6, Vite on 6, Vitest on 4, Zod on 3, TypeScript on 5, React on 19. Do not run `pnpm update --latest -r`; majors get their own assessment. Two things that pass exists to protect: `mcp-server.factory.ts` widens `inputSchema` to `any` because `@modelcontextprotocol/sdk` ≥ 1.32 makes `registerTool`'s generic recurse (TS2589), and `apps/api/jest.config.js` maps `^@prisma/client$` to `<rootDir>/node_modules/@prisma/client` — pinning the hashed `.pnpm` path there silently breaks every API test the moment the peer TypeScript version changes.
- **The web build does NOT typecheck** — `@taskforge/web`'s `build` script is bare `vite build`, which only transpiles. A passing build proves nothing about types. Run `cd apps/web && npx tsc --noEmit` explicitly. Note it currently reports **4 pre-existing errors** — check the count hasn't grown rather than expecting zero.
- **Board identifiers must be exactly 3 uppercase letters** — enforced by a `Matches` rule in `CreateBoardDto`. `TF` is rejected; `TFG` is fine.
- **CI gates releases** — `release.yml` triggers via `workflow_run` on `ci` success. A broken main push won't publish to Docker Hub.
- **`packages/` directory doesn't exist yet** — the workspace config includes it, but nothing is there.
- **SQLite DB is gitignored** — `*.db` and `*.db-journal` are in `.gitignore`.
- **SQLite persistence requires a named volume** — the DB lives at `/data/taskforge.db` inside the container. Without a named volume mounted at `/data` (or a bind mount), redeploying wipes the DB. The Dockerfile declares `VOLUME ["/data"]` for anonymous-volume safety, but real persistence needs an explicit named volume. See `docker-compose.yml` for the pattern.
- **API serves the SPA in production** — `main.ts` uses `useStaticAssets` pointing to `../../web/dist` with SPA fallback.
- **Migrations run on container startup** — `docker-entrypoint.sh` runs `prisma migrate deploy` before starting the app. The old `ensureSchema` method in `PrismaService` was removed; schema management is now the entrypoint's job, not the app's.
- **Frontend must follow `design.md`** — read it before any `apps/web/` change; use the defined tokens, not hardcoded colors or ad-hoc styling.
- **MCP `attachments_upload` needs the raised express json limit** (`main.ts`, `2mb`) — reverting it to default silently caps uploads at ~74KB with an opaque body-parser error.
- Always use kebap-case filenames
- Always write unit tests
- Always write helpful little docs for the future guy

## Design System

**Required reading for all frontend work.** Before writing or modifying any code in `apps/web/`, read [`design.md`](./design.md) and conform to its tokens, component guidance, and do's/don'ts. The design system is the source of truth for colors, typography, spacing, radius, shadows, and component styling — do not improvise alternatives.

The web UI follows the Linear "midnight command deck" design system — dark-only, near-black canvas, one rationed Acid Lime accent, Inter Variable + JetBrains Mono typography, inset-border elevation. Token mappings live in `apps/web/src/index.css` (`:root` + `@theme inline`). Key rules that are easy to violate:

- Acid Lime (`--primary`) is for exactly one primary CTA per screen — never decorative, never for borders/hover/highlights.
- No gradients on UI surfaces. No bright fills on cards — use Obsidian/Charcoal with border-defined edges.
- Inter Variable weights cap at 590 — never 700+. Use JetBrains Mono (`font-mono`) for IDs, code, timestamps, keyboard hints.
- Cards get depth from 1px inset Graphite border + soft drop shadow, not fills.
- No new accent colors — palette is Lime + Indigo + semantic (Emerald/Crimson/Cyan) only.

## Planning → TaskForge

Every planning result — whether from a brainstorming session, a written plan, a design doc, or any other planning artifact — must be turned into TaskForge tasks via the TaskForge MCP tools (e.g. `taskforge_boards_create`, `taskforge_tasks_create`). Do not leave planning output as prose only; persist it as boards, lists, and tasks so progress is trackable. One board per plan, one task per actionable item, with relations (`taskforge_relations_create`) to capture blocking dependencies where they matter.

## Architecture

**API** (`apps/api/src/`): Each domain (`auth`, `boards`, `statuses`, `tasks`, `comments`, `labels`, `relations`, `activity`, `subscriptions`, `notifications`, `settings`, `public`, `mcp`, `events`, `prisma`) is a NestJS module with `controller.ts`, `service.ts`, `module.ts`, `service.spec.ts`, and `dto/` subfolder.

**MCP service** routes via `resource_action` pattern parsed from the JSON-RPC method field (e.g., `boards_list`, `tasks_create`).

**Events**: `EventsService` (an RxJS `Subject`, not EventEmitter2) broadcasts changes via the WebSocket gateway. Both REST controllers and MCP service call `events.emit()`. Scoping is opt-in by the emitter: `emit(event, data, boardId?)` without a `boardId` broadcasts to every **authenticated** socket (the gateway's `authed` room, joined on successful `auth`) — never `server.emit`, which would reach sockets still inside the 5s auth window.

**Web** (`apps/web/src/`): Path alias `@/` → `src/`. Components in `components/`, UI primitives in `components/ui/` (shadcn, `radix-nova` style). Routes are declared inline in `app.tsx`: `/`, `/board/:id`, `/board/:id/settings`, `/board/:boardId/task/:taskId`, `/projects`, `/projects/:projectId`, `/doc/:docId`, `/tasks`, `/settings`, `/account`, `/inbox`, plus the unauthenticated `/login`, `/signup/:token`, `/onboarding` and `/public/:identifier/:number`.

## Public task sharing

A task can be published to a read-only page reachable without a session. The model is **publication, not a secret link**: the URL is the task's real identity (`/public/TFG/123`), so it is enumerable on purpose, and un-publishing means the page 404s from that moment on — it does not rotate the address.

- **Toggle**: `PUT`/`DELETE /api/tasks/:id/publish` → `TasksService.setPublic`. Deliberately _not_ a field on `UpdateTaskDto`, because `update()`'s activity diff uses truthy checks (`if (dto.title && …)`) and would silently fail to log `isPublic: false` — and because a DTO field would let MCP's generic `tasks_update` publish a task as a side effect. Writes `published`/`unpublished` Activity rows. Rejects bot sessions (`session.bot`).
- **Read**: `GET /api/public/tasks/:identifier/:number` → `PublicService`, marked `@Public()`. Hand-built `select` — **never** `include` — so `assignee.email`, `role` and the nested board can't ride along. Returns 404 for both "no such task" and "not published", so the two are indistinguishable.
- **Payload is curated**: taskNumber, title, description, status, priority, labels, comments, assignee display name. Activity, sub-tasks, parent and relations are omitted **by design** — publishing one task must not disclose the titles of tasks nobody published.
- **Frontend**: `pages/public-task-page.tsx`, mounted in `app.tsx` _above_ `AuthProvider` (not exempted from inside it) so no redirect, `/auth/status` call, or `SidebarLayout` can touch it. It fetches through `hooks/public-api.ts`, never `hooks/api.ts` — the shared client clears the token and redirects to `/login` on any 401, which would log a signed-in colleague out just for opening a public link.
- **Not indexed**: `index.html` carries `<meta name="robots" content="noindex, nofollow">` and `public/robots.txt` disallows everything. Enumeration takes intent; a search hit takes none.

## Email (SMTP)

Admins configure SMTP in Settings → Email; the fields live on the `Settings` singleton row (`smtpHost`, `smtpPort`, `smtpUsername`, `smtpPassword`, `smtpFromEmail`, `smtpFromName`, `smtpSecure`). The password is write-only — GET/PUT return a `smtpPasswordSet` boolean instead.

- **Sending**: `MailerService` (`apps/api/src/mailer/`) builds a nodemailer transport per send (no cached connection) and throws `BadRequestException('SMTP is not configured')` when `smtpHost` is unset.
- **Test send**: `POST /api/settings/test-email` (`@Admin`) validates the config and surfaces SMTP errors verbatim.
- **Invites**: `POST /api/auth/invite` with `recipientEmail` generates the token, awaits the send, and persists the row only on success (no orphan tokens). The invite link origin is the `APP_ORIGIN` env (default `http://localhost:5173`) — **container deploys must set `APP_ORIGIN`**, or emailed invite links point at localhost.

## Password reset

`POST /api/auth/forgot-password` always returns `{ success: true }` — unknown
email, the 60s per-user cooldown, and an unconfigured SMTP server are
indistinguishable from the outside. Reset tokens are stored as `sha256(raw)` in
`password_reset_tokens`, single-use, 1h expiry; the raw token exists only in the
emailed link (`${APP_ORIGIN}/reset-password/<token>`). A successful reset
(`POST /api/auth/reset-password`) revokes **every** session for the user —
bots included — so no pre-existing session survives a password change. The
web pages (`/forgot-password`, `/reset-password/:token`) are public routes and
ride `AuthProvider`'s `isPublicAuthRoute` escape hatch.

## Saved views

Users can persist a board's filter/group/sort/layout state as named views. The `View` row stores its creator in `userId` for both kinds; `isShared` picks the audience.

- **Model**: personal views are visible only to their creator; shared views are visible to everyone on the board. Personal views are creator-only (no admin override); shared views can be written (update/delete) by their creator or a board admin (`ViewsService`). Legacy boards (zero Member rows) allow shared-view writes for all users.
- **REST**: `GET /api/boards/:boardId/views`, `GET/POST /api/views`, `PATCH/DELETE /api/views/:id` → `views/` module. Also `views_*` MCP tools.
- **Web**: `hooks/use-views.ts` (React Query `['views', boardId]`), `lib/apply-view.ts` (filter/group/sort engine), `hooks/use-view-state.ts` (active view selection, `?view=` URL param + localStorage fallback), `view-selector` + `save-view-dialog` components, socket `view:created/updated/deleted` invalidation in `hooks/use-socket.ts`.

## Projects

Workspace-level containers that group tasks from **any** board into a lightweight roadmap (v2 —
v1 was board-scoped; the `boardId` column is gone). The `Project` row carries `name`,
`description?`, `icon` (default 📦), `leadId?`, `status`
(`planned`/`started`/`completed`/`paused`/`canceled`), `completedAt?`, `startDate?`, `targetDate?`,
a float `position` (append = global max+1) and `nextDocNum` (its own document counter). Tasks link
via nullable `projectId` (FK SetNull).

- **REST**: `GET/POST /api/projects`, `GET/PUT/DELETE /api/projects/:id` → `projects/` module. The
  list carries `progress { total, completed }` per project (grouped queries, no N+1);
  `GET /api/projects/:id` embeds the project's tasks across boards plus
  `{ total, completed, byStatus }`. `PUT` accepts `null` for `startDate`/`targetDate`/`leadId`/
  `description` to clear them (they used to become 1970); an unknown `leadId` is a 400.
- **Gating = all members**: any authenticated human may create/update/delete. No board-admin gate,
  no `MembersService`. Bot sessions are rejected on **REST only** — `ProjectsController.actor()`
  folds `req.session.bot` into the user shape and `ProjectsService` throws. MCP passes no bot flag on
  purpose: agents managing projects over MCP is intended. Reads are unscoped.
- **Progress counts only `status.type === 'done'`** — other terminal types (cancel, duplicate) do not
  contribute to `completed`. `completedAt` is stamped when status moves to `completed` and cleared on
  leaving; untouched when status doesn't change.
- **THE projectId gotcha (twice over)**: `TasksService.update` and MCP `tasks_update` must handle
  `projectId` with `!== undefined` checks and `=== null` comparisons — a truthy gate would silently
  drop both the write and the activity log for un-assign, the same bug class as publish-on-UpdateTaskDto
  (regression pinned in tests). Activity reads `removed from project` / `added to project: <name>`.
  Any task may link to any project (the v1 same-board rule is deleted from both mirrors).
- **No cross-board moves**: `move()`/`update()` (REST + MCP) reject a `statusId` from another board
  with 400 `Status belongs to a different board`. Task numbers, labels and doc numbers are
  board-scoped, so re-boarding would change a task's identity — deliberately not supported.
- **Socket — all project events are global** (`emit` with no room ⇒ every socket), because project
  pages join no board room: `project:created/updated/deleted`, and `task.project.updated`
  (`{ ...task, previousProjectId }`) fired when a task's project changes, when a project-linked task
  is created/deleted/moved (status or position), and on the `duplicate_of` auto-move — the detail
  page groups tasks by status, so moves must refresh it. Web handlers invalidate `['projects']` and
  `['projects', id]`.
  `project:updated/deleted` also invalidate `['tasks']` and `['boards']` (task payloads embed the
  project). Status and board deletes emit `task.project.updated` for each cascaded linked task.
- **Project documents**: a `Document` belongs to exactly one task **or** one project (XOR,
  `BadRequestException` otherwise). Project docs have `boardId`/`taskId` null, number from
  `Project.nextDocNum` (shown `D-<n>`), write **no** Activity rows (`Activity.taskId` is required),
  cannot be published (`setPublic` → 400 — the public URL is board-identifier-addressed), and emit
  `document:*` globally with `projectId`. REST: `GET/POST /api/projects/:projectId/documents`; MCP
  `documents_create` takes `taskId` **or** `projectId`, `documents_list` filters by `projectId`.
  Any authenticated user may write them and upload attachments to them.
- **Project delete** deletes its documents and their attachments first (Document.projectId is
  SetNull, which would leave subject-less docs), then the project; tasks survive with
  `projectId = null`.
- **MCP**: `projects_list | get | create | update | delete` (no `boardId` anywhere); `projectId` rides
  `tasks_create` / `tasks_update`; MCP task payloads embed `project {id, name, icon}`.
- **Web**: global routes `/projects` and `/projects/:projectId` (top-level sidebar item next to
  Boards); `hooks/use-projects.ts`. Detail page: Tasks | Documents tabs (`?tab=documents`); the Tasks
  tab is a list grouped by status. "Add task" uses `CreateTaskDialog`'s board-picker mode
  (`boards`/`boardId`/`onBoardChange` props). `EditProjectDialog` edits every field and deletes; it
  diffs against an open-time snapshot so a concurrent socket update isn't reverted on save. Lead and
  assignee share `components/user-select.tsx`. Task detail has a Project row with an "Open project"
  chevron. Docs open at the global `/doc/:docId` route; `DocumentEditorPage` derives its links from
  the loaded doc (project docs: back to project, no Publish).

## Attachments

Polymorphic file attachments on tasks, comments, and documents. Local disk storage behind a
`StorageDriver` interface (`apps/api/src/storage/`); the driver is picked by `STORAGE_DRIVER` env
(`s3` throws "not yet implemented"). Objects live under `ATTACHMENTS_DIR` (default
`<cwd>/data/attachments`; Dockerfile + compose set `/data/attachments` under the `/data` volume).

- **Payloads carry an `attachments` metadata list, not Prisma includes** — the Attachment model
  links subjects by the `(subjectType, subjectId)` string pair, so `include` cannot traverse it.
  `hydrateAttachments` (attachments.service.ts) instead fetches all metadata for a batch of rows in
  one `findMany` and groups it by subject id; `TasksService`, `CommentsService` and
  `DocumentsService` run their rows through it. `storageKey` is stripped in the service and never
  leaves it (`toMeta` strips, `AttachmentMeta` is the curated shape).
- **Limits live in Settings**: `maxFileSizeMb` (default 10) and `allowedMimeTypes` (stored as a JSON
  array string; default allowlist excludes `image/svg+xml` — XSS vector). Every upload validates
  against both; PATCH validates format and rejects empty arrays.
- **Storage keys are server-generated UUIDs** (plus a sanitized extension) — the original filename
  never touches the filesystem path. Downloads are always
  `Content-Disposition: attachment` (never inline).
- **Gates**: download = any authenticated user; upload = non-viewer board member or global admin
  (legacy boards with zero Member rows fall open); delete = uploader, board admin, or global admin.
- **Cascade**: `AttachmentsService.removeBySubject` is called from `TasksService.remove`,
  `CommentsService.remove` (**both** branches — a tombstoned comment with children is
  content-blanked, so its attachments are orphans either way), and `DocumentsService.remove`.
  Because Attachment rows have no FK across the string subject pair, DB-level cascades bypass
  any per-subject cleanup: `removeByTask` (task + its comments + documents), `removeByBoard`
  (per-task), and `StatusesService.remove` (per task on the status) run **before** the bare
  Prisma delete so attachment rows and storage objects don't survive as downloadable orphans.
- **MCP**: `attachments_list | get_meta | upload | delete`; upload is base64 with a hard 1 MiB
  decoded cap (the web limit is the settings value, MCP is lower regardless).
- **No notifications** — activity rows only (`attachment_added`, `attachment_removed`).
- **UI ships later** (follow-up task) — REST + MCP only; no public-page exposure either.

## @-Mentions

`@<DisplayName>` tokens in comments and task descriptions auto-subscribe and
notify the mentioned user. Invariants:

- Matching is exact + case-insensitive on `displayName`, longest-match-first,
  with a trailing word boundary (`@emre` never matches inside `@emreyc`).
  `apps/api/src/mentions/mentions.ts` (API) and
  `apps/web/src/components/markdown/mentions.ts` (web) implement the same rules
  in two places — keep them in sync.
- The notification fires only for NEWLY-created subscriptions
  (`MentionsService.processMentions`), so repeated autosaves of unchanged text
  never re-notify, and already-subscribed users are covered by the normal
  `commented` dispatch. Actor never self-notifies.
- Mentions bypass `NotificationsService.dispatchFromActivity` — do not add
  `action: 'mentioned'` to `isNotifying()`, or mentioned users will get two
  notifications from comment creation.
- Wire-ups live in three places by design: `CommentsService.create/update`,
  `TasksService.update` (description change), and
  `McpService.handleTasks 'update'`. MCP `comments_create` delegates to
  `CommentsService.create`, which is why MCP mentions need no separate path.
- `GET /api/auth/users/directory` (id + displayName only) is intentionally
  NOT admin-gated — chips need the mapping on every client. Keep the payload
  that narrow.
- Web mentions are an inline TipTap mark parsed via
  `storage.markdown.parse.updateDOM` (no markdown-it plugin, no atom node) and
  serialize back to plain `@Name` text. Mentions split across inline formatting
  marks are not detected (v1 limitation).

- **SMTP password redaction**: `getFullSettings()`/`updateSettings()` never return the password — GET/PUT expose a `smtpPasswordSet` boolean. The real password flows only via `SettingsService.getSmtpConfig()` → `MailerService.send()`.

## Installable PWA

The web app is installable — "Install app" on desktop/Android, "Add to Home Screen" on iOS. Wired with `vite-plugin-pwa` (`injectManifest` mode) in `apps/web/vite.config.ts`; the manifest itself lives in `apps/web/src/pwa/manifest.ts`.

- **Manifest lives in `src/`, not next to the vite config**, so `tsc` and vitest can both see it. `src/pwa/manifest.test.ts` asserts Chrome's installability rules and that every icon `src` resolves to a real file — renaming the art without re-running the icon script breaks installation _silently_ (the app still builds and loads, it just stops offering "Install").
- **`apps/web/assets/pwa/` is the icon source of truth; `apps/web/public/` is generated output.** The art is delivered as raster at every shipped size, so `pnpm --filter @taskforge/web icons` just copies each master to its served path (`scripts/generate-icons.mjs` holds the mapping). Replace a master and re-run; never hand-edit the copies under `public/`, they get overwritten. PNG rather than SVG because iOS home-screen icons and Android launcher tiles require raster. There is no longer an SVG favicon — `index.html` points at `/favicon.ico` plus the 192 PNG.
- **`icon-*.png` vs `icon-*-maskable.png`** — the maskable art is full-bleed with no corner radius, because the launcher crops it to its own shape and supplies the rounding; its glyph stays inside the 80%-diameter safe zone. `apple-touch-icon.png` is a third master at 180px, full-bleed for the same reason: iOS composites transparency against black, so rounded-corner art would get black slivers around the squircle.
- **The service worker is cosmetic plus Web Push.** `src/sw.js` (built via `injectManifest`, `globPatterns: []`) keeps the PWA registration alive and handles exactly two events: `push` and `notificationclick`. It still has **no `fetch` handler**, so every request — including `/api` and `/ws` — goes straight to the network exactly as if there were no worker. Do **not** add precaching, `runtimeCaching`, or a `fetch` handler: it would reintroduce the white-screen bug where a stale worker answered hashed-chunk requests with a cached `index.html`, which the module loader rejects. `src/sw.test.ts` enforces this contract (source-text tests plus a fake-`self` behavior harness for the push handlers).
- **`registerType: 'autoUpdate'`** — because the worker never serves anything, an update only means the worker's own bytes changed; reloading then is harmless and keeps the app from sitting on stale logic for days.
- **The PWA only exists in production builds.** `vite dev` does not emit a manifest or SW, so install won't be offered on :5173. To test: `pnpm --filter @taskforge/web build && pnpm --filter @taskforge/web preview`. In production, NestJS's `useStaticAssets` serves `/manifest.webmanifest`, `/sw.js` and `/icons/*` before the SPA fallback, and static files bypass the global `AuthGuard`.
- **Install needs a secure context** — HTTPS, or localhost. Deploying the container behind plain HTTP means no install prompt, regardless of the manifest.
- `noindex` and `robots.txt Disallow: /` do **not** affect installability.
- **Cache headers are deliberate** (`apps/api/src/main.ts`): `index.html`, `sw.js`, `registerSW.js` and `manifest.webmanifest` are served `no-store` so a redeploy is picked up immediately; everything under `/assets/` is content-addressed and served `immutable`. The SPA fallback 404s missing `/assets/*` instead of returning the HTML shell — a 200 `text/html` for a `.js` request is what makes the module loader fail.

## Push notifications (Web Push)

Inbox notifications (commented on a subscribed task, moved, @-mentioned, assigned) are also delivered as Web Push messages — native VAPID push, **no external provider account**.

- **Zero-config VAPID**: the API generates its own keypair on first demand and stores it in the `push_config` singleton row (migration `add_push_subscriptions`). The keypair must survive redeploys (subscriptions are bound to it) — it lives in the SQLite DB on the `/data` volume. **Wiping the DB rotates the keys; devices must re-enable.** Optional `VAPID_SUBJECT` env (default `mailto:admin@taskforge.local`) identifies the operator to push services.
- **`push_config` is deliberately separate from the admin `Settings` singleton** — key generation must be able to run lazily without creating a Settings row, since `SettingsService.initialize` rejects when one exists (onboarding guard).
- **API**: `PushService` (`src/push/`) exposes `GET /api/push/vapid-key` (public key only — the private key never leaves the server, and is not in admin settings either), `POST /api/push/subscribe` (upsert by `endpoint`, so re-subscribing or another user signing in on the same browser reassigns the row) and `DELETE /api/push/subscribe`. `PushSubscription` is one row per device; bot sessions and MCP have no push surface.
- **Endpoint validation (SSRF)**: `src/push/push-endpoint.ts` rejects non-public destinations — non-HTTPS, localhost, RFC1918/loopback/link-local/CGNAT/reserved IPv4, IPv6 loopback/ULA/link-local/multicast/special ranges, `.local`/`.internal`/single-label hostnames, and hostnames that resolve via DNS to any blocked address. The DTO validates literals/hostnames synchronously on subscribe; `PushService.subscribe` resolves DNS before storing; `sendToUser` re-validates immediately before each send as defense in depth. A narrow DNS-rebinding window remains because `web-push` resolves again after validation.
- **Delivery**: `NotificationsService.pushNotification` — called after the socket emit in `dispatchFromActivity`, `notifyMentions` and `notifyAssignment` — sends `{ title: 'TaskForge', body: <summary>, url: '/inbox/<notificationId>', tag: <notificationId> }` per device via `web-push` (TTL 86400, 10s timeout). Notification rows + socket emits happen inline, but push delivery is detached (fire-and-forget) so a slow/unreachable endpoint never stalls mutations or other recipients' socket updates; **all rejections are caught and logged** (no unhandled rejections). It pushes **even with an open tab** (no presence suppression). 404/410 endpoints are pruned; every other failure is logged and swallowed so push can never break inbox delivery.
- **Web**: `apps/web/src/lib/push.ts` derives the device state (`unsupported` / `needs-install` / `unavailable` / `denied` / `unsubscribed` / `subscribed`); `needs-install` also detects iPadOS Safari (Macintosh UA + `MacIntel` platform + `maxTouchPoints > 1`). The Account page's "Push Notifications" switch enables/disables per device (permission request happens on the click — it must stay a user gesture). `enablePush` reuses an existing browser subscription only when its `applicationServerKey` matches the server VAPID key (mismatched subscriptions are unsubscribed and replaced), and rolls back the browser subscription if `api.push.subscribe` fails. Logout unsubscribes the device (server row + browser subscription) before the token clears; the 401 path and any init-time session clear (including non-401 `auth/me` failure) clear the browser subscription locally, and the orphaned server row is pruned on its next send.
- **Platform caveats**: HTTPS secure context required (localhost is fine; a plain-HTTP container deploy gets no pushes). iOS 16.4+ only pushes once TaskForge is installed to the Home Screen — the card says so instead of offering a broken toggle. `vite dev` registers no service worker, so push is only testable against a built SPA (build the web app, let the API serve it).

## Testing

- **API tests** create a real SQLite DB in a temp directory per run (`createTestPrisma()` in `apps/api/test/setup.ts`), apply schema via `prisma db push`. Tests are integration-level, not mocked unit tests. The test helper still uses `db push` (not `migrate deploy`) because it creates a fresh throwaway DB each time — `db push` is faster for that use case.
- Each test file cleans all tables in `afterEach` (deleteMany in reverse dependency order).
- Seed helpers: `seedBoard()`, `seedLabel()`, `seedTask()`, `seedComment()`, `seedRelation()`, `seedUser()`, `seedSubscription()`, `seedNotification()`.
- **Web tests** (Vitest) mock `global.fetch` for API-client tests, and mock the `use-*` hook modules for component tests. Component tests (`.test.tsx`) exist — e.g. `pages/task-detail-page.test.tsx`, `components/detail-breadcrumb-bar.test.tsx`. When you add a hook to a module a component test mocks, add it to that `vi.mock` factory too or the suite fails with "No \_ export is defined on the mock".
