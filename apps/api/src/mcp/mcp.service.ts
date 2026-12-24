import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from '../events/events.service';
import { RelationsService } from '../relations/relations.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DocumentsService } from '../documents/documents.service';
import { CommentsService } from '../comments/comments.service';
import { MentionsService } from '../mentions/mentions.service';
import { MembersService } from '../members/members.service';
import { LabelsService } from '../labels/labels.service';
import { StatusesService } from '../statuses/statuses.service';
import { ViewsService } from '../views/views.service';
import { ProjectsService } from '../projects/projects.service';
import { AttachmentsService, SubjectType } from '../attachments/attachments.service';
import { DEFAULT_STATUSES } from '../statuses/status-defaults';
import { isTerminalType, stampsDoneAt } from '../statuses/status-types';

function withTaskNumber(task: any): any {
  const identifier = task.board?.identifier ?? task.status?.board?.identifier;
  return {
    ...task,
    taskNumber: identifier ? `${identifier}-${task.number}` : null,
  };
}

/**
 * Inline mirror of TasksService.validateParent (sub-task rules C1-C5).
 * MCP mirrors checks inline rather than delegating to TasksService.
 */
async function validateParent(
  prisma: PrismaService,
  parentId: string | null,
  context: { taskId?: string; boardId: string },
): Promise<void> {
  if (parentId === null) return;
  if (context.taskId && parentId === context.taskId) {
    throw new BadRequestException('A task cannot be its own parent');
  }
  const parent = await prisma.task.findUnique({ where: { id: parentId } });
  if (!parent) throw new NotFoundException('Parent task not found');
  if (parent.parentId) {
    throw new BadRequestException('Sub-tasks cannot have sub-tasks (single level only)');
  }
  if (context.taskId) {
    const childCount = await prisma.task.count({ where: { parentId: context.taskId } });
    if (childCount > 0) {
      throw new BadRequestException('Cannot nest a task that already has sub-tasks');
    }
  }
}

/**
 * Inline mirror of TasksService.validateProject (project rule P1).
 * P1: project must exist. Projects v2: the P2 same-board check is gone —
 * projects are workspace-level, so a task on ANY board may link to ANY
 * project. `projectId: null` is always allowed (un-assign).
 */
async function validateProject(
  prisma: PrismaService,
  projectId: string | null,
): Promise<{ id: string; name: string } | null> {
  if (projectId === null) return null;
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new NotFoundException('Project not found');
  return project;
}

interface McpRequest {
  method: string;
  params: any;
  id?: string | number;
}

export interface McpResponse {
  jsonrpc: '2.0';
  id?: string | number;
  result?: any;
  error?: { code: number; message: string };
}

export interface AuthUser {
  id: string;
  displayName: string;
  role: string;
}

@Injectable()
export class McpService {
  constructor(
    private prisma: PrismaService,
    private events: EventsService,
    private relations: RelationsService,
    private subscriptions: SubscriptionsService,
    private notifications: NotificationsService,
    private documents: DocumentsService,
    private comments: CommentsService,
    private mentions: MentionsService,
    private members: MembersService,
    private labelsService: LabelsService,
    private statusesService: StatusesService,
    private views: ViewsService,
    private projects: ProjectsService,
    private attachments: AttachmentsService,
  ) {}

  async handleRequest(req: McpRequest, user?: AuthUser): Promise<McpResponse> {
    try {
      const [resource, ...actionParts] = req.method.split('_');
      const action = actionParts.join('_');

      let result: any;

      switch (resource) {
        case 'boards':
          result = await this.handleBoards(action, req.params, user);
          break;
        case 'statuses':
          result = await this.handleStatuses(action, req.params, user);
          break;
        case 'tasks':
          result = await this.handleTasks(action, req.params, user);
          break;
        case 'task':
          result = await this.handleTasks(action, req.params, user);
          break;
        case 'comments':
          result = await this.handleComments(action, req.params, user);
          break;
        case 'labels':
          result = await this.handleLabels(action, req.params, user);
          break;
        case 'views':
          result = await this.handleViews(action, req.params, user);
          break;
        case 'projects':
          result = await this.handleProjects(action, req.params, user);
          break;
        case 'activity':
          result = await this.handleActivity(action, req.params);
          break;
        case 'relations':
          result = await this.handleRelations(action, req.params, user);
          break;
        case 'inbox':
          result = await this.handleInbox(action, req.params, user);
          break;
        case 'notifications':
          result = await this.handleNotifications(action, req.params, user);
          break;
        case 'members':
          result = await this.handleMembers(action, req.params, user);
          break;
        case 'documents':
          result = await this.handleDocuments(action, req.params, user);
          break;
        case 'attachments':
          result = await this.handleAttachments(action, req.params, user);
          break;
        default:
          return {
            jsonrpc: '2.0',
            id: req.id,
            error: { code: -32601, message: `Method not found: ${req.method}` },
          };
      }

      return { jsonrpc: '2.0', id: req.id, result };
    } catch (err: any) {
      return { jsonrpc: '2.0', id: req.id, error: { code: -32603, message: err.message } };
    }
  }

