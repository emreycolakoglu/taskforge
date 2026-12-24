import { BadRequestException } from '@nestjs/common';
import * as dns from 'dns';
import { assertPublicPushEndpoint, isBlockedIp, validatePushEndpointSync } from './push-endpoint';

describe('push endpoint validation', () => {
  let lookupSpy: jest.SpyInstance;

  beforeEach(() => {
    lookupSpy = jest
      .spyOn(dns.promises, 'lookup')
      .mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as any);
  });

  afterEach(() => {
    lookupSpy.mockRestore();
  });

  it('accepts a public hostname resolving to a public address', async () => {
    await expect(
      assertPublicPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'),
    ).resolves.toBeUndefined();
    expect(lookupSpy).toHaveBeenCalledWith('fcm.googleapis.com', {
      all: true,
      verbatim: true,
    });
  });

  it('accepts a literal public IPv4 without DNS lookup', async () => {
    await expect(assertPublicPushEndpoint('https://8.8.8.8/push')).resolves.toBeUndefined();
    expect(lookupSpy).not.toHaveBeenCalled();
  });

  it('rejects non-https endpoints', async () => {
    await expect(assertPublicPushEndpoint('http://push.example.com/x')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it.each([
    'https://localhost/x',
    'https://app.localhost/x',
    'https://printer.local/x',
    'https://metadata.google.internal/computeMetadata',
    'https://intranet/x',
  ])('rejects internal hostname %s', async (endpoint) => {
    await expect(assertPublicPushEndpoint(endpoint)).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    'https://127.0.0.1/x',
    'https://10.1.2.3/x',
    'https://172.16.0.1/x',
    'https://192.168.1.1/x',
    'https://169.254.169.254/latest/meta-data',
    'https://100.64.0.1/x',
    'https://0.0.0.0/x',
    'https://224.0.0.1/x',
    'https://255.255.255.255/x',
    'https://192.0.2.10/x',
  ])('rejects private/reserved IPv4 literal %s', async (endpoint) => {
    await expect(assertPublicPushEndpoint(endpoint)).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    'https://[::]/x',
    'https://[::1]/x',
    'https://[fc00::1]/x',
    'https://[fd12:3456::1]/x',
    'https://[fe80::1]/x',
    'https://[ff02::1]/x',
    'https://[2001:db8::1]/x',
    'https://[::ffff:127.0.0.1]/x',
  ])('rejects private/reserved IPv6 literal %s', async (endpoint) => {
    await expect(assertPublicPushEndpoint(endpoint)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a hostname that resolves to a private IPv4 address', async () => {
    lookupSpy.mockResolvedValue([{ address: '10.0.0.5', family: 4 }] as any);
    await expect(assertPublicPushEndpoint('https://evil.example.com/x')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects a hostname that resolves to a private IPv6 address', async () => {
    lookupSpy.mockResolvedValue([{ address: 'fc00::1', family: 6 }] as any);
    await expect(assertPublicPushEndpoint('https://evil.example.com/x')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects when any resolved address is private', async () => {
    lookupSpy.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ] as any);
    await expect(assertPublicPushEndpoint('https://mixed.example.com/x')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects when DNS resolution fails', async () => {
    lookupSpy.mockRejectedValue(new Error('ENOTFOUND'));
    await expect(assertPublicPushEndpoint('https://nope.example.com/x')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('isBlockedIp classifies mapped and special addresses', () => {
    expect(isBlockedIp('8.8.8.8')).toBe(false);
    expect(isBlockedIp('::ffff:8.8.8.8')).toBe(false);
    expect(isBlockedIp('::ffff:10.0.0.1')).toBe(true);
    expect(isBlockedIp('64:ff9b::7f00:1')).toBe(true);
    expect(isBlockedIp('2001:4860:4860::8888')).toBe(false);
  });

  it('validatePushEndpointSync checks literals without DNS', () => {
    expect(validatePushEndpointSync('https://push.example.com/x')).toBeNull();
    expect(validatePushEndpointSync('https://127.0.0.1/x')).not.toBeNull();
    expect(validatePushEndpointSync('http://push.example.com/x')).not.toBeNull();
    expect(lookupSpy).not.toHaveBeenCalled();
  });
});
