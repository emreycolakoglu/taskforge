import { Test, TestingModule } from '@nestjs/testing';
import { NotificationsService } from './notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { PushService } from '../push/push.service';
import {
  createTestPrisma,
  seedBoard,
  seedTask,
  seedUser,
  seedSubscription,
} from '../../test/setup';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let prisma: PrismaService;
  let events: EventsService;
  let push: { sendToUser: jest.Mock };
  let board: any;
  let task: any;
  let actor: any;
  let subscriber: any;
  let watcher: any;

  beforeAll(async () => {
    prisma = createTestPrisma() as unknown as PrismaService;
    events = new EventsService();
    push = { sendToUser: jest.fn().mockResolvedValue(undefined) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventsService, useValue: events },
        { provide: PushService, useValue: push },
      ],
    }).compile();
    service = module.get<NotificationsService>(NotificationsService);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    push.sendToUser.mockResolvedValue(undefined);
    board = await seedBoard(prisma);
    task = await seedTask(prisma, board.statuses[0].id, { title: 'Fix login' });
    actor = await seedUser(prisma, { displayName: 'Actor' });
    subscriber = await seedUser(prisma, { displayName: 'Subscriber' });
    watcher = await seedUser(prisma, { displayName: 'Watcher' });
    await seedSubscription(prisma, task.id, subscriber.id);
  });

  afterEach(async () => {
    await prisma.notification.deleteMany();
    await prisma.taskSubscription.deleteMany();
    await prisma.activity.deleteMany();
    await prisma.comment.deleteMany();
    await prisma.task.deleteMany();
    await prisma.label.deleteMany();
    await prisma.status.deleteMany();
    await prisma.member.deleteMany();
    await prisma.board.deleteMany();
    await prisma.user.deleteMany();
  });

  async function makeActivity(action: string, detail: object, actorId: string, actorName: string) {
    return prisma.activity.create({
      data: { taskId: task.id, action, actorId, actor: actorName, detail: JSON.stringify(detail) },
    });
  }

  describe('dispatchFromActivity — filter', () => {
    it('commented notifies subscribers, excludes actor', async () => {
      const activity = await makeActivity(
        'commented',
        { commentId: 'c1' },
        actor.id,
        actor.displayName,
      );
      await service.dispatchFromActivity(activity);
      const notifs = await prisma.notification.findMany({ where: { userId: subscriber.id } });
      expect(notifs).toHaveLength(1);
      expect(notifs[0].action).toBe('commented');
      expect(notifs[0].summary).toContain(actor.displayName);
      expect(notifs[0].summary).toContain(`${board.identifier}-${task.number}`);
      const actorNotifs = await prisma.notification.findMany({ where: { userId: actor.id } });
      expect(actorNotifs).toHaveLength(0);
    });

    it('updated with only title change does NOT notify', async () => {
      const activity = await makeActivity(
        'updated',
        { changes: ['title updated'] },
        actor.id,
        actor.displayName,
      );
      await service.dispatchFromActivity(activity);
      const notifs = await prisma.notification.findMany({ where: { userId: subscriber.id } });
      expect(notifs).toHaveLength(0);
    });

    it('created does NOT notify', async () => {
      const activity = await makeActivity(
        'created',
        { title: 'Fix login' },
        actor.id,
        actor.displayName,
      );
      await service.dispatchFromActivity(activity);
      const notifs = await prisma.notification.findMany({ where: { userId: subscriber.id } });
      expect(notifs).toHaveLength(0);
    });

    it('moved notifies subscribers, excludes actor', async () => {
      const activity = await makeActivity(
        'moved',
        { to: 'status-id', statusName: 'In Progress' },
        actor.id,
        actor.displayName,
      );
      await service.dispatchFromActivity(activity);
      const notifs = await prisma.notification.findMany({ where: { userId: subscriber.id } });
      expect(notifs).toHaveLength(1);
      expect(notifs[0].action).toBe('moved');
      expect(notifs[0].summary).toContain('moved');
      expect(notifs[0].summary).toContain('In Progress');
      expect(notifs[0].summary).toContain(`${board.identifier}-${task.number}`);
      const actorNotifs = await prisma.notification.findMany({ where: { userId: actor.id } });
      expect(actorNotifs).toHaveLength(0);
    });

    it('no subscribers → no notifications, no error', async () => {
      await prisma.taskSubscription.deleteMany({});
      const activity = await makeActivity(
        'commented',
        { commentId: 'c1' },
        actor.id,
        actor.displayName,
      );
      await expect(service.dispatchFromActivity(activity)).resolves.not.toThrow();
    });
  });

  describe('notifyAssignment', () => {
    it('creates an assigned notification for the assignee with a "to you" summary', async () => {
      const activity = await makeActivity(
        'updated',
        { changes: [`assigned to ${watcher.id}`] },
        actor.id,
        actor.displayName,
      );

      await service.notifyAssignment(task.id, activity.id, watcher.id, actor.displayName);

      const rows = await prisma.notification.findMany({ where: { userId: watcher.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0].action).toBe('assigned');
      expect(rows[0].summary).toBe(
        `${actor.displayName} assigned ${board.identifier}-${task.number} "${task.title}" to you`,
      );
    });
  });

  describe('notifyMentions', () => {
    it('creates a mentioned notification with the @-summary for each user', async () => {
      const activity = await prisma.activity.create({
        data: { taskId: task.id, actorId: actor.id, actor: actor.displayName, action: 'mentioned' },
      });

      await service.notifyMentions(
        task.id,
        activity.id,
        [subscriber.id, watcher.id],
        actor.displayName,
      );

      const rows = await prisma.notification.findMany({ where: { action: 'mentioned' } });
      expect(rows).toHaveLength(2);
      expect(rows[0].summary).toBe(
        `@${actor.displayName} mentioned you in ${board.identifier}-${task.number} "${task.title}"`,
      );
    });

    it('does nothing for an unknown taskId', async () => {
      const activity = await prisma.activity.create({
        data: { taskId: task.id, actorId: actor.id, actor: actor.displayName, action: 'mentioned' },
      });

      await service.notifyMentions('nope', activity.id, [subscriber.id], actor.displayName);

      expect(await prisma.notification.count()).toBe(0);
    });

    it('does nothing when userIds is empty', async () => {
      const activity = await prisma.activity.create({
        data: { taskId: task.id, actorId: actor.id, actor: actor.displayName, action: 'mentioned' },
      });

      await service.notifyMentions(task.id, activity.id, [], actor.displayName);

      expect(await prisma.notification.count()).toBe(0);
    });
  });

  describe('push delivery', () => {
    it('pushes the commented summary to subscribers', async () => {
      const activity = await makeActivity(
        'commented',
        { commentId: 'c1' },
        actor.id,
        actor.displayName,
      );
      await service.dispatchFromActivity(activity);
      const created = await prisma.notification.findFirstOrThrow({
        where: { userId: subscriber.id },
      });
      expect(push.sendToUser).toHaveBeenCalledWith(subscriber.id, {
        title: 'TaskForge',
        body: created.summary,
        url: `/inbox/${created.id}`,
        tag: created.id,
      });
    });

    it('pushes the mention summary to each mentioned user', async () => {
      const activity = await prisma.activity.create({
        data: { taskId: task.id, actorId: actor.id, actor: actor.displayName, action: 'mentioned' },
      });
      await service.notifyMentions(
        task.id,
        activity.id,
        [subscriber.id, watcher.id],
        actor.displayName,
      );
      expect(push.sendToUser).toHaveBeenCalledTimes(2);
      expect(push.sendToUser).toHaveBeenCalledWith(subscriber.id, {
        title: 'TaskForge',
        body: `@${actor.displayName} mentioned you in ${board.identifier}-${task.number} "${task.title}"`,
        url: expect.stringMatching(/^\/inbox\//),
        tag: expect.any(String),
      });
      expect(push.sendToUser).toHaveBeenCalledWith(watcher.id, expect.anything());
    });

    it('pushes the assignment summary to the assignee', async () => {
      const activity = await makeActivity(
        'updated',
        { changes: [`assigned to ${watcher.id}`] },
        actor.id,
        actor.displayName,
      );
      await service.notifyAssignment(task.id, activity.id, watcher.id, actor.displayName);
      const created = await prisma.notification.findFirstOrThrow({
        where: { userId: watcher.id },
      });
      expect(push.sendToUser).toHaveBeenCalledWith(watcher.id, {
        title: 'TaskForge',
        body: created.summary,
        url: `/inbox/${created.id}`,
        tag: created.id,
      });
    });

    it('a push rejection does not fail notification creation', async () => {
      push.sendToUser.mockRejectedValueOnce(new Error('boom'));
      const activity = await makeActivity(
        'commented',
        { commentId: 'c1' },
        actor.id,
        actor.displayName,
      );
      await expect(service.dispatchFromActivity(activity)).resolves.not.toThrow();
      const rows = await prisma.notification.findMany({ where: { userId: subscriber.id } });
      expect(rows).toHaveLength(1);
    });

    it('does not wait for a slow push before resolving and emitting socket events', async () => {
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      push.sendToUser.mockReturnValueOnce(pending);
      const emitted: string[] = [];
      const observer = events.observe().subscribe((e) => emitted.push(e.event));

      try {
        const activity = await makeActivity(
          'commented',
          { commentId: 'c1' },
          actor.id,
          actor.displayName,
        );
        await expect(service.dispatchFromActivity(activity)).resolves.toBeUndefined();
        await new Promise((resolve) => setImmediate(resolve));

        expect(push.sendToUser).toHaveBeenCalledTimes(1);
        expect(emitted).toContain('notification:created');
        expect(await prisma.notification.count({ where: { userId: subscriber.id } })).toBe(1);

        release();
        await pending;
      } finally {
        observer.unsubscribe();
      }
    });

    it('notifyMentions and notifyAssignment also resolve without waiting for push', async () => {
      push.sendToUser.mockImplementation(() => new Promise<void>(() => {}));
      const activity = await makeActivity(
        'updated',
        { changes: [`assigned to ${watcher.id}`] },
        actor.id,
        actor.displayName,
      );

      await expect(
        service.notifyAssignment(task.id, activity.id, watcher.id, actor.displayName),
      ).resolves.toBeUndefined();
      await expect(
        service.notifyMentions(task.id, activity.id, [subscriber.id], actor.displayName),
      ).resolves.toBeUndefined();
      expect(push.sendToUser).toHaveBeenCalledTimes(2);
    });

    it('swallows a detached push rejection without an unhandled rejection', async () => {
      const onUnhandled = jest.fn();
      process.on('unhandledRejection', onUnhandled);
      try {
        push.sendToUser.mockRejectedValueOnce(new Error('provider exploded'));
        const activity = await makeActivity(
          'updated',
          { changes: [`assigned to ${watcher.id}`] },
          actor.id,
          actor.displayName,
        );
        await expect(
          service.notifyAssignment(task.id, activity.id, watcher.id, actor.displayName),
        ).resolves.toBeUndefined();
        await new Promise((resolve) => setImmediate(resolve));

        expect(onUnhandled).not.toHaveBeenCalled();
        expect(await prisma.notification.count({ where: { userId: watcher.id } })).toBe(1);
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    });
  });

  describe('listForUser', () => {
    it('returns newest first; includes task + board identifier', async () => {
      const activity = await makeActivity(
        'commented',
        { commentId: 'c1' },
        actor.id,
        actor.displayName,
      );
      await service.dispatchFromActivity(activity);
      const list = await service.listForUser(subscriber.id);
      expect(list).toHaveLength(1);
      expect(list[0].task.board.identifier).toBe(board.identifier);
    });

    it('filter=unread excludes read notifications', async () => {
      const activity = await makeActivity(
        'commented',
        { commentId: 'c1' },
        actor.id,
        actor.displayName,
      );
      await service.dispatchFromActivity(activity);
      const notif = await prisma.notification.findFirst({ where: { userId: subscriber.id } });
      await prisma.notification.update({ where: { id: notif!.id }, data: { readAt: new Date() } });
      const unread = await service.listForUser(subscriber.id, 'unread');
      expect(unread).toHaveLength(0);
    });
  });

  describe('markRead', () => {
    it('sets readAt', async () => {
      const activity = await makeActivity(
        'commented',
        { commentId: 'c1' },
        actor.id,
        actor.displayName,
      );
      await service.dispatchFromActivity(activity);
      const notif = await prisma.notification.findFirst({ where: { userId: subscriber.id } });
      await service.markRead(notif!.id, subscriber.id);
      const refreshed = await prisma.notification.findUnique({ where: { id: notif!.id } });
      expect(refreshed!.readAt).not.toBeNull();
    });

    it('is idempotent — marking read again does not throw', async () => {
      const activity = await makeActivity(
        'commented',
        { commentId: 'c1' },
        actor.id,
        actor.displayName,
      );
      await service.dispatchFromActivity(activity);
      const notif = await prisma.notification.findFirst({ where: { userId: subscriber.id } });
      await service.markRead(notif!.id, subscriber.id);
      await expect(service.markRead(notif!.id, subscriber.id)).resolves.not.toThrow();
    });

    it("does not mark another user's notification", async () => {
      const activity = await makeActivity(
        'commented',
        { commentId: 'c1' },
        actor.id,
        actor.displayName,
      );
      await service.dispatchFromActivity(activity);
      const notif = await prisma.notification.findFirst({ where: { userId: subscriber.id } });
      await service.markRead(notif!.id, actor.id);
      const refreshed = await prisma.notification.findUnique({ where: { id: notif!.id } });
      expect(refreshed!.readAt).toBeNull();
    });
  });

  describe('markAllRead', () => {
    it("marks all of the user's notifications read", async () => {
      const a1 = await makeActivity('commented', { commentId: 'c1' }, actor.id, actor.displayName);
      await service.dispatchFromActivity(a1);
      const a2 = await makeActivity('commented', { commentId: 'c2' }, actor.id, actor.displayName);
      await service.dispatchFromActivity(a2);
      const result = await service.markAllRead(subscriber.id);
      expect(result.updated).toBe(2);
      const unread = await prisma.notification.count({
        where: { userId: subscriber.id, readAt: null },
      });
      expect(unread).toBe(0);
    });

    it("leaves other users' notifications untouched", async () => {
      const other = await seedUser(prisma, { displayName: 'Other' });
      await seedSubscription(prisma, task.id, other.id);
      const a1 = await makeActivity('commented', { commentId: 'c1' }, actor.id, actor.displayName);
      await service.dispatchFromActivity(a1);
      await service.markAllRead(subscriber.id);
      const otherUnread = await prisma.notification.count({
        where: { userId: other.id, readAt: null },
      });
      expect(otherUnread).toBe(1);
    });
  });

  describe('unreadCount', () => {
    it('counts only readAt IS NULL for the user', async () => {
      const a1 = await makeActivity('commented', { commentId: 'c1' }, actor.id, actor.displayName);
      await service.dispatchFromActivity(a1);
      const a2 = await makeActivity('commented', { commentId: 'c2' }, actor.id, actor.displayName);
      await service.dispatchFromActivity(a2);
      const notifs = await prisma.notification.findMany({ where: { userId: subscriber.id } });
      await prisma.notification.update({
        where: { id: notifs[0].id },
        data: { readAt: new Date() },
      });
      const result = await service.unreadCount(subscriber.id);
      expect(result).toEqual({ count: 1 });
    });
  });
});