  private actorInfo(user?: AuthUser) {
    return { actorId: user?.id ?? null, actor: user?.displayName ?? 'agent' };
  }

  private async handleBoards(action: string, params: any, user?: AuthUser) {
    switch (action) {
      case 'list': {
        return this.prisma.board.findMany({
          include: { _count: { select: { statuses: true, members: true } }, members: true },
        });
      }
      case 'get': {
        return this.prisma.board.findUnique({
          where: { id: params.id },
          include: {
            statuses: {
              orderBy: { position: 'asc' },
              include: { tasks: { orderBy: { position: 'asc' } } },
            },
            labels: true,
          },
        });
      }
      case 'create': {
        const board = await this.prisma.board.create({
          data: {
            name: params.name,
            slug: params.slug,
            identifier: (params.identifier || '???').toUpperCase(),
            description: params.description,
            statuses: {
              create: DEFAULT_STATUSES,
            },
          },
          include: { statuses: true },
        });
        // Add creator as board admin
        if (user?.id) {
          await this.prisma.member.create({
            data: { boardId: board.id, userId: user.id, role: 'admin' },
          });
        }
        this.events.emit('board:created', board);
        return board;
      }
      case 'update': {
        await this.assertBoardAdmin(params.id, user);
        const data: Record<string, any> = {};
        if (params.name !== undefined) data.name = params.name;
        if (params.slug !== undefined) data.slug = params.slug;
        if (params.identifier !== undefined) data.identifier = params.identifier.toUpperCase();
        if (params.description !== undefined) data.description = params.description;
        if (params.icon !== undefined) data.icon = params.icon;
        const board = await this.prisma.board.update({
          where: { id: params.id },
          data,
        });
        this.events.emit('board:updated', board, params.id);
        return board;
      }
      case 'delete': {
        await this.assertBoardAdmin(params.id, user);
        await this.prisma.board.delete({ where: { id: params.id } });
        this.events.emit('board:deleted', { id: params.id }, params.id);
        return { deleted: true };
      }
      default:
        throw new Error(`Unknown action: boards_${action}`);
    }
  }

  private async handleStatuses(action: string, params: any, user?: AuthUser) {
    switch (action) {
      case 'list': {
        return this.prisma.status.findMany({
          where: { boardId: params.boardId },
          orderBy: { position: 'asc' },
          include: { _count: { select: { tasks: true } } },
        });
      }
      case 'create': {
        return this.statusesService.create(
          {
            boardId: params.boardId,
            name: params.name,
            type: params.type,
            position: params.position,
            color: params.color,
          },
          user,
        );
      }
      case 'update': {
        // Progress is computed server-side; strip any client-supplied value.
        const { progress: _ignored, ...statusParams } = params;
        return this.statusesService.update(params.id, statusParams, user);
      }
      case 'delete': {
        await this.statusesService.remove(params.id, user);
        return { deleted: true };
      }
      default:
        throw new Error(`Unknown action: statuses_${action}`);
    }
  }

