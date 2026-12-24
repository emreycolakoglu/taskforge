import { PrismaClient } from '@prisma/client';
import { DEFAULT_STATUSES } from '../src/statuses/status-defaults';
import { execSync } from 'child_process';
import { join } from 'path';
import { randomUUID, createHash } from 'crypto';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';

/**
 * Creates a fresh file-based SQLite Prisma client for testing.
 * Each call creates a unique temp database so tests don't interfere.
 */
export function createTestPrisma(): PrismaClient {
  const tmpDir = mkdtempSync(join(tmpdir(), 'taskforge-test-'));
  const dbPath = join(tmpDir, 'test.db');
  const url = `file:${dbPath}`;

  const prisma = new PrismaClient({
    datasources: { db: { url } },
  });

  // Push schema to the temp DB
  const schemaPath = join(__dirname, '..', 'prisma', 'schema.prisma');
  try {
    execSync(`npx prisma db push --skip-generate --accept-data-loss --schema="${schemaPath}"`, {
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
      cwd: join(__dirname, '..'),
    });
  } catch (e: any) {
    console.error('Failed to push schema:', e.stderr?.toString() || e.message);
    throw e;
  }

  return prisma;
}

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
      p256dh: 'p256dh-key',
      auth: 'auth-key',
      ...overrides,
    },
  });
}

/**
 * Seed a board with default statuses and return the created board + statuses.
 */
export async function seedBoard(prisma: PrismaClient) {
  const id = randomUUID().slice(0, 8);
  // Generate a unique 3-letter uppercase identifier using the random id.
  // Map hex digits to letters: 0→A, 1→B, ... f→P
  const identifier = id
    .slice(0, 3)
    .split('')
    .map((c) => {
      const n = parseInt(c, 16);
      return String.fromCharCode(65 + n);
    })
    .join('');
  const board = await prisma.board.create({
    data: {
      name: `Test Board ${id}`,
      slug: `test-board-${id}`,
      identifier,
      description: 'A board for testing',
      statuses: {
        create: DEFAULT_STATUSES,
      },
    },
    include: { statuses: true },
  });
  return board;
}

/**
 * Seed a label on a board.
 */
export async function seedLabel(prisma: PrismaClient, boardId: string) {
  return prisma.label.create({
    data: { boardId, name: 'bug', color: '#ef4444' },
  });
}

/**
 * Seed a task in a status. Derives boardId from the status and auto-increments number.
 * Also updates the board's nextTaskNum counter.
 */
export async function seedTask(
  prisma: PrismaClient,
  statusId: string,
  overrides: Record<string, any> = {},
) {
  const {
    assigneeId,
    boardId: overrideBoardId,
    number: overrideNumber,
    parentId,
    projectId,
    ...rest
  } = overrides;
  let boardId = overrideBoardId;
  if (!boardId) {
    const status = await prisma.status.findUniqueOrThrow({ where: { id: statusId } });
    boardId = status.boardId;
  }
  const number = overrideNumber != null ? overrideNumber : await getNextTaskNumber(prisma, boardId);

  const task = await prisma.task.create({
    data: {
      statusId,
      boardId,
      number,
      title: rest.title || 'Test task',
      description: rest.description || 'A task for testing',
      position: rest.position ?? 0,
      priority: rest.priority || 'medium',
      assigneeId: assigneeId ?? null,
      doneAt: rest.doneAt ?? null,
      estimate: rest.estimate ?? null,
      parentId: parentId ?? null,
      projectId: projectId ?? null,
      isPublic: rest.isPublic ?? false,
    },
  });

  // Keep board.nextTaskNum in sync so service-level creation works correctly
  const board = await prisma.board.findUniqueOrThrow({ where: { id: boardId } });
  await prisma.board.update({
    where: { id: boardId },
    data: { nextTaskNum: Math.max(board.nextTaskNum, number + 1) },
  });

  return task;
}

/**
 * Helper: get the next task number for a board.
 */
async function getNextTaskNumber(prisma: PrismaClient, boardId: string): Promise<number> {
  const maxResult = await prisma.task.aggregate({
    where: { boardId },
    _max: { number: true },
  });
  return (maxResult._max.number ?? 0) + 1;
}

/**
 * Seed a comment on a task. Overrides spread over the defaults —
 * pass `parentId` to seed a reply, `deletedAt` to seed a tombstone.
 */
export async function seedComment(
  prisma: PrismaClient,
  taskId: string,
  overrides: Record<string, any> = {},
) {
  return prisma.comment.create({
    data: {
      taskId,
      authorId: overrides.authorId ?? null,
      author: overrides.author || 'tester',
      body: overrides.body || 'Test comment',
      ...overrides,
    },
  });
}

/**
 * Seed a document on a task (derives boardId from the task; bumps the board's
 * `nextDocNum` counter) — or, when `overrides.projectId` is set, a project
 * document: only `projectId` is persisted (boardId/taskId stay null), the
 * number defaults to 1 and NO board counter is bumped (project docs use the
 * project's own `nextDocNum`, handled by DocumentsService — Task 4).
 */
