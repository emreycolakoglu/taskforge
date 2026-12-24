import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SubscribePushDto } from './push-subscription.dto';

describe('SubscribePushDto', () => {
  const valid = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'p', auth: 'a' } };

  it('accepts a valid subscription', async () => {
    const dto = plainToInstance(SubscribePushDto, valid);
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects missing keys', async () => {
    const dto = plainToInstance(SubscribePushDto, { endpoint: valid.endpoint });
    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('rejects missing keys.auth', async () => {
    const dto = plainToInstance(SubscribePushDto, {
      ...valid,
      keys: { p256dh: 'p' },
    });
    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('rejects an empty endpoint', async () => {
    const dto = plainToInstance(SubscribePushDto, { ...valid, endpoint: '' });
    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('rejects a non-HTTPS endpoint', async () => {
    const dto = plainToInstance(SubscribePushDto, {
      ...valid,
      endpoint: 'http://push.example.com/abc',
    });
    expect(await validate(dto)).not.toHaveLength(0);
  });
});