  private async handleTasks(action: string, params: any, user?: AuthUser) {
    const { actorId, actor } = this.actorInfo(user);

    switch (action) {
      case 'list': {
        const where: any = {};
        if (params.boardId) where.boardId = params.boardId;
        if (params.statusId) where.statusId = params.statusId;
        if (params.assigneeId) where.assigneeId = params.assigneeId;
        // Sub-task filtering — parentId overrides include.
        if (params.parentId !== undefined) {
          where.parentId = params.parentId;
        } else if (params.include === 'top') {
          where.parentId = null;
        } else if (params.include === 'sub') {
          where.parentId = { not: null };
        }

        const tasks = await this.prisma.task.findMany({
          where,
          include: {
            status: true,
            board: { select: { identifier: true } },
            labels: { include: { label: true } },
            project: { select: { id: true, name: true, icon: true } },
            _count: {
              select: {
                comments: true,
                relationsTo: { where: { type: 'blocks' } },
                relationsFrom: { where: { type: 'blocks' } },
              },
            },
          },
          orderBy: { position: 'asc' },
          take: params.limit || 100,
        });
        return tasks.map(withTaskNumber);
      }
      case 'get': {
        const task = await this.prisma.task.findUnique({
          where: { id: params.id },
          include: {
            status: { include: { board: true } },
            board: { select: { identifier: true } },
            labels: { include: { label: true } },
            comments: { orderBy: { createdAt: 'desc' } },
            activity: { orderBy: { createdAt: 'desc' }, take: 20 },
            subTasks: {
              orderBy: { position: 'asc' },
              include: { board: { select: { identifier: true } } },
            },
            parent: {
              select: {
                id: true,
                number: true,
                title: true,
                board: { select: { identifier: true } },
              },
            },
            project: { select: { id: true, name: true, icon: true } },
            _count: {
              select: {
                comments: true,
                relationsTo: { where: { type: 'blocks' } },
                relationsFrom: { where: { type: 'blocks' } },
              },
            },
          },
        });
        if (!task) return null;
        return withTaskNumber({ ...task, subTasks: (task.subTasks ?? []).map(withTaskNumber) });
      }
      case 'search': {
        const taskNumMatch = params.query?.match(/^([A-Z]{1,3})-(\d+)$/i);
        if (taskNumMatch) {
          const [, prefix, numStr] = taskNumMatch;
          const results = await this.prisma.task.findMany({
            where: {
              board: { identifier: { equals: prefix.toUpperCase() } },
              number: parseInt(numStr, 10),
            },
            include: {
              status: { include: { board: true } },
              board: { select: { identifier: true } },
              labels: { include: { label: true } },
            },
            take: 20,
            orderBy: { updatedAt: 'desc' },
          });
          return results.map(withTaskNumber);
        }

        const results = await this.prisma.task.findMany({
          where: {
            OR: [
              { title: { contains: params.query } },
              { description: { contains: params.query } },
            ],
          },
          include: {
            status: { include: { board: true } },
            board: { select: { identifier: true } },
            labels: { include: { label: true } },
          },
          take: 20,
          orderBy: { updatedAt: 'desc' },
        });
        return results.map(withTaskNumber);
      }
      case 'create': {
        // Sub-task validation (C2, C3, C4). C1/C5 impossible pre-create.
        if (params.parentId) {
          const status = await this.prisma.status.findUniqueOrThrow({
            where: { id: params.statusId },
          });
          await validateParent(this.prisma, params.parentId, { boardId: status.boardId });
        }
        const task = await this.prisma.$transaction(async (tx) => {
          const status = await tx.status.findUniqueOrThrow({
            where: { id: params.statusId },
          });
          const board = await tx.board.findUniqueOrThrow({
            where: { id: status.boardId },
          });

          // Project linkage (P1). Null passes through. Runs before
          // numbering so a bad projectId never burns a task number.
          await validateProject(this.prisma, params.projectId ?? null);

          const taskNumber = board.nextTaskNum;
          await tx.board.update({
            where: { id: board.id },
            data: { nextTaskNum: taskNumber + 1 },
          });

          const maxPos = await tx.task.aggregate({
            where: { statusId: params.statusId },
            _max: { position: true },
          });

          return tx.task.create({
            data: {
              statusId: params.statusId,
              boardId: status.boardId,
              number: taskNumber,
              title: params.title,
              description: params.description ?? null,
              position: params.position ?? (maxPos._max.position ?? -1) + 1,
              priority: params.priority || 'medium',
              assigneeId: params.assigneeId ?? user?.id ?? null,
              dueDate: params.dueDate ? new Date(params.dueDate) : null,
              estimate: params.estimate ?? null,
              metadata: params.metadata ? JSON.stringify(params.metadata) : null,
              parentId: params.parentId ?? null,
              projectId: params.projectId ?? null,
              labels: params.labelIds?.length
                ? { create: params.labelIds.map((id: string) => ({ labelId: id })) }
                : undefined,
            },
            include: {
              labels: { include: { label: true } },
              status: { include: { board: true } },
              board: { select: { identifier: true } },
              project: { select: { id: true, name: true, icon: true } },
            },
          });
        });
        const createdActivity = await this.prisma.activity.create({
          data: {
            taskId: task.id,
            actorId,
            actor,
            action: 'created',
            detail: JSON.stringify({ title: task.title, parentId: params.parentId ?? null }),
          },
        });
        if (user) {
          await this.subscriptions.subscribe(task.id, user.id);
        }
        if (task.assigneeId && task.assigneeId !== user?.id) {
          await this.notifications.notifyAssignment(
            task.id,
            createdActivity.id,
            task.assigneeId,
            actor,
          );
        }
        this.events.emit('task:created', task, task.status?.boardId);
        // TasksService.create parity: project pages hold no board room.
        if (task.projectId !== null) {
          this.events.emit('task.project.updated', { ...task, previousProjectId: null });
        }
        return withTaskNumber(task);
      }
      case 'update': {
        const existing = await this.prisma.task.findUnique({ where: { id: params.id } });
        if (!existing) throw new Error('Task not found');

        const data: any = {};
        if (params.title !== undefined) data.title = params.title;
        if (params.description !== undefined) data.description = params.description;
        if (params.priority !== undefined) data.priority = params.priority;
        if (params.assigneeId !== undefined) data.assigneeId = params.assigneeId;
        if (params.dueDate !== undefined) data.dueDate = new Date(params.dueDate);
        if (params.estimate !== undefined) data.estimate = params.estimate;
        if (params.statusId !== undefined) {
          // Projects v2 §4 (TasksService.update parity): status changes stay
          // on the task's own board; checked before the label writes below.
          const status = params.statusId
            ? await this.prisma.status.findUnique({ where: { id: params.statusId } })
            : null;
          if (status && status.boardId !== existing.boardId) {
            throw new BadRequestException('Status belongs to a different board');
          }
          data.statusId = params.statusId;
        }
        if (params.position !== undefined) data.position = params.position;

        // Sub-task validation (C1-C5). parentId: null is always allowed (un-nest).
        let parentChanged = false;
        if (params.parentId !== undefined) {
          await validateParent(this.prisma, params.parentId, {
            taskId: params.id,
            boardId: existing.boardId,
          });
          data.parentId = params.parentId;
          parentChanged = true;
        }

        // Project linkage (P1). projectId: null is always allowed
        // (un-assign) — never truthy-gate this field, or clearing would
        // silently skip the write.
        let project: { id: string; name: string } | null = null;
        let projectChanged = false;
        if (params.projectId !== undefined) {
          data.projectId = params.projectId;
          if (params.projectId !== null) {
            project = await validateProject(this.prisma, params.projectId);
          }
          projectChanged = params.projectId !== existing.projectId;
        }

        if (params.labelIds !== undefined) {
          await this.prisma.taskLabel.deleteMany({ where: { taskId: params.id } });
          if (params.labelIds.length > 0) {
            await this.prisma.taskLabel.createMany({
              data: params.labelIds.map((id: string) => ({ taskId: params.id, labelId: id })),
            });
          }
        }

        const task = await this.prisma.task.update({
          where: { id: params.id },
          data,
          include: {
            labels: { include: { label: true } },
            status: { include: { board: true } },
            board: { select: { identifier: true } },
            project: { select: { id: true, name: true, icon: true } },
          },
        });

        const changes: string[] = [];
        if (params.title && params.title !== existing.title) changes.push(`title updated`);
        if (params.statusId && params.statusId !== existing.statusId) {
          const newStatus = await this.prisma.status.findUnique({ where: { id: params.statusId } });
          changes.push(`moved to ${newStatus?.name}`);
        }
        if (params.assigneeId && params.assigneeId !== existing.assigneeId)
          changes.push(`assigned to ${params.assigneeId}`);
        if (parentChanged) {
          if (params.parentId === null) changes.push('un-nested from parent');
          else changes.push(`set parent: ${params.parentId}`);
        }
        if (projectChanged) {
          if (params.projectId === null) changes.push('removed from project');
          else changes.push(`added to project: ${project!.name}`);
        }

        const assignedTo =
          params.assigneeId && params.assigneeId !== existing.assigneeId ? params.assigneeId : null;
        if (changes.length > 0) {
          const activity = await this.prisma.activity.create({
            data: {
              taskId: params.id,
              actorId,
              actor,
              action: 'updated',
              detail: JSON.stringify({ changes }),
            },
          });
          await this.notifications.dispatchFromActivity(activity);
          if (assignedTo && assignedTo !== actorId) {
            await this.notifications.notifyAssignment(params.id, activity.id, assignedTo, actor);
          }
        }

        // TFG-56 follow-up: parity with TasksService.update — clients need the
        // parent the task moved away from to invalidate the old parent's
        // detail query (its payload embeds the subTasks array).
        if (parentChanged) {
          this.events.emit(
            'task:updated',
            { ...task, previousParentId: existing.parentId },
            task.status?.boardId,
          );
        } else {
          this.events.emit('task:updated', task, task.status?.boardId);
        }
        // TFG-34: dedicated project-change event, mirroring TasksService.update —
        // room scope alone doesn't identify the project, and clients need
        // previousProjectId to invalidate the project the task moved away from.
        // Projects v2 §4: also fired when a linked task changes status/position.
        const kanbanChanged =
          (params.statusId !== undefined && params.statusId !== existing.statusId) ||
          (params.position !== undefined && params.position !== existing.position);
        if (projectChanged || (task.projectId !== null && kanbanChanged)) {
          this.events.emit('task.project.updated', {
            ...task,
            previousProjectId: existing.projectId,
          });
        }
        if (params.description !== undefined && params.description !== existing.description) {
          await this.mentions.processMentions(params.id, params.description, user);
        }
        return withTaskNumber(task);
      }
      case 'move': {
        const existing = await this.prisma.task.findUniqueOrThrow({ where: { id: params.id } });
        const maxPos = await this.prisma.task.aggregate({
          where: { statusId: params.statusId },
          _max: { position: true },
        });
        const targetStatus = await this.prisma.status.findUniqueOrThrow({
          where: { id: params.statusId },
        });
        // Projects v2 §4: cross-board moves are blocked, not re-boarded.
        if (targetStatus.boardId !== existing.boardId) {
          throw new BadRequestException('Status belongs to a different board');
        }
        const sourceStatus = await this.prisma.status.findUnique({
          where: { id: existing.statusId },
        });
        const now = new Date();
        const isClosedTarget = isTerminalType(targetStatus.type);
        const wasClosedSource = sourceStatus ? isTerminalType(sourceStatus.type) : false;
        const targetStampsDoneAt = stampsDoneAt(targetStatus.type);
        const doneAt = targetStampsDoneAt
          ? now
          : isClosedTarget
            ? null
            : wasClosedSource
              ? null
              : undefined;

        const data: any = {
          statusId: params.statusId,
          position: params.position ?? (maxPos._max.position ?? -1) + 1,
        };
        if (doneAt !== undefined) data.doneAt = doneAt;

        const task = await this.prisma.task.update({
          where: { id: params.id },
          data,
          include: {
            status: { include: { board: true } },
            board: { select: { identifier: true } },
            project: { select: { id: true, name: true, icon: true } },
          },
        });

        if (targetStatus.type === 'done') {
          const blockingRelations = await this.prisma.taskRelation.findMany({
            where: { fromTaskId: params.id, type: 'blocks' },
            include: { fromTask: { select: { boardId: true } } },
          });
          if (blockingRelations.length > 0) {
            await this.prisma.taskRelation.deleteMany({
              where: { fromTaskId: params.id, type: 'blocks' },
            });
            for (const rel of blockingRelations) {
              this.events.emit(
                'relation:deleted',
                {
                  relationId: rel.id,
                  type: 'blocks' as const,
                  fromTaskId: rel.fromTaskId,
                  toTaskId: rel.toTaskId,
                  boardId: rel.fromTask.boardId,
                },
                rel.fromTask.boardId,
              );
              await this.prisma.activity.create({
                data: {
                  taskId: rel.toTaskId,
                  actorId,
                  actor,
                  action: 'unblocked',
                  detail: JSON.stringify({ blockerTaskId: params.id, blockerCompleted: true }),
                },
              });
            }
          }
        }

        const newStatus = await this.prisma.status.findUnique({ where: { id: params.statusId } });
        const movedActivity = await this.prisma.activity.create({
          data: {
            taskId: params.id,
            actorId,
            actor,
            action: 'moved',
            detail: JSON.stringify({
              from: existing.statusId,
              to: params.statusId,
              statusName: newStatus?.name,
            }),
          },
        });
        await this.notifications.dispatchFromActivity(movedActivity);
        this.events.emit('task:moved', task, task.status?.boardId);
        // Projects v2 §4: project kanban freshness (TasksService.move parity).
        if (task.projectId !== null) {
          this.events.emit('task.project.updated', {
            ...task,
            previousProjectId: existing.projectId,
          });
        }
        return withTaskNumber(task);
      }
      case 'delete': {
        const existingTask = await this.prisma.task.findUnique({
          where: { id: params.id },
          select: { boardId: true, projectId: true },
        });
        await this.relations.cleanupForTask(params.id);
        await this.prisma.task.delete({ where: { id: params.id } });
        // boardId in the payload lets clients invalidate board queries
        // (parity with TasksService.remove).
        this.events.emit(
          'task:deleted',
          { id: params.id, boardId: existingTask?.boardId },
          existingTask?.boardId,
        );
        if (existingTask?.projectId) {
          this.events.emit('task.project.updated', {
            id: params.id,
            boardId: existingTask.boardId,
            projectId: null,
            previousProjectId: existingTask.projectId,
          });
        }
        return { deleted: true };
      }
      case 'subscribe': {
        if (!user) throw new Error('Authentication required');
        await this.subscriptions.subscribe(params.taskId, user.id);
        return { subscribed: true };
      }
      case 'unsubscribe': {
        if (!user) throw new Error('Authentication required');
        await this.subscriptions.unsubscribe(params.taskId, user.id);
        return { subscribed: false };
      }
      default:
        throw new Error(`Unknown action: tasks_${action}`);
    }
  }