export async function seedDocument(
  prisma: PrismaClient,
  taskId: string,
  overrides: Record<string, any> = {},
) {
  // Project documents ignore `taskId` entirely — the subject is the project.
  if (overrides.projectId) {
    return prisma.document.create({
      data: {
        projectId: overrides.projectId,
        number: overrides.number ?? 1,
        title: overrides.title || 'Test document',
        body: overrides.body ?? '',
        isPublic: overrides.isPublic ?? false,
      },
    });
  }
  const task = await prisma.task.findUniqueOrThrow({
    where: { id: taskId },
    select: { boardId: true },
  });
  const board = await prisma.board.findUniqueOrThrow({ where: { id: task.boardId } });
  const number = overrides.number ?? board.nextDocNum;
  const doc = await prisma.document.create({
    data: {
      boardId: task.boardId,
      taskId,
      number,
      title: overrides.title || 'Test document',
      body: overrides.body ?? '',
      isPublic: overrides.isPublic ?? false,
    },
  });
  await prisma.board.update({
    where: { id: task.boardId },
    data: { nextDocNum: Math.max(board.nextDocNum, number + 1) },
  });
  return doc;
}

/**
 * Canonical filters fixture for view tests.
 */
export const testFilters = {
  labelIds: [],
  assigneeIds: [],
  priorities: [],
  dueDateRange: {},
  searchQuery: '',
};

/**
 * Seed a view on a board. `userId` is required (the creator); pass
 * `isShared: true` for shared views (default false = personal).
 */
export async function seedView(
  prisma: PrismaClient,
  boardId: string,
  overrides: Record<string, any> = {},
) {
  if (!overrides.userId) {
    throw new Error('seedView requires overrides.userId (the creator)');
  }
  const { userId, ...rest } = overrides;
  return prisma.view.create({
    data: {
      boardId,
      userId,
      isShared: rest.isShared ?? false,
      name: rest.name || 'Test view',
      filters: rest.filters || '{}',
      groupBy: rest.groupBy || 'status',
      sortBy: rest.sortBy || 'position',
      layout: rest.layout || 'board',
      position: rest.position ?? 0,
    },
  });
}

/**
 * Seed a workspace-level project (Projects v2: no boardId — the row carries
 * only global fields; `position` defaults to 0 unless overridden).
 */
export async function seedProject(prisma: PrismaClient, overrides: Record<string, any> = {}) {
  return prisma.project.create({
    data: {
      name: overrides.name || 'Test project',
      description: overrides.description ?? null,
      icon: overrides.icon || '📦',
      leadId: overrides.leadId ?? null,
      status: overrides.status || 'planned',
      completedAt: overrides.completedAt ?? null,
      startDate: overrides.startDate ?? null,
      targetDate: overrides.targetDate ?? null,
      position: overrides.position ?? 0,
    },
  });
}

/**
 * Seed a relation between two tasks. For "related_to", canonicalizes so
 * fromTaskId < toTaskId lexicographically (matches RelationsService).
 */
export async function seedRelation(
  prisma: PrismaClient,
  fromTaskId: string,
  toTaskId: string,
  type: 'blocks' | 'related_to' | 'duplicate_of',
) {
  const [a, b] =
    type === 'related_to' && fromTaskId > toTaskId
      ? [toTaskId, fromTaskId]
      : [fromTaskId, toTaskId];
  return prisma.taskRelation.create({ data: { type, fromTaskId: a, toTaskId: b } });
}

/**
 * Seed a user. Defaults to member role with a hashed password 'password'.
 */
export async function seedUser(prisma: PrismaClient, overrides: Record<string, any> = {}) {
  const bcrypt = require('bcryptjs');
  const id = randomUUID().slice(0, 8);
  return prisma.user.create({
    data: {
      email: overrides.email || `user-${id}@example.com`,
      passwordHash: overrides.passwordHash || bcrypt.hashSync('password', 12),
      displayName: overrides.displayName || `Test User ${id}`,
      role: overrides.role || 'member',
    },
  });
}

/**
 * Seed a task subscription.
 */
export async function seedSubscription(prisma: PrismaClient, taskId: string, userId: string) {
  return prisma.taskSubscription.create({
    data: { taskId, userId },
  });
}

/**
 * Seed an attachment row for a polymorphic subject (task | comment | document).
 * Storage objects are NOT created — the storageKey is a random UUID, so tests
 * that need a real object should go through AttachmentsService.create().
 */
export async function seedAttachment(
  prisma: PrismaClient,
  subjectType: 'task' | 'comment' | 'document',
  subjectId: string,
  overrides: Record<string, any> = {},
) {
  return prisma.attachment.create({
    data: {
      subjectType,
      subjectId,
      filename: overrides.filename ?? 'test.txt',
      mimeType: overrides.mimeType ?? 'text/plain',
      sizeBytes: overrides.sizeBytes ?? 5,
      storageKey: overrides.storageKey ?? `${randomUUID()}.txt`,
      uploaderId: overrides.uploaderId ?? null,
      createdAt: overrides.createdAt,
    },
  });
}

/**
 * Seed a notification. Requires an activity row to exist for the task.
 */
export async function seedNotification(
  prisma: PrismaClient,
  {
    userId,
    taskId,
    activityId,
    action = 'commented',
    summary = 'test summary',
  }: { userId: string; taskId: string; activityId: string; action?: string; summary?: string },
) {
  return prisma.notification.create({
    data: { userId, taskId, activityId, action, summary },
  });
}
