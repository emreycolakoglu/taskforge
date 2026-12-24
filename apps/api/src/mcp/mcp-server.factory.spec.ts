import { McpServerFactory } from './mcp-server.factory';
import { McpService } from './mcp.service';
import { EventsService } from '../events/events.service';
import { RelationsService } from '../relations/relations.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PushService } from '../push/push.service';
import { DocumentsService } from '../documents/documents.service';
import { CommentsService } from '../comments/comments.service';
import { MentionsService } from '../mentions/mentions.service';
import { MembersService } from '../members/members.service';
import { LabelsService } from '../labels/labels.service';
import { StatusesService } from '../statuses/statuses.service';
import { ViewsService } from '../views/views.service';
import { ProjectsService } from '../projects/projects.service';
import { AttachmentsService } from '../attachments/attachments.service';
import { LocalDiskDriver } from '../storage/local-disk.driver';
import { PrismaService } from '../prisma/prisma.service';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { TOOL_NAMES } from './tool-definitions';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createTestPrisma, seedUser } from '../../test/setup';

describe('McpServerFactory', () => {
  let prisma: PrismaService;
  let factory: McpServerFactory;
  let user: any;
  let storageRoot: string;

  beforeAll(async () => {
    prisma = createTestPrisma() as unknown as PrismaService;
    const events = new EventsService();
    const relations = new RelationsService(prisma as any, events);
    const subscriptions = new SubscriptionsService(prisma as any);
    const notifications = new NotificationsService(
      prisma as any,
      events,
      new PushService(prisma as any),
    );
    storageRoot = mkdtempSync(join(tmpdir(), 'tf-mcp-factory-'));
    const attachments = new AttachmentsService(
      prisma as any,
      events,
      new MembersService(prisma as any),
      new LocalDiskDriver(storageRoot),
    );
    const mcpService = new McpService(
      prisma as any,
      events,
      relations,
      subscriptions,
      notifications,
      new DocumentsService(prisma as any, events, attachments),
      new CommentsService(
        prisma as any,
        events,
        notifications,
        new MentionsService(prisma as any, notifications),
        attachments,
      ),
      new MentionsService(prisma as any, notifications),
      new MembersService(prisma as any),
      new LabelsService(prisma as any, events, new MembersService(prisma as any)),
      new StatusesService(prisma as any, events, new MembersService(prisma as any), attachments),
      new ViewsService(prisma as any, events, new MembersService(prisma as any)),
      new ProjectsService(prisma as any, events, attachments),
      attachments,
    );
    factory = new McpServerFactory(mcpService);
  });

  afterAll(async () => {
    rmSync(storageRoot, { recursive: true, force: true });
    await prisma.$disconnect();
  });

  afterEach(async () => {
    await prisma.notification.deleteMany();
    await prisma.taskSubscription.deleteMany();
    await prisma.taskRelation.deleteMany();
    await prisma.taskLabel.deleteMany();
    await prisma.activity.deleteMany();
    await prisma.comment.deleteMany();
    await prisma.task.deleteMany();
    await prisma.label.deleteMany();
    await prisma.status.deleteMany();
    await prisma.member.deleteMany();
    await prisma.board.deleteMany();
    await prisma.session.deleteMany();
    await prisma.user.deleteMany();
  });

  it('registers all taskforge tools', async () => {
    user = await seedUser(prisma as any);
    const server = factory.create(user);

    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);

    const toolsListResponse = await new Promise<any>((resolve, reject) => {
      clientTransport.onmessage = (msg) => {
        if ((msg as any).id === 1) resolve(msg);
      };
      clientTransport
        .send({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {},
        } as any)
        .catch(reject);
      setTimeout(() => reject(new Error('tools/list timeout')), 2000);
    });

    expect(toolsListResponse.result.tools).toBeDefined();
    const names = toolsListResponse.result.tools.map((t: any) => t.name);
    for (const name of TOOL_NAMES) {
      expect(names).toContain(name);
    }
    expect(names).toHaveLength(TOOL_NAMES.length);

    await server.close();
    await clientTransport.close();
  });

  it('tools/call dispatches to McpService and returns JSON content', async () => {
    user = await seedUser(prisma as any);
    const server = factory.create(user);

    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);

    const callResponse = await new Promise<any>((resolve, reject) => {
      clientTransport.onmessage = (msg) => {
        if ((msg as any).id === 10) resolve(msg);
      };
      clientTransport
        .send({
          jsonrpc: '2.0',
          id: 10,
          method: 'tools/call',
          params: { name: 'boards_list', arguments: {} },
        } as any)
        .catch(reject);
      setTimeout(() => reject(new Error('tools/call timeout')), 2000);
    });

    expect(callResponse.result).toBeDefined();
    expect(callResponse.result.content).toBeDefined();
    expect(callResponse.result.content[0].type).toBe('text');
    const parsed = JSON.parse(callResponse.result.content[0].text);
    expect(Array.isArray(parsed)).toBe(true);

    await server.close();
    await clientTransport.close();
  });
});