  private async handleComments(action: string, params: any, user?: AuthUser) {
    const { actorId, actor: authorName } = this.actorInfo(user);

    switch (action) {
      case 'list': {
        return this.comments.findByTask(params.taskId);
      }
      case 'create': {
        return this.comments.create(
          {
            taskId: params.taskId,
            body: params.body,
            ...(params.parentId ? { parentId: params.parentId } : {}),
          },
          user,
        );
      }
      case 'delete': {
        const comment = await this.prisma.comment.findUnique({ where: { id: params.id } });
        if (!comment) throw new Error('Comment not found');

        const isAdmin = user?.role === 'admin';
        const isAuthor = comment.authorId === actorId;
        if (!isAuthor && !isAdmin) {
          throw new Error('You can only delete your own comments');
        }

        const task = await this.prisma.task.findUnique({
          where: { id: comment.taskId },
          include: { status: { select: { boardId: true } } },
        });

        const childCount = await this.prisma.comment.count({ where: { parentId: params.id } });
        if (childCount > 0) {
          await this.prisma.comment.update({
            where: { id: params.id },
            data: { deletedAt: new Date(), body: '' },
          });
        } else {
          await this.prisma.comment.delete({ where: { id: params.id } });
        }

        await this.prisma.activity.create({
          data: {
            taskId: comment.taskId,
            actorId,
            actor: authorName,
            action: 'deleted_comment',
          },
        });

        this.events.emit(
          'comment:deleted',
          { id: params.id, taskId: comment.taskId },
          task?.status?.boardId,
        );
        return { success: true };
      }
      case 'update': {
        return this.comments.update(params.id, params.body, user);
      }
      case 'react': {
        if (!user) throw new Error('Authentication required');
        return this.comments.react(params.commentId, params.emoji, user);
      }
      default:
        throw new Error(`Unknown action: comments_${action}`);
    }
  }

