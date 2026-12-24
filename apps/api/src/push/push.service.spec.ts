import { Test, TestingModule } from '@nestjs/testing';
import * as dns from 'dns';
import * as webpush from 'web-push';
import { BadRequestException } from '@nestjs/common';
import { PushService } from './push.service';
import { PrismaService } from '../prisma/prisma.service';
import { createTestPrisma, seedPushSubscription, seedUser } from '../../test/setup';

jest.mock('web-push', () => ({
  generateVAPIDKeys: jest.fn(() => ({
    publicKey: 'vapid-public',
    privateKey: 'vapid-private',
  })),
  sendNotification: jest.fn(),
}));

const webpushMock = jest.mocked(webpush);

describe('PushService', () => {
  let service: PushService;
  let prisma: PrismaService;
  let userA: any;
  let userB: any;
  let lookupSpy: jest.SpyInstance;

  beforeAll(async () => {
    prisma = createTestPrisma() as unknown as PrismaService;
    const module: TestingModule = await Test.createTestingModule({
      providers: [PushService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = module.get<PushService>(PushService);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    lookupSpy = jest
      .spyOn(dns.promises, 'lookup')
      .mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as any);
    webpushMock.generateVAPIDKeys.mockReturnValue({
      publicKey: 'vapid-public',
      privateKey: 'vapid-private',
    } as any);
    webpushMock.sendNotification.mockResolvedValue({} as any);
    userA = await seedUser(prisma, { displayName: 'User A' });
    userB = await seedUser(prisma, { displayName: 'User B' });
  });

  afterEach(async () => {
    lookupSpy.mockRestore();
    await prisma.pushSubscription.deleteMany();
    await prisma.pushConfig.deleteMany();
    await prisma.user.deleteMany();
  });

  describe('getVapidPublicKey', () => {
    it('generates and persists keys once', async () => {
      const first = await service.getVapidPublicKey();
      const again = await new PushService(prisma as any).getVapidPublicKey();
      expect(first).toEqual({ publicKey: 'vapid-public' });
      expect(again).toEqual(first);
      expect('privateKey' in first).toBe(false);
      expect(await prisma.pushConfig.count()).toBe(1);
      expect(webpushMock.generateVAPIDKeys).toHaveBeenCalledTimes(1);
    });
  });

  describe('subscribe', () => {
    it('stores a subscription row with optional user agent', async () => {
      await service.subscribe(
        userA.id,
        {
          endpoint: 'https://push.example.com/one',
          keys: { p256dh: 'p-key', auth: 'a-key' },
        },
        'agent/1',
      );
      const row = await prisma.pushSubscription.findUnique({
        where: { endpoint: 'https://push.example.com/one' },
      });
      expect(row).toMatchObject({
        userId: userA.id,
        endpoint: 'https://push.example.com/one',
        p256dh: 'p-key',
        auth: 'a-key',
        userAgent: 'agent/1',
      });
    });

    it('reassigns an existing endpoint to the new user', async () => {
      await service.subscribe(userA.id, {
        endpoint: 'https://push.example.com/shared',
        keys: { p256dh: 'p1', auth: 'a1' },
      });
      await service.subscribe(userB.id, {
        endpoint: 'https://push.example.com/shared',
        keys: { p256dh: 'p2', auth: 'a2' },
      });
      const rows = await prisma.pushSubscription.findMany({
        where: { endpoint: 'https://push.example.com/shared' },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].userId).toBe(userB.id);
      expect(rows[0].p256dh).toBe('p2');
    });

    it('rejects and does not store private endpoints', async () => {
      await expect(
        service.subscribe(userA.id, {
          endpoint: 'https://127.0.0.1/private',
          keys: { p256dh: 'p1', auth: 'a1' },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(await prisma.pushSubscription.count()).toBe(0);
    });

    it('rejects hostnames resolving to private addresses', async () => {
      lookupSpy.mockResolvedValue([{ address: '10.0.0.5', family: 4 }] as any);
      await expect(
        service.subscribe(userA.id, {
          endpoint: 'https://internal.example.com/push',
          keys: { p256dh: 'p1', auth: 'a1' },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(await prisma.pushSubscription.count()).toBe(0);
    });
  });

  describe('unsubscribe', () => {
    it('deletes only the caller row', async () => {
      await seedPushSubscription(prisma, userA.id, { endpoint: 'https://push.example.com/a' });
      const notDeleted = await service.unsubscribe(userB.id, 'https://push.example.com/a');
      expect(notDeleted).toEqual({ subscribed: false });
      expect(
        await prisma.pushSubscription.findUnique({
          where: { endpoint: 'https://push.example.com/a' },
        }),
      ).not.toBeNull();
      const deleted = await service.unsubscribe(userA.id, 'https://push.example.com/a');
      expect(deleted).toEqual({ subscribed: false });
      expect(
        await prisma.pushSubscription.findUnique({
          where: { endpoint: 'https://push.example.com/a' },
        }),
      ).toBeNull();
    });
  });

  describe('sendToUser', () => {
    const payload = {
      title: 'TaskForge',
      body: 'Alice commented on TFG-1 "Fix"',
      url: '/inbox/n1',
      tag: 'n1',
    };

    it('is a no-op without subscriptions', async () => {
      await service.sendToUser(userA.id, payload);
      expect(webpushMock.sendNotification).not.toHaveBeenCalled();
      expect(await prisma.pushConfig.count()).toBe(0);
    });

    it('sends the JSON payload to every device', async () => {
      await seedPushSubscription(prisma, userA.id, { endpoint: 'https://push.example.com/d1' });
      await seedPushSubscription(prisma, userA.id, { endpoint: 'https://push.example.com/d2' });
      await service.sendToUser(userA.id, payload);
      expect(webpushMock.sendNotification).toHaveBeenCalledTimes(2);
      for (const endpoint of ['https://push.example.com/d1', 'https://push.example.com/d2']) {
        expect(webpushMock.sendNotification).toHaveBeenCalledWith(
          { endpoint, keys: { p256dh: 'p256dh-key', auth: 'auth-key' } },
          JSON.stringify(payload),
          expect.objectContaining({
            vapidDetails: {
              subject: expect.stringMatching(/^(mailto:|https:)/),
              publicKey: 'vapid-public',
              privateKey: 'vapid-private',
            },
            TTL: 86400,
            timeout: 10000,
          }),
        );
      }
    });

    it('prunes subscriptions on 404 and 410', async () => {
      webpushMock.sendNotification.mockRejectedValue({ statusCode: 410 });
      await seedPushSubscription(prisma, userA.id, { endpoint: 'https://push.example.com/gone' });
      await service.sendToUser(userA.id, payload);
      expect(
        await prisma.pushSubscription.findUnique({
          where: { endpoint: 'https://push.example.com/gone' },
        }),
      ).toBeNull();

      webpushMock.sendNotification.mockRejectedValue({ statusCode: 404 });
      await seedPushSubscription(prisma, userA.id, { endpoint: 'https://push.example.com/gone2' });
      await service.sendToUser(userA.id, payload);
      expect(
        await prisma.pushSubscription.findUnique({
          where: { endpoint: 'https://push.example.com/gone2' },
        }),
      ).toBeNull();
    });

    it('swallows other errors and keeps the row', async () => {
      webpushMock.sendNotification.mockRejectedValue({ statusCode: 500, message: 'boom' });
      await seedPushSubscription(prisma, userA.id, { endpoint: 'https://push.example.com/flaky' });
      await expect(service.sendToUser(userA.id, payload)).resolves.toBeUndefined();
      expect(
        await prisma.pushSubscription.findUnique({
          where: { endpoint: 'https://push.example.com/flaky' },
        }),
      ).not.toBeNull();
    });

    it('does not send to a stored private literal endpoint', async () => {
      await seedPushSubscription(prisma, userA.id, { endpoint: 'https://127.0.0.1/private' });
      await service.sendToUser(userA.id, payload);
      expect(webpushMock.sendNotification).not.toHaveBeenCalled();
    });

    it('does not send to a hostname that now resolves privately', async () => {
      await seedPushSubscription(prisma, userA.id, {
        endpoint: 'https://push.example.com/rebound',
      });
      lookupSpy.mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as any);
      await service.sendToUser(userA.id, payload);
      expect(webpushMock.sendNotification).not.toHaveBeenCalled();
    });

    it('does not send when endpoint DNS resolution fails', async () => {
      await seedPushSubscription(prisma, userA.id, {
        endpoint: 'https://push.example.com/unresolvable',
      });
      lookupSpy.mockRejectedValue(new Error('ENOTFOUND'));
      await expect(service.sendToUser(userA.id, payload)).resolves.toBeUndefined();
      expect(webpushMock.sendNotification).not.toHaveBeenCalled();
    });
  });
});
