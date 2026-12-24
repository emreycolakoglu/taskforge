import { ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PushController } from './push.controller';
import { PushService } from './push.service';
import { SubscribePushDto } from './dto/push-subscription.dto';

describe('PushController', () => {
  let controller: PushController;
  let push: jest.Mocked<Pick<PushService, 'getVapidPublicKey' | 'subscribe' | 'unsubscribe'>>;

  const req = {
    user: { id: 'user-1' },
    headers: { 'user-agent': 'agent/1' },
    session: { bot: false },
  } as any;

  const botReq = {
    user: { id: 'user-1' },
    headers: { 'user-agent': 'bot/1' },
    session: { bot: true },
  } as any;

  beforeEach(() => {
    push = {
      getVapidPublicKey: jest.fn().mockResolvedValue({ publicKey: 'pub' }),
      subscribe: jest.fn().mockResolvedValue({ subscribed: true }),
      unsubscribe: jest.fn().mockResolvedValue({ subscribed: false }),
    };
    controller = new PushController(push as any);
  });

  it('GET vapid-key returns the public key', async () => {
    await expect(controller.getVapidKey()).resolves.toEqual({ publicKey: 'pub' });
  });

  it('POST subscribe passes user id, dto and user agent', async () => {
    const dto = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'p', auth: 'a' } };
    await expect(controller.subscribe(dto as any, req)).resolves.toEqual({ subscribed: true });
    expect(push.subscribe).toHaveBeenCalledWith('user-1', dto, 'agent/1');
  });

  it('POST subscribe rejects bot sessions', async () => {
    const dto = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'p', auth: 'a' } };
    expect(() => controller.subscribe(dto as any, botReq)).toThrow(ForbiddenException);
    expect(push.subscribe).not.toHaveBeenCalled();
  });

  it('DELETE subscribe passes user id and endpoint', async () => {
    await expect(
      controller.unsubscribe({ endpoint: 'https://push.example.com/abc' } as any, req),
    ).resolves.toEqual({
      subscribed: false,
    });
    expect(push.unsubscribe).toHaveBeenCalledWith('user-1', 'https://push.example.com/abc');
  });

  it('DTO validation accepts a public HTTPS endpoint', async () => {
    const dto = plainToInstance(SubscribePushDto, {
      endpoint: 'https://push.example.com/abc',
      keys: { p256dh: 'p', auth: 'a' },
    });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it.each([
    'https://127.0.0.1/abc',
    'https://10.0.0.1/abc',
    'https://[::1]/abc',
    'https://localhost/abc',
    'https://metadata.google.internal/abc',
  ])('DTO validation rejects non-public endpoint %s', async (endpoint) => {
    const dto = plainToInstance(SubscribePushDto, {
      endpoint,
      keys: { p256dh: 'p', auth: 'a' },
    });
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'endpoint')).toBe(true);
  });
});