  private async handleLabels(action: string, params: any, user?: AuthUser) {
    switch (action) {
      case 'list': {
        return this.prisma.label.findMany({ where: { boardId: params.boardId } });
      }
      case 'create': {
        return this.labelsService.create(
          params.boardId,
          { name: params.name, color: params.color || '#6366f1' },
          user,
        );
      }
      case 'delete': {
        await this.labelsService.remove(params.id, user);
        return { deleted: true };
      }
      default:
        throw new Error(`Unknown action: labels_${action}`);
    }
  }

  private async handleViews(action: string, params: any, user?: AuthUser) {
    if (!user) throw new BadRequestException('Authentication required');
    switch (action) {
      case 'list': {
        if (!params.boardId) throw new BadRequestException('boardId is required');
        return this.views.findAll(params.boardId, user.id);
      }
      case 'get': {
        return this.views.findOne(params.id, user);
      }
      case 'create': {
        return this.views.create(
          {
            boardId: params.boardId,
            name: params.name,
            filters: params.filters ?? {},
            groupBy: params.groupBy,
            sortBy: params.sortBy,
            layout: params.layout,
            shared: params.shared ?? false,
            position: params.position,
          },
          user,
        );
      }
      case 'update': {
        return this.views.update(params.id, params, user);
      }
      case 'delete': {
        return this.views.remove(params.id, user);
      }
      default:
        throw new BadRequestException(`Unknown views action: ${action}`);
    }
  }

