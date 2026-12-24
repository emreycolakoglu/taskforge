import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { PushService } from '../push/push.service';

interface ActivityInput {
  id: string;
  taskId: string;
  actorId: string | null;
  actor: string;
  action: string;
  detail: string | null;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private prisma: PrismaService,
    private events: EventsService,
    private push: PushService,
  ) {}

  private isNotifying(activity: ActivityInput): boolean {
    if (activity.action === 'commented') return true;
    if (activity.action === 'moved') return true;
    return false;
  }

  async dispatchFromActivity(activity: ActivityInput): Promise<void> {
    if (!this.isNotifying(activity)) return;

    const subscriptions = await this.prisma.taskSubscription.findMany({
      where: { taskId: activity.taskId, userId: { not: activity.actorId ?? '__none__' } },
    });
    if (subscriptions.length === 0) return;

    const task = await this.prisma.task.findUnique({
      where: { id: activity.taskId },
      include: { board: { select: { identifier: true } } },
    });
    if (!task) return;
    const taskNumber = task.board?.identifier
      ? `${task.board.identifier}-${task.number}`
      : `#${task.number}`;

    const summary = this.buildSummary(
      activity.actor,
      activity.action,
      taskNumber,
      task.title,
      activity.detail,
    );

    const rows = subscriptions.map((s) => ({
      userId: s.userId,
      taskId: activity.taskId,
      activityId: activity.id,
      action: activity.action,
      summary,
    }));

    await this.prisma.notification.createMany({ data: rows });

    for (const row of rows) {
      const created = await this.prisma.notification.findFirst({
        where: { userId: row.userId, activityId: activity.id },
      });
      if (created) {
        this.events.emit('notification:created', created, undefined, { userRoom: row.userId });
        this.pushNotification(created);
      }
    }
  }

  /**
   * Direct mention notifications (TFG-33). These bypass dispatchFromActivity:
   * mentioned users are notified explicitly, regardless of subscription state,
   * with a dedicated summary. Emits to each user's socket room.
   */
  async notifyMentions(
    taskId: string,
    activityId: string,
    userIds: string[],
    actorName: string,
  ): Promise<void> {
    if (userIds.length === 0) return;

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: { board: { select: { identifier: true } } },
    });
    if (!task) return;
    const taskNumber = task.board?.identifier
      ? `${task.board.identifier}-${task.number}`
      : `#${task.number}`;

    const summary = `@${actorName} mentioned you in ${taskNumber} "${task.title}"`;

    await this.prisma.notification.createMany({
      data: userIds.map((userId) => ({
        userId,
        taskId,
        activityId,
        action: 'mentioned',
        summary,
      })),
    });

    for (const userId of userIds) {
      const created = await this.prisma.notification.findFirst({
        where: { userId, activityId },
      });
      if (created) {
        this.events.emit('notification:created', created, undefined, { userRoom: userId });
        this.pushNotification(created);
      }
    }
  }

  async notifyAssignment(
    taskId: string,
    activityId: string,
    assigneeId: string,
    actorName: string,
  ): Promise<void> {
    if (!assigneeId) return;

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: { board: { select: { identifier: true } } },
    });
    if (!task) return;
    const taskNumber = task.board?.identifier
      ? `${task.board.identifier}-${task.number}`
      : `#${task.number}`;

    const summary = `${actorName} assigned ${taskNumber} "${task.title}" to you`;

    await this.prisma.notification.createMany({
      data: [
        {
          userId: assigneeId,
          taskId,
          activityId,
          action: 'assigned',
          summary,
        },
      ],
    });

    const created = await this.prisma.notification.findFirst({
      where: { userId: assigneeId, activityId, action: 'assigned' },
    });
    if (created) {
      this.events.emit('notification:created', created, undefined, { userRoom: assigneeId });
      this.pushNotification(created);
    }
  }

  /**
   * Push the notification to every subscribed device, detached from the request
   * path: inbox delivery (DB row + socket emit) has already happened and a slow
   * or unreachable push endpoint must never stall mutations or other recipients'
   * socket updates. All rejections are caught and logged so a push failure can
   * never fail notification creation or surface as an unhandled rejection.
   */
  private pushNotification(n: { id: string; userId: string; summary: string }): void {
    void Promise.resolve()
      .then(() =>
        this.push.sendToUser(n.userId, {
          title: 'TaskForge',
          body: n.summary,
          url: `/inbox/${n.id}`,
          tag: n.id,
        }),
      )
      .catch((err: any) => {
        this.logger.warn(`Push delivery failed for notification ${n.id}: ${err?.message ?? err}`);
      });
  }

  private buildSummary(
    actor: string,
    action: string,
    taskNumber: string,
    title: string,
    detail: string | null,
  ): string {
    if (action === 'commented') {
      return `${actor} commented on ${taskNumber} "${title}"`;
    }
    if (action === 'moved') {
      let statusName = '';
      try {
        statusName = detail ? (JSON.parse(detail).statusName ?? '') : '';
      } catch {
        statusName = '';
      }
      const suffix = statusName ? ` to ${statusName}` : '';
      return `${actor} moved ${taskNumber} "${title}"${suffix}`;
    }
    return `${actor} ${action} ${taskNumber} "${title}"`;
  }

  async listForUser(userId: string, filter: 'unread' | 'all' = 'all', limit = 50) {
    const where: any = { userId };
    if (filter === 'unread') where.readAt = null;
    return this.prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        task: {
          select: { id: true, title: true, number: true, board: { select: { identifier: true } } },
        },
      },
    });
  }

  async markRead(id: string, userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }

  async unreadCount(userId: string): Promise<{ count: number }> {
    const count = await this.prisma.notification.count({
      where: { userId, readAt: null },
    });
    return { count };
  }
}
