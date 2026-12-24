import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { TasksService } from './tasks.service';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { RelationsService } from '../relations/relations.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PushService } from '../push/push.service';
import { MentionsService } from '../mentions/mentions.service';
import { AttachmentsService } from '../attachments/attachments.service';
import { MembersService } from '../members/members.service';
import { LocalDiskDriver } from '../storage/local-disk.driver';
import {
  createTestPrisma,
  seedBoard,
  seedTask,
  seedLabel,
  seedDocument,
  seedUser,
  seedProject,
} from '../../test/setup';

describe('TasksService', () => {
  let service: TasksService;
  let prisma: PrismaService;
  let events: EventsService;
  let relations: RelationsService;
  let attachments: AttachmentsService;
  let driver: LocalDiskDriver;
  let storageRoot: string;
  let board: any;
  let user: { id: string; displayName: string };

  beforeAll(async () => {
    prisma = createTestPrisma() as unknown as PrismaService;
    events = new EventsService();
    relations = new RelationsService(prisma, events);
    storageRoot = mkdtempSync(join(tmpdir(), 'tf-task-att-'));
    driver = new LocalDiskDriver(storageRoot);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TasksService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventsService, useValue: events },
        { provide: RelationsService, useValue: relations },
        { provide: SubscriptionsService, useValue: new SubscriptionsService(prisma) },
        {
          provide: NotificationsService,
          useValue: new NotificationsService(prisma, events, new PushService(prisma)),
        },
        {
          provide: MentionsService,
          useValue: new MentionsService(
            prisma,
            new NotificationsService(prisma, events, new PushService(prisma)),
          ),
        },
        {
          provide: AttachmentsService,
          useValue: new AttachmentsService(prisma, events, new MembersService(prisma), driver),
        },
      ],
    }).compile();
    service = module.get<TasksService>(TasksService);
    attachments = module.get<AttachmentsService>(AttachmentsService);
  });

  afterAll(async () => {
    rmSync(storageRoot, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    board = await seedBoard(prisma);
    const dbUser = await seedUser(prisma);
    user = { id: dbUser.id, displayName: dbUser.displayName };
  });

  afterEach(async () => {
    await prisma.attachment.deleteMany();
    await prisma.notification.deleteMany();
    await prisma.taskSubscription.deleteMany();
    await prisma.taskRelation.deleteMany();
    await prisma.taskLabel.deleteMany();
    await prisma.activity.deleteMany();
    await prisma.comment.deleteMany();
    await prisma.task.deleteMany();
    await prisma.project.deleteMany();
    await prisma.label.deleteMany();
    await prisma.status.deleteMany();
    await prisma.member.deleteMany();
    await prisma.board.deleteMany();
    await prisma.user.deleteMany();
  });

  describe('findByBoard', () => {
    it('should return active tasks for a board', async () => {
      await seedTask(prisma, board.statuses[0].id);
      await seedTask(prisma, board.statuses[1].id);
      const tasks = await service.findByBoard(board.id);
      expect(tasks).toHaveLength(2);
    });

    it('should return all tasks regardless of status (no archive filter)', async () => {
      await seedTask(prisma, board.statuses[0].id);
      await seedTask(prisma, board.statuses[4].id); // a "done" status
      const tasks = await service.findByBoard(board.id);
      expect(tasks).toHaveLength(2);
    });
  });

  describe('findByStatus', () => {
    it('should return tasks in a specific status', async () => {
      await seedTask(prisma, board.statuses[0].id);
      await seedTask(prisma, board.statuses[1].id);
      const tasks = await service.findByStatus(board.statuses[0].id);
      expect(tasks).toHaveLength(1);
    });
  });

  describe('search', () => {
    it('should find tasks by title', async () => {
      await seedTask(prisma, board.statuses[0].id, { title: 'Fix login bug' });
      await seedTask(prisma, board.statuses[1].id, { title: 'Add dark mode' });
      const results = await service.search('login');
      expect(results).toHaveLength(1);
      expect(results[0].title).toBe('Fix login bug');
    });

    it('should find tasks by description', async () => {
      await seedTask(prisma, board.statuses[0].id, { description: 'This is about authentication' });
      const results = await service.search('authentication');
      expect(results).toHaveLength(1);
    });

    it('should return empty for no matches', async () => {
      const results = await service.search('zzzznotfound');
      expect(results).toHaveLength(0);
    });

    it('should find tasks by task number format (e.g. ABC-1)', async () => {
      await seedTask(prisma, board.statuses[0].id, { title: 'Fix login bug' });
      const results = await service.search(`${board.identifier}-1`);
      expect(results).toHaveLength(1);
      expect(results[0].taskNumber).toBe(`${board.identifier}-1`);
    });
  });

  describe('search assignee filter', () => {
    it('returns tasks assigned to the user when no query', async () => {
      const task = await seedTask(prisma, board.statuses[0].id);
      const assignee = await seedUser(prisma);
      await prisma.task.update({ where: { id: task.id }, data: { assigneeId: assignee.id } });

      const results = await service.search('', assignee.id);

      expect(results.map((t) => t.id)).toContain(task.id);
    });

    it('returns nothing for an unknown assignee id with no query', async () => {
      expect(await service.search('', 'nonexistent-user')).toEqual([]);
    });
  });

  describe('findOne', () => {
    it('should return task with relations', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const task = await service.findOne(seeded.id);
      expect(task.id).toBe(seeded.id);
      expect(task.status).toBeDefined();
      expect(task.labels).toBeDefined();
      expect(task.comments).toBeDefined();
      expect(task.activity).toBeDefined();
    });

    it('should throw on non-existent task', async () => {
      await expect(service.findOne('nonexistent')).rejects.toThrow('Task not found');
    });

    it('should include labels, status and assignee on sub-tasks', async () => {
      const label = await seedLabel(prisma, board.id);
      const assignee = await seedUser(prisma);
      const parent = await seedTask(prisma, board.statuses[0].id);
      const child = await seedTask(prisma, board.statuses[1].id, { parentId: parent.id });
      await prisma.task.update({
        where: { id: child.id },
        data: { assigneeId: assignee.id, labels: { create: [{ labelId: label.id }] } },
      });

      const task = await service.findOne(parent.id);
      expect(task.subTasks).toHaveLength(1);
      const sub = task.subTasks![0];
      expect(sub.id).toBe(child.id);
      expect(sub.status?.id).toBe(board.statuses[1].id);
      expect(sub.assignee?.id).toBe(assignee.id);
      expect(sub.assignee?.displayName).toBe(assignee.displayName);
      expect(sub.labels).toHaveLength(1);
      expect(sub.labels![0].label.name).toBe('bug');
      expect(sub.labels![0].label.color).toBe('#ef4444');
    });
  });

  describe('create', () => {
    it('should create a task with default position', async () => {
      const task = await service.create(
        { statusId: board.statuses[0].id, title: 'New task' },
        user,
      );
      expect(task.title).toBe('New task');
      expect(task.position).toBe(0);
      expect(task.priority).toBe('medium');
      expect(task.taskNumber).toBe(`${board.identifier}-1`);
    });

    it('should create a task with labels', async () => {
      const label = await seedLabel(prisma, board.id);
      const task = await service.create(
        {
          statusId: board.statuses[0].id,
          title: 'Bug fix',
          labelIds: [label.id],
        },
        user,
      );
      expect(task.labels).toHaveLength(1);
      expect(task.labels[0].label.name).toBe('bug');
    });

    it('should create a task with all fields', async () => {
      const task = await service.create(
        {
          statusId: board.statuses[0].id,
          title: 'Urgent fix',
          description: 'Fix the critical bug',
          priority: 'urgent',
          dueDate: '2026-07-01T00:00:00Z',
        },
        user,
      );
      expect(task.priority).toBe('urgent');
      expect(task.assigneeId).toBeNull();
    });

    it('should increment task number for each task on the same board', async () => {
      const task1 = await service.create({ statusId: board.statuses[0].id, title: 'Task 1' }, user);
      const task2 = await service.create({ statusId: board.statuses[1].id, title: 'Task 2' }, user);
      expect(task1.number).toBe(1);
      expect(task2.number).toBe(2);
      expect(task1.taskNumber).toBe(`${board.identifier}-1`);
      expect(task2.taskNumber).toBe(`${board.identifier}-2`);
    });

    it('should log activity on creation', async () => {
      await service.create({ statusId: board.statuses[0].id, title: 'New task' }, user);
      const activity = await prisma.activity.findMany();
      expect(activity).toHaveLength(1);
      expect(activity[0].action).toBe('created');
      expect(activity[0].actorId).toBe(user.id);
      expect(activity[0].actor).toBe(user.displayName);
    });

    it('should log activity with system actor when no user provided', async () => {
      await service.create({ statusId: board.statuses[0].id, title: 'System task' });
      const activity = await prisma.activity.findMany();
      expect(activity[0].actorId).toBeNull();
      expect(activity[0].actor).toBe('system');
    });

    it('should create a task with an estimate', async () => {
      const task = await service.create(
        { statusId: board.statuses[0].id, title: 'Estimated', estimate: 3 },
        user,
      );
      expect(task.estimate).toBe(3);
    });
  });

  describe('update', () => {
    it('should update task title', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const updated = await service.update(seeded.id, { title: 'Updated title' }, user);
      expect(updated.title).toBe('Updated title');
    });

    it('should update task priority', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const updated = await service.update(seeded.id, { priority: 'urgent' }, user);
      expect(updated.priority).toBe('urgent');
    });

    it('should update labels', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const label = await seedLabel(prisma, board.id);
      const updated = await service.update(seeded.id, { labelIds: [label.id] }, user);
      expect(updated.labels).toHaveLength(1);
    });

    it('should log activity on update', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      await service.update(seeded.id, { title: 'Changed' }, user);
      const activity = await prisma.activity.findMany({ where: { taskId: seeded.id } });
      expect(activity.some((a) => a.action === 'updated')).toBe(true);
      expect(activity.find((a) => a.action === 'updated')!.actorId).toBe(user.id);
    });

    it('should update task estimate', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const updated = await service.update(seeded.id, { estimate: 5 }, user);
      expect(updated.estimate).toBe(5);
    });

    it('should clear task estimate with null', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id, { estimate: 5 });
      const updated = await service.update(seeded.id, { estimate: null }, user);
      expect(updated.estimate).toBeNull();
    });

    it('should log estimate change in activity detail', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id, { estimate: 2 });
      await service.update(seeded.id, { estimate: 8 }, user);
      const activity = await prisma.activity.findMany({ where: { taskId: seeded.id } });
      const updated = activity.find((a: any) => a.action === 'updated');
      expect(updated).toBeDefined();
      expect(
        JSON.parse(updated!.detail).changes.some((c: string) => c.includes('estimate: 2 → 8')),
      ).toBe(true);
    });

    it('should log estimate clear in activity detail', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id, { estimate: 5 });
      await service.update(seeded.id, { estimate: null }, user);
      const activity = await prisma.activity.findMany({ where: { taskId: seeded.id } });
      const updated = activity.find((a: any) => a.action === 'updated');
      expect(updated).toBeDefined();
      expect(
        JSON.parse(updated!.detail).changes.some((c: string) => c === 'estimate cleared'),
      ).toBe(true);
    });
  });

  describe('update mentions', () => {
    let task: any;

    beforeEach(async () => {
      task = await seedTask(prisma, board.statuses[0].id);
    });

    it('should subscribe + notify mentioned users when description changes', async () => {
      const bob = await seedUser(prisma, { displayName: 'Bob' });
      const actor = await seedUser(prisma, { displayName: 'Alice' });

      await service.update(
        task.id,
        { description: 'cc @bob' },
        {
          id: actor.id,
          displayName: actor.displayName,
        },
      );

      const sub = await prisma.taskSubscription.findUnique({
        where: { taskId_userId: { taskId: task.id, userId: bob.id } },
      });
      expect(sub).not.toBeNull();
      expect(
        await prisma.notification.count({ where: { userId: bob.id, action: 'mentioned' } }),
      ).toBe(1);
    });

    it('should not re-notify when the description text is unchanged', async () => {
      const actor = await seedUser(prisma, { displayName: 'Alice' });
      await seedUser(prisma, { displayName: 'Bob' });
      await service.update(
        task.id,
        { description: 'cc @bob' },
        {
          id: actor.id,
          displayName: actor.displayName,
        },
      );
      const afterFirst = await prisma.notification.count({ where: { action: 'mentioned' } });
      expect(afterFirst).toBe(1);

      await service.update(
        task.id,
        { description: 'cc @bob' },
        {
          id: actor.id,
          displayName: actor.displayName,
        },
      );
      expect(await prisma.notification.count({ where: { action: 'mentioned' } })).toBe(1);
    });
  });

  describe('move', () => {
    it('should move task to another status', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const moved = await service.move(seeded.id, { statusId: board.statuses[2].id }, user);
      expect(moved.statusId).toBe(board.statuses[2].id);
    });

    it('should log activity on move', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      await service.move(seeded.id, { statusId: board.statuses[2].id }, user);
      const activity = await prisma.activity.findMany({ where: { taskId: seeded.id } });
      const movedActivity = activity.find((a) => a.action === 'moved');
      expect(movedActivity).toBeDefined();
      expect(movedActivity!.actorId).toBe(user.id);
      expect(movedActivity!.actor).toBe(user.displayName);
    });
  });

  describe('move — doneAt stamping', () => {
    it('moving into a done type status stamps doneAt', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const moved = await service.move(seeded.id, { statusId: board.statuses[3].id }, user);
      expect(moved.doneAt).not.toBeNull();
    });

    it('moving out of a done type status clears doneAt', async () => {
      const doneStatus = board.statuses[3]; // type: done
      const seeded = await seedTask(prisma, doneStatus.id, { doneAt: new Date() });
      const moved = await service.move(seeded.id, { statusId: board.statuses[0].id }, user);
      expect(moved.doneAt).toBeNull();
    });

    it('moving between non-done statuses leaves doneAt null', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const moved = await service.move(seeded.id, { statusId: board.statuses[1].id }, user);
      expect(moved.doneAt).toBeNull();
    });

    it('moving into a cancelled type status stamps doneAt', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const cancelledStatus = board.statuses[4]; // type: cancelled
      const moved = await service.move(seeded.id, { statusId: cancelledStatus.id }, user);
      expect(moved.doneAt).not.toBeNull();
    });

    it('moving into a duplicate type status does NOT stamp doneAt', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const dupStatus = board.statuses[5]; // type: duplicate
      const moved = await service.move(seeded.id, { statusId: dupStatus.id }, user);
      expect(moved.doneAt).toBeNull();
    });

    it('moving out of a duplicate type status does NOT clear doneAt (it was never set)', async () => {
      const dupStatus = board.statuses[5]; // type: duplicate
      const seeded = await seedTask(prisma, dupStatus.id);
      const moved = await service.move(seeded.id, { statusId: board.statuses[0].id }, user);
      expect(moved.doneAt).toBeNull();
    });

    it('moving from done to duplicate clears doneAt (duplicate does not stamp)', async () => {
      const doneStatus = board.statuses[3]; // type: done
      const dupStatus = board.statuses[5]; // type: duplicate
      const seeded = await seedTask(prisma, doneStatus.id, { doneAt: new Date() });
      const moved = await service.move(seeded.id, { statusId: dupStatus.id }, user);
      expect(moved.doneAt).toBeNull();
    });
  });

  describe('move — auto-unblock on done', () => {
    it('moving into a done type status auto-resolves outgoing blocks relations', async () => {
      const taskA = await seedTask(prisma, board.statuses[0].id, { title: 'Blocker' });
      const taskB = await seedTask(prisma, board.statuses[0].id, { title: 'Blocked' });
      await prisma.taskRelation.create({
        data: { type: 'blocks', fromTaskId: taskA.id, toTaskId: taskB.id },
      });

      const doneStatus = board.statuses[3]; // type: done
      await service.move(taskA.id, { statusId: doneStatus.id }, user);

      const relations = await prisma.taskRelation.findMany({
        where: { fromTaskId: taskA.id, type: 'blocks' },
      });
      expect(relations).toHaveLength(0);
    });

    it('writes unblocked activity on the freed task', async () => {
      const taskA = await seedTask(prisma, board.statuses[0].id, { title: 'Blocker' });
      const taskB = await seedTask(prisma, board.statuses[0].id, { title: 'Blocked' });
      await prisma.taskRelation.create({
        data: { type: 'blocks', fromTaskId: taskA.id, toTaskId: taskB.id },
      });

      const doneStatus = board.statuses[3];
      await service.move(taskA.id, { statusId: doneStatus.id }, user);

      const activity = await prisma.activity.findFirst({
        where: { taskId: taskB.id, action: 'unblocked' },
      });
      expect(activity).not.toBeNull();
      expect(activity!.actor).toBe(user.displayName);
    });

    it('moving into a cancelled type status does NOT unblock', async () => {
      const taskA = await seedTask(prisma, board.statuses[0].id, { title: 'Blocker' });
      const taskB = await seedTask(prisma, board.statuses[0].id, { title: 'Blocked' });
      await prisma.taskRelation.create({
        data: { type: 'blocks', fromTaskId: taskA.id, toTaskId: taskB.id },
      });

      const cancelledStatus = board.statuses[4]; // type: cancelled
      await service.move(taskA.id, { statusId: cancelledStatus.id }, user);

      const relations = await prisma.taskRelation.findMany({
        where: { fromTaskId: taskA.id, type: 'blocks' },
      });
      expect(relations).toHaveLength(1);
    });

    it('moving into a duplicate type status does NOT unblock', async () => {
      const taskA = await seedTask(prisma, board.statuses[0].id, { title: 'Blocker' });
      const taskB = await seedTask(prisma, board.statuses[0].id, { title: 'Blocked' });
      await prisma.taskRelation.create({
        data: { type: 'blocks', fromTaskId: taskA.id, toTaskId: taskB.id },
      });

      const dupStatus = board.statuses[5]; // type: duplicate
      await service.move(taskA.id, { statusId: dupStatus.id }, user);

      const relations = await prisma.taskRelation.findMany({
        where: { fromTaskId: taskA.id, type: 'blocks' },
      });
      expect(relations).toHaveLength(1);
    });
  });

  describe('reorder', () => {
    it('should reorder tasks within a status', async () => {
      const t1 = await seedTask(prisma, board.statuses[0].id, { position: 0 });
      const t2 = await seedTask(prisma, board.statuses[0].id, { position: 1 });
      await service.reorder({
        items: [
          { id: t1.id, position: 1 },
          { id: t2.id, position: 0 },
        ],
      });
      const tasks = await service.findByStatus(board.statuses[0].id);
      expect(tasks[0].id).toBe(t2.id);
      expect(tasks[1].id).toBe(t1.id);
    });
  });

  describe('remove', () => {
    it('should hard-delete a task', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      await service.remove(seeded.id, user);
      await expect(prisma.task.findUnique({ where: { id: seeded.id } })).resolves.toBeNull();
    });

    it('removes attachment rows and storage objects on task delete', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const staged = join(tmpdir(), `tf-task-del-${Date.now()}.txt`);
      writeFileSync(staged, 'payload');
      await attachments.create({
        subjectType: 'task',
        subjectId: seeded.id,
        filename: 'notes.txt',
        mimeType: 'text/plain',
        tempPath: staged,
        user: { id: user.id, displayName: user.displayName, role: 'member' },
      });
      const stored = await prisma.attachment.findFirst({
        where: { subjectType: 'task', subjectId: seeded.id },
      });
      const storageKey = stored!.storageKey;
      expect(await driver.stat(storageKey)).not.toBeNull();

      await service.remove(seeded.id, user);

      const rows = await prisma.attachment.findMany({
        where: { subjectType: 'task', subjectId: seeded.id },
      });
      expect(rows).toHaveLength(0);
      expect(await driver.stat(storageKey)).toBeNull();
    });

    it('removes comments and documents attachments when a task is deleted', async () => {
      const seeded = await seedTask(prisma, board.statuses[0].id);
      const comment = await prisma.comment.create({
        data: { taskId: seeded.id, author: 'tester', body: 'with attachment' },
      });
      const doc = await seedDocument(prisma, seeded.id, { title: 'Doc with attachment' });
      const uploader = { id: user.id, displayName: user.displayName, role: 'member' };
      const staged = (name: string) => {
        const p = join(tmpdir(), `tf-task-cascade-${Date.now()}-${name}`);
        writeFileSync(p, 'payload');
        return p;
      };
      const atts = [];
      for (const [subjectType, subjectId] of [
        ['task', seeded.id],
        ['comment', comment.id],
        ['document', doc.id],
      ] as const) {
        atts.push(
          await attachments.create({
            subjectType,
            subjectId,
            filename: `${subjectType}.txt`,
            mimeType: 'text/plain',
            tempPath: staged(subjectType),
            user: uploader,
          }),
        );
      }
      const rows = [];
      for (const att of atts) {
        rows.push(await prisma.attachment.findUnique({ where: { id: att.id } }));
      }
      for (const row of rows) expect(await driver.stat(row.storageKey)).not.toBeNull();

      await service.remove(seeded.id, user);

      for (const att of atts) {
        expect(await prisma.attachment.findUnique({ where: { id: att.id } })).toBeNull();
      }
      for (const row of rows) expect(await driver.stat(row.storageKey)).toBeNull();
    });
  });

  describe('attachLabel', () => {
    it('should attach a label to a task', async () => {
      const task = await seedTask(prisma, board.statuses[0].id);
      const label = await seedLabel(prisma, board.id);
      const taskLabel = await service.attachLabel(task.id, label.id);
      expect(taskLabel.taskId).toBe(task.id);
      expect(taskLabel.labelId).toBe(label.id);
      expect(taskLabel.label).toBeDefined();
      expect(taskLabel.label.name).toBe('bug');
    });

    it('should throw on non-existent task', async () => {
      const label = await seedLabel(prisma, board.id);
      await expect(service.attachLabel('nonexistent', label.id)).rejects.toThrow('Task not found');
    });
  });

  describe('detachLabel', () => {
    it('should detach a label from a task', async () => {
      const task = await seedTask(prisma, board.statuses[0].id);
      const label = await seedLabel(prisma, board.id);
      await service.attachLabel(task.id, label.id);
      await service.detachLabel(task.id, label.id);
      const refreshed = await service.findOne(task.id);
      expect(refreshed.labels).toHaveLength(0);
    });

    it('should throw on non-existent task', async () => {
      const label = await seedLabel(prisma, board.id);
      await expect(service.detachLabel('nonexistent', label.id)).rejects.toThrow('Task not found');
    });
  });

  // ─── Sub-tasks (single-level nesting) ───────────────────────────────────────

  describe('sub-tasks', () => {
    it('1. create with parentId → parentId set; activity logged', async () => {
      const parent = await seedTask(prisma, board.statuses[0].id, { title: 'Parent' });
      const child = await service.create(
        { statusId: board.statuses[0].id, title: 'Child', parentId: parent.id },
        user,
      );
      expect(child.parentId).toBe(parent.id);
      const activity = await prisma.activity.findFirst({
        where: { taskId: child.id, action: 'created' },
      });
      expect(activity).not.toBeNull();
      expect(activity!.detail).toContain(parent.id);
    });

    it('2. create with non-existent parentId → NotFoundException', async () => {
      await expect(
        service.create({ statusId: board.statuses[0].id, title: 'Orphan', parentId: 'nope' }, user),
      ).rejects.toThrow('Parent task not found');
    });

    it('3. create with parentId from different board → succeeds (cross-board sub-tasks allowed)', async () => {
      const otherBoard = await seedBoard(prisma);
      const foreignParent = await seedTask(prisma, otherBoard.statuses[0].id, { title: 'Foreign' });
      const child = await service.create(
        { statusId: board.statuses[0].id, title: 'Child', parentId: foreignParent.id },
        user,
      );
      expect(child.parentId).toBe(foreignParent.id);
    });

    it('4. create with parentId pointing to a task that already has parentId → BadRequestException (C4)', async () => {
      const grandparent = await seedTask(prisma, board.statuses[0].id, { title: 'Grandparent' });
      const parent = await seedTask(prisma, board.statuses[0].id, {
        title: 'Parent',
        parentId: grandparent.id,
      });
      await expect(
        service.create(
          { statusId: board.statuses[0].id, title: 'Child', parentId: parent.id },
          user,
        ),
      ).rejects.toThrow('Sub-tasks cannot have sub-tasks (single level only)');
    });

    it('5. update to set parentId → succeeds; activity mentions parent', async () => {
      const parent = await seedTask(prisma, board.statuses[0].id, { title: 'Parent' });
      const child = await seedTask(prisma, board.statuses[0].id, { title: 'Child' });
      const updated = await service.update(child.id, { parentId: parent.id }, user);
      expect(updated.parentId).toBe(parent.id);
      const activity = await prisma.activity.findFirst({
        where: { taskId: child.id, action: 'updated' },
      });
      expect(activity).not.toBeNull();
      expect(activity!.detail).toContain(parent.id);
    });

    it('6. update to set parentId to own id → BadRequestException (C1)', async () => {
      const task = await seedTask(prisma, board.statuses[0].id, { title: 'Self' });
      await expect(service.update(task.id, { parentId: task.id }, user)).rejects.toThrow(
        'A task cannot be its own parent',
      );
    });

    it('7. update to set parentId on a task that already has children → BadRequestException (C5)', async () => {
      const parent = await seedTask(prisma, board.statuses[0].id, { title: 'Parent' });
      await seedTask(prisma, board.statuses[0].id, { title: 'Child', parentId: parent.id });
      const newParent = await seedTask(prisma, board.statuses[0].id, { title: 'NewParent' });
      // parent already has children → cannot be nested under newParent.
      await expect(service.update(parent.id, { parentId: newParent.id }, user)).rejects.toThrow(
        'Cannot nest a task that already has sub-tasks',
      );
    });

    it('8. update to set parentId on a task whose prospective parent is itself a sub-task → BadRequestException (C4)', async () => {
      const grandparent = await seedTask(prisma, board.statuses[0].id, { title: 'Grandparent' });
      const parent = await seedTask(prisma, board.statuses[0].id, {
        title: 'Parent',
        parentId: grandparent.id,
      });
      const target = await seedTask(prisma, board.statuses[0].id, { title: 'Target' });
      await expect(service.update(target.id, { parentId: parent.id }, user)).rejects.toThrow(
        'Sub-tasks cannot have sub-tasks (single level only)',
      );
    });

    it('9. update parentId to null → un-nests', async () => {
      const parent = await seedTask(prisma, board.statuses[0].id, { title: 'Parent' });
      const child = await seedTask(prisma, board.statuses[0].id, {
        title: 'Child',
        parentId: parent.id,
      });
      const updated = await service.update(child.id, { parentId: null }, user);
      expect(updated.parentId).toBeNull();
    });

    it('10. findByBoard include=top → only parentId IS NULL', async () => {
      const parent = await seedTask(prisma, board.statuses[0].id, { title: 'Parent' });
      await seedTask(prisma, board.statuses[0].id, { title: 'Child', parentId: parent.id });
      const tasks = await service.findByBoard(board.id, { include: 'top' });
      expect(tasks).toHaveLength(1);
      expect(tasks[0].id).toBe(parent.id);
    });

    it('11. findByBoard include=sub → only sub-tasks', async () => {
      const parent = await seedTask(prisma, board.statuses[0].id, { title: 'Parent' });
      const child = await seedTask(prisma, board.statuses[0].id, {
        title: 'Child',
        parentId: parent.id,
      });
      const tasks = await service.findByBoard(board.id, { include: 'sub' });
      expect(tasks).toHaveLength(1);
      expect(tasks[0].id).toBe(child.id);
    });

    it("12. findByBoard parentId=<id> → only that parent's children", async () => {
      const parentA = await seedTask(prisma, board.statuses[0].id, { title: 'ParentA' });
      const parentB = await seedTask(prisma, board.statuses[0].id, { title: 'ParentB' });
      await seedTask(prisma, board.statuses[0].id, { title: 'ChildA1', parentId: parentA.id });
      await seedTask(prisma, board.statuses[0].id, { title: 'ChildB1', parentId: parentB.id });
      const tasks = await service.findByBoard(board.id, { parentId: parentA.id });
      expect(tasks).toHaveLength(1);
      expect(tasks[0].parentId).toBe(parentA.id);
    });

    it('13. findByBoard default (all) → both', async () => {
      const parent = await seedTask(prisma, board.statuses[0].id, { title: 'Parent' });
      await seedTask(prisma, board.statuses[0].id, { title: 'Child', parentId: parent.id });
      const tasks = await service.findByBoard(board.id);
      expect(tasks).toHaveLength(2);
    });

    it('14. remove a parent (hard-delete) → parent gone; children parentId cleared; task:updated emitted per child', async () => {
      const emitSpy = jest.spyOn(events, 'emit');
      const parent = await seedTask(prisma, board.statuses[0].id, { title: 'Parent' });
      const child1 = await seedTask(prisma, board.statuses[0].id, {
        title: 'Child1',
        parentId: parent.id,
      });
      const child2 = await seedTask(prisma, board.statuses[0].id, {
        title: 'Child2',
        parentId: parent.id,
      });

      await service.remove(parent.id, user);

      // Parent is hard-deleted.
      const refreshedParent = await prisma.task.findUnique({ where: { id: parent.id } });
      expect(refreshedParent).toBeNull();

      const refreshedChild1 = await prisma.task.findUnique({ where: { id: child1.id } });
      const refreshedChild2 = await prisma.task.findUnique({ where: { id: child2.id } });
      expect(refreshedChild1!.parentId).toBeNull();
      expect(refreshedChild2!.parentId).toBeNull();

      const updatedEvents = emitSpy.mock.calls.filter((c) => c[0] === 'task:updated');
      // one per child (order not guaranteed)
      const updatedPayloadIds = updatedEvents.map((c) => c[1]?.id).sort();
      expect(updatedPayloadIds).toEqual([child1.id, child2.id].sort());
      emitSpy.mockRestore();
    });

    it('15. move a sub-task to a different status → succeeds; parentId retained', async () => {
      const parent = await seedTask(prisma, board.statuses[0].id, { title: 'Parent' });
      const child = await seedTask(prisma, board.statuses[0].id, {
        title: 'Child',
        parentId: parent.id,
      });
      const moved = await service.move(child.id, { statusId: board.statuses[2].id }, user);
      expect(moved.statusId).toBe(board.statuses[2].id);
      expect(moved.parentId).toBe(parent.id);
    });

    it('16. sub-task moved independently of parent → parent stays in its status', async () => {
      const parent = await seedTask(prisma, board.statuses[0].id, { title: 'Parent' });
      const child = await seedTask(prisma, board.statuses[0].id, {
        title: 'Child',
        parentId: parent.id,
      });
      await service.move(child.id, { statusId: board.statuses[2].id }, user);
      const refreshedParent = await prisma.task.findUnique({ where: { id: parent.id } });
      expect(refreshedParent!.statusId).toBe(board.statuses[0].id);
    });

    it('17. re-parent emits task:updated with previousParentId so clients can invalidate the old parent', async () => {
      const parentA = await seedTask(prisma, board.statuses[0].id, { title: 'ParentA' });
      const parentB = await seedTask(prisma, board.statuses[0].id, { title: 'ParentB' });
      const child = await seedTask(prisma, board.statuses[0].id, {
        title: 'Child',
        parentId: parentA.id,
      });
      const emitSpy = jest.spyOn(events, 'emit');
      await service.update(child.id, { parentId: parentB.id }, user);
      const updateEvents = emitSpy.mock.calls.filter(([event]) => event === 'task:updated');
      expect(updateEvents).toHaveLength(1);
      const [, payload] = updateEvents[0] as [
        string,
        { parentId?: string; previousParentId?: string },
      ];
      expect(payload.parentId).toBe(parentB.id);
      expect(payload.previousParentId).toBe(parentA.id);
      emitSpy.mockRestore();
    });

    it('18. update without parent change does not include previousParentId in the emit', async () => {
      const task = await seedTask(prisma, board.statuses[0].id, { title: 'Plain' });
      const emitSpy = jest.spyOn(events, 'emit');
      await service.update(task.id, { title: 'Renamed' }, user);
      const updateEvents = emitSpy.mock.calls.filter(([event]) => event === 'task:updated');
      expect(updateEvents).toHaveLength(1);
      const [, payload] = updateEvents[0] as [string, { previousParentId?: string }];
      expect(payload.previousParentId).toBeUndefined();
      emitSpy.mockRestore();
    });

    it('19. un-nest emits task:updated with previousParentId = old parent', async () => {
      const parent = await seedTask(prisma, board.statuses[0].id, { title: 'Parent' });
      const child = await seedTask(prisma, board.statuses[0].id, {
        title: 'Child',
        parentId: parent.id,
      });
      const emitSpy = jest.spyOn(events, 'emit');
      await service.update(child.id, { parentId: null }, user);
      const updateEvents = emitSpy.mock.calls.filter(([event]) => event === 'task:updated');
      expect(updateEvents).toHaveLength(1);
      const [, payload] = updateEvents[0] as [string, { previousParentId?: string | null }];
      expect(payload.previousParentId).toBe(parent.id);
      emitSpy.mockRestore();
    });

    it('20. task:deleted payload carries boardId so clients can invalidate board queries', async () => {
      const task = await seedTask(prisma, board.statuses[0].id, { title: 'Doomed' });
      const emitSpy = jest.spyOn(events, 'emit');
      await service.remove(task.id, user);
      const deleteEvents = emitSpy.mock.calls.filter(([event]) => event === 'task:deleted');
      expect(deleteEvents).toHaveLength(1);
      const [, payload] = deleteEvents[0] as [string, { id?: string; boardId?: string }];
      expect(payload.id).toBe(task.id);
      expect(payload.boardId).toBe(board.id);
      emitSpy.mockRestore();
    });
  });

  describe('subscriptions + notifications integration', () => {
    it('creating a task subscribes the creator', async () => {
      const task = await service.create(
        { statusId: board.statuses[0].id, title: 'New task' },
        user,
      );
      const sub = await prisma.taskSubscription.findUnique({
        where: { taskId_userId: { taskId: task.id, userId: user.id } },
      });
      expect(sub).not.toBeNull();
    });

    it('creating a task without a user does NOT subscribe anyone', async () => {
      const task = await service.create({ statusId: board.statuses[0].id, title: 'System task' });
      const subs = await prisma.taskSubscription.findMany({ where: { taskId: task.id } });
      expect(subs).toHaveLength(0);
    });

    it('comment by actor notifies a non-actor subscriber via CommentsService', async () => {
      // covered in comments.service.spec.ts
    });

    it('updating title only does NOT notify subscribers', async () => {
      const task = await service.create(
        { statusId: board.statuses[0].id, title: 'New task' },
        user,
      );
      const other = await seedUser(prisma, { displayName: 'Other' });
      await prisma.taskSubscription.create({ data: { taskId: task.id, userId: other.id } });
      await service.update(task.id, { title: 'Renamed' }, user);
      const notifs = await prisma.notification.findMany({ where: { userId: other.id } });
      expect(notifs).toHaveLength(0);
    });

    it('moving a task notifies subscribers', async () => {
      const task = await service.create(
        { statusId: board.statuses[0].id, title: 'New task' },
        user,
      );
      const other = await seedUser(prisma, { displayName: 'Other' });
      await prisma.taskSubscription.create({ data: { taskId: task.id, userId: other.id } });
      await service.move(task.id, { statusId: board.statuses[2].id }, user);
      const notifs = await prisma.notification.findMany({ where: { userId: other.id } });
      expect(notifs).toHaveLength(1);
      expect(notifs[0].action).toBe('moved');
    });

    it('assigning a task to another user notifies the assignee', async () => {
      const task = await service.create(
        { statusId: board.statuses[0].id, title: 'New task' },
        user,
      );
      const other = await seedUser(prisma, { displayName: 'Other' });
      await service.update(task.id, { assigneeId: other.id }, user);
      const notifs = await prisma.notification.findMany({ where: { userId: other.id } });
      expect(notifs).toHaveLength(1);
      expect(notifs[0].action).toBe('assigned');
      expect(notifs[0].summary).toBe(
        `${user.displayName} assigned ${board.identifier}-${task.number} "New task" to you`,
      );
    });

    it('creating a task already assigned to another user notifies the assignee', async () => {
      const other = await seedUser(prisma, { displayName: 'Other' });
      const task = await service.create(
        { statusId: board.statuses[0].id, title: 'Assigned on create', assigneeId: other.id },
        user,
      );
      const notifs = await prisma.notification.findMany({ where: { userId: other.id } });
      expect(notifs).toHaveLength(1);
      expect(notifs[0].action).toBe('assigned');
      expect(notifs[0].summary).toBe(
        `${user.displayName} assigned ${board.identifier}-${task.number} "Assigned on create" to you`,
      );
    });

    it('self-assignment does not notify the actor', async () => {
      const task = await service.create(
        { statusId: board.statuses[0].id, title: 'New task' },
        user,
      );
      await service.update(task.id, { assigneeId: user.id }, user);
      const notifs = await prisma.notification.findMany({ where: { action: 'assigned' } });
      expect(notifs).toHaveLength(0);
    });

    it('unassigning a task does not create an assigned notification', async () => {
      const task = await service.create(
        { statusId: board.statuses[0].id, title: 'New task' },
        user,
      );
      const other = await seedUser(prisma, { displayName: 'Other' });
      await service.update(task.id, { assigneeId: other.id }, user);
      await prisma.notification.deleteMany();
      await service.update(task.id, { assigneeId: null }, user);
      const notifs = await prisma.notification.findMany({ where: { action: 'assigned' } });
      expect(notifs).toHaveLength(0);
    });
  });

  describe('setPublic', () => {
    it('publishes a task', async () => {
      const task = await seedTask(prisma, board.statuses[0].id);

      const result = await service.setPublic(task.id, true, user);

      expect(result.isPublic).toBe(true);
      const stored = await prisma.task.findUnique({ where: { id: task.id } });
      expect(stored.isPublic).toBe(true);
    });

    it('unpublishes a task', async () => {
      const task = await seedTask(prisma, board.statuses[0].id, { isPublic: true });

      const result = await service.setPublic(task.id, false, user);

      expect(result.isPublic).toBe(false);
      const stored = await prisma.task.findUnique({ where: { id: task.id } });
      expect(stored.isPublic).toBe(false);
    });

    it('logs a published activity row', async () => {
      const task = await seedTask(prisma, board.statuses[0].id);

      await service.setPublic(task.id, true, user);

      const activity = await prisma.activity.findMany({ where: { taskId: task.id } });
      expect(activity).toHaveLength(1);
      expect(activity[0]).toMatchObject({
        action: 'published',
        actor: user.displayName,
        actorId: user.id,
      });
    });

    it('logs an unpublished activity row — the un-share must be auditable', async () => {
      const task = await seedTask(prisma, board.statuses[0].id, { isPublic: true });

      await service.setPublic(task.id, false, user);

      const activity = await prisma.activity.findMany({ where: { taskId: task.id } });
      expect(activity).toHaveLength(1);
      expect(activity[0]).toMatchObject({ action: 'unpublished' });
    });

    it('records "system" as the actor when there is no user', async () => {
      const task = await seedTask(prisma, board.statuses[0].id);

      await service.setPublic(task.id, true);

      const activity = await prisma.activity.findFirst({ where: { taskId: task.id } });
      expect(activity).toMatchObject({ actor: 'system', actorId: null });
    });

    it('is idempotent and writes no activity when state is unchanged', async () => {
      const task = await seedTask(prisma, board.statuses[0].id, { isPublic: true });

      const result = await service.setPublic(task.id, true, user);

      expect(result.isPublic).toBe(true);
      const activity = await prisma.activity.findMany({ where: { taskId: task.id } });
      expect(activity).toHaveLength(0);
    });

    it('emits task:updated on a real change', async () => {
      const task = await seedTask(prisma, board.statuses[0].id);
      const spy = jest.spyOn(events, 'emit');

      await service.setPublic(task.id, true, user);

      expect(spy).toHaveBeenCalledWith(
        'task:updated',
        expect.objectContaining({ isPublic: true }),
        board.id,
      );
      spy.mockRestore();
    });

    it('throws NotFound for an unknown task', async () => {
      await expect(service.setPublic('does-not-exist', true, user)).rejects.toThrow(
        'Task not found',
      );
    });
  });

  // ─── Task ↔ project linkage (TFG-34; Projects v2: workspace-wide) ─────────

  describe('task ↔ project linkage', () => {
    const captureEvents = () => {
      const emitted: Array<{ event: string; data: any; boardId?: string }> = [];
      const orig = events.emit.bind(events);
      jest.spyOn(events, 'emit').mockImplementation(((...args: any[]) => {
        emitted.push({ event: args[0], data: args[1], boardId: args[2] });
        return orig(...(args as [string, any, string?]));
      }) as any);
      return {
        emitted,
        // Callers must restore in `finally` so a failing assertion can't leak
        // the spy into the next test (a leaked spy cascades spy-recursion
        // RangeErrors).
        restore: () => jest.restoreAllMocks(),
      };
    };

    it('1. create with projectId links the task and includes project in the payload', async () => {
      const project = await seedProject(prisma, { name: 'Roadmap' });
      const task = await service.create(
        { statusId: board.statuses[0].id, title: 'Linked', projectId: project.id },
        user,
      );
      expect(task.projectId).toBe(project.id);
      expect(task.project).toMatchObject({ id: project.id, name: 'Roadmap', icon: '📦' });
    });

    it('1b. create / remove of a project-linked task emit a global task.project.updated', async () => {
      const project = await seedProject(prisma);
      const { emitted, restore } = captureEvents();
      try {
        const task = await service.create(
          { statusId: board.statuses[0].id, title: 'Linked', projectId: project.id },
          user,
        );
        await service.remove(task.id, user);
        const projectEvents = emitted.filter((e) => e.event === 'task.project.updated');
        expect(projectEvents).toHaveLength(2);
        expect(projectEvents[0].data).toMatchObject({
          id: task.id,
          projectId: project.id,
          previousProjectId: null,
        });
        expect(projectEvents[1].data).toEqual({
          id: task.id,
          boardId: board.id,
          projectId: null,
          previousProjectId: project.id,
        });
        expect(projectEvents.every((e) => e.boardId === undefined)).toBe(true);
      } finally {
        restore();
      }
    });

    it('1c. create / remove of an unlinked task emit no task.project.updated', async () => {
      const { emitted, restore } = captureEvents();
      try {
        const task = await service.create({ statusId: board.statuses[0].id, title: 'Free' }, user);
        await service.remove(task.id, user);
        expect(emitted.filter((e) => e.event === 'task.project.updated')).toHaveLength(0);
      } finally {
        restore();
      }
    });

    it('2. create with non-existent projectId → NotFoundException', async () => {
      await expect(
        service.create(
          { statusId: board.statuses[0].id, title: 'Orphan', projectId: 'nope' },
          user,
        ),
      ).rejects.toThrow('Project not found');
    });

    it('3. create with ANY project id — projects are workspace-level (P2 removed, v2 pin)', async () => {
      // The project "belongs" to no board; a task on any board may link to it.
      const project = await seedProject(prisma, { name: 'Global roadmap' });
      const otherBoard = await seedBoard(prisma);
      const taskOnOtherBoard = await service.create(
        {
          statusId: otherBoard.statuses[0].id,
          title: 'Linked to global project',
          projectId: project.id,
        },
        user,
      );
      expect(taskOnOtherBoard.projectId).toBe(project.id);
      expect(taskOnOtherBoard.project).toMatchObject({ id: project.id, name: 'Global roadmap' });
    });

    it('4. create without projectId leaves it null and includes null project', async () => {
      const task = await service.create({ statusId: board.statuses[0].id, title: 'Plain' }, user);
      expect(task.projectId).toBeNull();
      expect(task.project).toBeNull();
    });

    it('5. update with projectId set → row updated, activity "added to project", event emitted', async () => {
      const project = await seedProject(prisma, { name: 'Roadmap' });
      const task = await seedTask(prisma, board.statuses[0].id);
      const { emitted, restore } = captureEvents();

      try {
        const updated = await service.update(task.id, { projectId: project.id }, user);

        expect(updated.projectId).toBe(project.id);
        expect(updated.project).toMatchObject({ id: project.id, name: 'Roadmap' });
        const stored = await prisma.task.findUnique({ where: { id: task.id } });
        expect(stored!.projectId).toBe(project.id);

        const activity = await prisma.activity.findFirst({
          where: { taskId: task.id, action: 'updated' },
        });
        expect(activity).not.toBeNull();
        const changes = JSON.parse(activity!.detail!).changes as string[];
        expect(changes).toContain('added to project: Roadmap');

        const projectEvents = emitted.filter((e) => e.event === 'task.project.updated');
        expect(projectEvents).toHaveLength(1);
        expect(projectEvents[0].boardId).toBeUndefined(); // global broadcast (spec §3)
        expect(projectEvents[0].data.id).toBe(task.id);
        expect(projectEvents[0].data.projectId).toBe(project.id);
      } finally {
        restore();
      }
    });

    it('6. update with projectId: null clears it AND logs "removed from project" (regression pin)', async () => {
      const project = await seedProject(prisma, { name: 'Doomed' });
      const task = await seedTask(prisma, board.statuses[0].id, { projectId: project.id });
      const { emitted, restore } = captureEvents();

      try {
        const updated = await service.update(task.id, { projectId: null }, user);

        expect(updated.projectId).toBeNull();
        expect(updated.project).toBeNull();
        const stored = await prisma.task.findUnique({ where: { id: task.id } });
        expect(stored!.projectId).toBeNull();

        const activity = await prisma.activity.findFirst({
          where: { taskId: task.id, action: 'updated' },
        });
        expect(activity).not.toBeNull();
        const changes = JSON.parse(activity!.detail!).changes as string[];
        expect(changes).toContain('removed from project');

        const projectEvents = emitted.filter((e) => e.event === 'task.project.updated');
        expect(projectEvents).toHaveLength(1);
        expect(projectEvents[0].data.previousProjectId).toBe(project.id);
      } finally {
        restore();
      }
    });

    it('7. update with the same projectId → no project activity line, no task.project.updated event', async () => {
      const project = await seedProject(prisma, { name: 'Roadmap' });
      const task = await seedTask(prisma, board.statuses[0].id, { projectId: project.id });
      const { emitted, restore } = captureEvents();

      try {
        await service.update(task.id, { projectId: project.id }, user);

        const activity = await prisma.activity.findFirst({
          where: { taskId: task.id, action: 'updated' },
        });
        // No activity at all — the update touched nothing else.
        expect(activity).toBeNull();

        const projectEvents = emitted.filter((e) => e.event === 'task.project.updated');
        expect(projectEvents).toHaveLength(0);
      } finally {
        restore();
      }
    });

    it('8. update with a non-existent projectId → NotFoundException', async () => {
      const task = await seedTask(prisma, board.statuses[0].id);
      await expect(service.update(task.id, { projectId: 'nope' }, user)).rejects.toThrow(
        'Project not found',
      );
    });

    it('9. update links a task on a second board to a project already holding a task on the first (v2 pin: no board scoping)', async () => {
      // v1 rejected cross-board links; v2 projects have no board, so one
      // project may hold tasks from several boards.
      const otherBoard = await seedBoard(prisma);
      const project = await seedProject(prisma, { name: 'Anywhere' });
      await seedTask(prisma, board.statuses[0].id, { projectId: project.id });
      const task = await seedTask(prisma, otherBoard.statuses[0].id);
      const updated = await service.update(task.id, { projectId: project.id }, user);
      expect(updated.projectId).toBe(project.id);
      const linked = await prisma.task.findMany({ where: { projectId: project.id } });
      expect(new Set(linked.map((t) => t.boardId))).toEqual(new Set([board.id, otherBoard.id]));
    });

    it('10. update from one project to another logs the transition', async () => {
      const projectA = await seedProject(prisma, { name: 'Alpha' });
      const projectB = await seedProject(prisma, { name: 'Beta' });
      const task = await seedTask(prisma, board.statuses[0].id, { projectId: projectA.id });

      await service.update(task.id, { projectId: projectB.id }, user);

      const activity = await prisma.activity.findFirst({
        where: { taskId: task.id, action: 'updated' },
      });
      const changes = JSON.parse(activity!.detail!).changes as string[];
      expect(changes).toContain('added to project: Beta');
    });

    it('11. findByBoard / findByStatus / findOne hydrate project {id, name, icon}', async () => {
      const project = await seedProject(prisma, { name: 'Hydrated' });
      const seeded = await seedTask(prisma, board.statuses[0].id, { projectId: project.id });

      const boardTasks = await service.findByBoard(board.id);
      expect(boardTasks[0].project).toMatchObject({ id: project.id, name: 'Hydrated', icon: '📦' });

      const statusTasks = await service.findByStatus(board.statuses[0].id);
      expect(statusTasks[0].project).toMatchObject({ id: project.id, name: 'Hydrated' });

      const found = await service.findOne(seeded.id);
      expect(found.project).toMatchObject({ id: project.id, name: 'Hydrated', icon: '📦' });
    });

    // Projects v2 §4: a task may only move within its own board — task numbers,
    // labels and doc numbers are board-scoped, so cross-board is BLOCKED.
    describe('same-board status guard + project kanban emits', () => {
      it('12. move to another board’s status → 400, row unchanged, no activity, no events', async () => {
        const otherBoard = await seedBoard(prisma);
        const task = await seedTask(prisma, board.statuses[0].id, { position: 7 });
        const { emitted, restore } = captureEvents();

        try {
          await expect(
            service.move(task.id, { statusId: otherBoard.statuses[1].id }, user),
          ).rejects.toThrow(BadRequestException);
          await expect(
            service.move(task.id, { statusId: otherBoard.statuses[1].id }, user),
          ).rejects.toThrow('Status belongs to a different board');

          const stored = await prisma.task.findUnique({ where: { id: task.id } });
          expect(stored!.statusId).toBe(board.statuses[0].id);
          expect(stored!.boardId).toBe(board.id);
          expect(stored!.position).toBe(7);
          expect(await prisma.activity.count({ where: { taskId: task.id } })).toBe(0);
          expect(emitted).toHaveLength(0);
        } finally {
          restore();
        }
      });

      it('13. update with another board’s statusId → 400 before ANY write (labels, row, activity, events)', async () => {
        const otherBoard = await seedBoard(prisma);
        const label = await seedLabel(prisma, board.id);
        const task = await seedTask(prisma, board.statuses[0].id, { title: 'Stay' });
        await prisma.taskLabel.create({ data: { taskId: task.id, labelId: label.id } });
        const { emitted, restore } = captureEvents();

        try {
          await expect(
            service.update(
              task.id,
              { statusId: otherBoard.statuses[1].id, title: 'Moved?', labelIds: [] },
              user,
            ),
          ).rejects.toThrow('Status belongs to a different board');

          const stored = await prisma.task.findUnique({ where: { id: task.id } });
          expect(stored!.statusId).toBe(board.statuses[0].id);
          expect(stored!.boardId).toBe(board.id);
          expect(stored!.title).toBe('Stay');
          expect(await prisma.taskLabel.count({ where: { taskId: task.id } })).toBe(1);
          expect(await prisma.activity.count({ where: { taskId: task.id } })).toBe(0);
          expect(emitted).toHaveLength(0);
        } finally {
          restore();
        }
      });

      it('14. same-board update to a new status still works', async () => {
        const task = await seedTask(prisma, board.statuses[0].id);
        const updated = await service.update(task.id, { statusId: board.statuses[2].id }, user);
        expect(updated.statusId).toBe(board.statuses[2].id);
      });

      it('15. moving a project-linked task also emits task.project.updated (previousProjectId = projectId)', async () => {
        const project = await seedProject(prisma, { name: 'Kanban' });
        const task = await seedTask(prisma, board.statuses[0].id, { projectId: project.id });
        const { emitted, restore } = captureEvents();

        try {
          await service.move(task.id, { statusId: board.statuses[2].id, position: 3 }, user);

          expect(emitted.filter((e) => e.event === 'task:moved')).toHaveLength(1);
          const projectEvents = emitted.filter((e) => e.event === 'task.project.updated');
          expect(projectEvents).toHaveLength(1);
          expect(projectEvents[0].boardId).toBeUndefined(); // global broadcast (spec §3)
          expect(projectEvents[0].data.id).toBe(task.id);
          expect(projectEvents[0].data.statusId).toBe(board.statuses[2].id);
          expect(projectEvents[0].data.projectId).toBe(project.id);
          expect(projectEvents[0].data.previousProjectId).toBe(project.id);
        } finally {
          restore();
        }
      });

      it('16. moving an unlinked task does NOT emit task.project.updated', async () => {
        const task = await seedTask(prisma, board.statuses[0].id);
        const { emitted, restore } = captureEvents();

        try {
          await service.move(task.id, { statusId: board.statuses[2].id }, user);
          expect(emitted.filter((e) => e.event === 'task:moved')).toHaveLength(1);
          expect(emitted.filter((e) => e.event === 'task.project.updated')).toHaveLength(0);
        } finally {
          restore();
        }
      });

      it('17. update changing the status of a linked task emits task.project.updated', async () => {
        const project = await seedProject(prisma, { name: 'Kanban' });
        const task = await seedTask(prisma, board.statuses[0].id, { projectId: project.id });
        const { emitted, restore } = captureEvents();

        try {
          await service.update(task.id, { statusId: board.statuses[1].id }, user);
          const projectEvents = emitted.filter((e) => e.event === 'task.project.updated');
          expect(projectEvents).toHaveLength(1);
          expect(projectEvents[0].data.projectId).toBe(project.id);
          expect(projectEvents[0].data.previousProjectId).toBe(project.id);
        } finally {
          restore();
        }
      });

      it('18. update of a linked task that touches neither status nor position does NOT emit it', async () => {
        const project = await seedProject(prisma, { name: 'Kanban' });
        const task = await seedTask(prisma, board.statuses[0].id, { projectId: project.id });
        const { emitted, restore } = captureEvents();

        try {
          await service.update(
            task.id,
            { title: 'Renamed', statusId: board.statuses[0].id, position: task.position },
            user,
          );
          expect(emitted.filter((e) => e.event === 'task.project.updated')).toHaveLength(0);
        } finally {
          restore();
        }
      });

      it('19. update changing projectId AND statusId emits task.project.updated exactly once', async () => {
        const projectA = await seedProject(prisma, { name: 'Alpha' });
        const projectB = await seedProject(prisma, { name: 'Beta' });
        const task = await seedTask(prisma, board.statuses[0].id, { projectId: projectA.id });
        const { emitted, restore } = captureEvents();

        try {
          await service.update(
            task.id,
            { projectId: projectB.id, statusId: board.statuses[2].id },
            user,
          );
          const projectEvents = emitted.filter((e) => e.event === 'task.project.updated');
          expect(projectEvents).toHaveLength(1);
          expect(projectEvents[0].data.projectId).toBe(projectB.id);
          expect(projectEvents[0].data.previousProjectId).toBe(projectA.id);
        } finally {
          restore();
        }
      });
    });
  });
});