  // Thin delegation to ProjectsService — bot gate, defaults, events, and the
  // completedAt lifecycle live there; MCP only validates required params.
  // Projects v2: workspace-level — no boardId anywhere.
  private async handleProjects(action: string, params: any, user?: AuthUser) {
    if (!user) throw new BadRequestException('Authentication required');
    switch (action) {
      case 'list': {
        return this.projects.findAll();
      }
      case 'get':
        return this.projects.findOne(params.id);
      case 'create':
        return this.projects.create(
          {
            name: params.name,
            description: params.description,
            icon: params.icon,
            leadId: params.leadId,
            status: params.status,
            startDate: params.startDate,
            targetDate: params.targetDate,
          },
          user,
        );
      case 'update':
        return this.projects.update(params.id, params, user);
      case 'delete':
        await this.projects.remove(params.id, user);
        return { deleted: true };
      default:
        throw new BadRequestException(`Unknown projects action: ${action}`);
    }
  }

  private async handleActivity(action: string, params: any) {
    switch (action) {
      case 'list': {
        const where: any = {};
        if (params.taskId) where.taskId = params.taskId;
        if (params.boardId) where.task = { status: { boardId: params.boardId } };

        return this.prisma.activity.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: params.limit || 50,
          include: { task: { select: { id: true, title: true } } },
        });
      }
      default:
        throw new Error(`Unknown action: activity_${action}`);
    }
  }

  // Delegates to RelationsService — graph logic lives there, not inline.
  private async handleRelations(action: string, params: any, user?: AuthUser) {
    switch (action) {
      case 'list':
        return this.relations.list(params.taskId);
      case 'create':
        return this.relations.create(
          params.taskId,
          {
            otherTaskId: params.otherTaskId,
            type: params.type,
            direction: params.direction,
          },
          user ? { id: user.id, displayName: user.displayName } : undefined,
        );
      case 'delete':
        return this.relations.delete(
          params.relationId,
          user ? { id: user.id, displayName: user.displayName } : undefined,
        );
      default:
        throw new Error(`Unknown action: relations_${action}`);
    }
  }

  private async handleInbox(action: string, params: any, user?: AuthUser) {
    switch (action) {
      case 'list': {
        if (!user) throw new Error('Authentication required');
        return this.notifications.listForUser(user.id, params.filter ?? 'all', params.limit);
      }
      default:
        throw new Error(`Unknown action: inbox_${action}`);
    }
  }

  private async handleNotifications(action: string, params: any, user?: AuthUser) {
    switch (action) {
      case 'mark_read': {
        if (!user) throw new Error('Authentication required');
        if (params.id) {
          await this.notifications.markRead(params.id, user.id);
          return { updated: 1 };
        }
        return this.notifications.markAllRead(user.id);
      }
      default:
        throw new Error(`Unknown action: notifications_${action}`);
    }
  }

  private async handleMembers(action: string, params: any, user?: AuthUser) {
    if (!user) throw new Error('Authentication required');
    switch (action) {
      case 'list':
        return this.members.findByBoard(params.boardId);
      case 'add': {
        return this.members.addMember(
          params.boardId,
          user.id,
          params.userId,
          params.role || 'member',
        );
      }
      case 'remove':
        return this.members.removeMember(params.boardId, user.id, params.userId);
      case 'join':
        return this.members.join(params.boardId, user.id);
      case 'leave':
        return this.members.leave(params.boardId, user.id);
      default:
        throw new Error(`Unknown action: members_${action}`);
    }
  }

  private async handleDocuments(action: string, params: any, user?: AuthUser) {
    const { actorId, actor } = this.actorInfo(user);

    switch (action) {
      case 'list': {
        const where: any = {};
        if (params.boardId) where.boardId = params.boardId;
        if (params.taskId) where.taskId = params.taskId;
        if (params.projectId) where.projectId = params.projectId;
        const docs = await this.prisma.document.findMany({
          where,
          include: {
            board: { select: { identifier: true } },
            task: { select: { id: true, number: true, title: true } },
            project: { select: { id: true, name: true, icon: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: params.limit || 100,
        });
        return docs.map((d: any) => {
          const { body, ...rest } = d;
          return { ...rest, docNumber: `D-${d.number}` };
        });
      }
      case 'get': {
        const doc = await this.prisma.document.findUnique({
          where: { id: params.id },
          include: {
            board: { select: { identifier: true } },
            task: { select: { id: true, number: true, title: true } },
            project: { select: { id: true, name: true, icon: true } },
          },
        });
        if (!doc) throw new Error('Document not found');
        return {
          ...doc,
          // Project documents have no board or task.
          taskNumber: doc.task ? `${doc.board.identifier}-${doc.task.number}` : null,
          docNumber: `D-${doc.number}`,
        };
      }
      case 'create': {
        // Task XOR project — DocumentsService enforces it.
        const doc = await this.documents.create(
          { taskId: params.taskId, projectId: params.projectId },
          { title: params.title, body: params.body },
          { id: actorId, displayName: actor },
        );
        return doc;
      }
      case 'update': {
        const data: Record<string, any> = {};
        if (params.title !== undefined) data.title = params.title;
        if (params.body !== undefined) data.body = params.body;
        return this.documents.update(params.id, data, { id: actorId, displayName: actor });
      }
      case 'delete': {
        await this.documents.remove(params.id, { id: actorId, displayName: actor });
        return { deleted: true };
      }
      default:
        throw new Error(`Unknown action: documents_${action}`);
    }
  }

  private async handleAttachments(action: string, params: any, user?: AuthUser) {
    switch (action) {
      case 'list': {
        return this.attachments.list(params.subjectType as SubjectType, params.subjectId);
      }
      case 'get_meta': {
        const { storageKey, ...meta } = await this.attachments.findForDownload(params.id);
        return meta;
      }
      case 'upload': {
        if (typeof params.base64Content !== 'string' || !params.base64Content) {
          throw new Error('base64Content is required');
        }
        const content = Buffer.from(params.base64Content, 'base64');
        // Round-trip sanity: re-encode the decoded buffer and compare with the input
        // (padding-stripped). Buffer.from silently skips whitespace/garbage and
        // misinterprets base64url (-/_), so a mismatch means the input was invalid base64.
        if (
          content.toString('base64').replace(/=+$/, '') !== params.base64Content.replace(/=+$/, '')
        ) {
          throw new Error('base64Content is not valid base64');
        }
        return this.attachments.create({
          subjectType: params.subjectType as SubjectType,
          subjectId: params.subjectId,
          filename: params.filename,
          mimeType: params.mimeType,
          content,
          user,
        });
      }
      case 'delete': {
        await this.attachments.remove(params.id, user);
        return { success: true };
      }
      default:
        throw new Error(`Unknown action: attachments_${action}`);
    }
  }

  private async isBoardAdmin(boardId: string, userId: string): Promise<boolean> {
    return this.members.isBoardAdmin(boardId, userId);
  }

  /**
   * Board-level admin gate for destructive/config operations (boards_update, boards_delete).
   * Must be called with the authenticated user. If the board has no admin member rows at
   * all (legacy boards), we allow the call as a pragmatic fallback. Otherwise the caller
   * must be an admin on the board.
   */
  private async assertBoardAdmin(boardId: string, user?: AuthUser) {
    if (!user?.id) throw new Error('Admin access required');
    const userRow = await this.prisma.user.findUnique({ where: { id: user.id } });
    if (userRow?.role === 'admin') return;
    const admins = await this.prisma.member.findMany({
      where: { boardId, role: 'admin' },
    });
    if (admins.length === 0) return; // legacy board with no admin rows — allow
    const isAdmin = admins.some((m) => m.userId === user.id);
    if (!isAdmin) throw new Error('Only board admins can perform this action');
  }
}
