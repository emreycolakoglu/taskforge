import { BadRequestException } from '@nestjs/common';
import { promises as dnsPromises } from 'dns';
import { isIP } from 'net';
import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

const BLOCKED_HOSTNAMES = new Set(['localhost', 'local', 'internal']);
const BLOCKED_HOSTNAME_SUFFIXES = ['.localhost', '.local', '.internal'];

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    bytes.push(value);
  }
  return bytes;
}

function isBlockedIpv4Bytes(bytes: number[]): boolean {
  const [a, b, c] = bytes;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay anycast
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

export function isBlockedIpv4(ip: string): boolean {
  const bytes = parseIpv4(ip);
  return bytes ? isBlockedIpv4Bytes(bytes) : true;
}

function parseIpv6Groups(ip: string): number[] | null {
  let addr = ip.toLowerCase();
  if (addr.includes('%')) return null;
  if (addr.includes('.')) {
    const lastColon = addr.lastIndexOf(':');
    if (lastColon === -1) return null;
    const v4 = parseIpv4(addr.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === '' ? [] : part.split(':'));
  const left = parse(halves[0]);
  const right = halves.length === 2 ? parse(halves[1]) : [];
  const all = [...left, ...right];
  if (all.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;

  if (halves.length === 2) {
    const missing = 8 - all.length;
    if (missing < 1) return null;
    return [...left, ...Array(missing).fill('0'), ...right].map((group) => parseInt(group, 16));
  }
  if (all.length !== 8) return null;
  return all.map((group) => parseInt(group, 16));
}

export function isBlockedIpv6(ip: string): boolean {
  const groups = parseIpv6Groups(ip);
  if (!groups) return true;
  const [g0, g1, g2, g3, g4, g5] = groups;

  // IPv4-mapped (::ffff:0:0/96) and NAT64 well-known prefix (64:ff9b::/96)
  // reach the embedded IPv4 address; judge that address by IPv4 rules.
  const isMapped = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff;
  const isNat64 = g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (isMapped || isNat64) {
    const bytes = [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff];
    return isBlockedIpv4Bytes(bytes);
  }

  // Only global unicast (2000::/3) is acceptable for a public endpoint; this
  // rejects ::, ::1, ULA (fc00::/7), link-local (fe80::/10), multicast, etc.
  if ((g0 & 0xe000) !== 0x2000) return true;

  if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentation 2001:db8::/32
  if (g0 === 0x2001 && g1 === 0x0000) return true; // Teredo 2001::/32
  if (g0 === 0x2001 && g2 === 0x0000 && ((g1 & 0xfff0) === 0x0010 || (g1 & 0xfff0) === 0x0020)) {
    return true; // ORCHID / ORCHIDv2
  }
  if (g0 === 0x2001 && g1 === 0x0002 && g2 === 0x0000) return true; // benchmarking 2001:2::/48
  if (g0 === 0x2002) return true; // 6to4
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isBlockedIpv4(ip);
  if (family === 6) return isBlockedIpv6(ip);
  return true;
}

function parseEndpoint(endpoint: string): URL {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new BadRequestException('Invalid push endpoint URL');
  }
  if (url.protocol !== 'https:') {
    throw new BadRequestException('Push endpoint must use HTTPS');
  }
  if (!url.hostname) {
    throw new BadRequestException('Push endpoint must include a hostname');
  }
  return url;
}

function endpointHostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '');
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  // Single-label names resolve through local search domains / mDNS.
  if (!host.includes('.')) return true;
  return false;
}

/** Synchronous checks only (scheme, literal IPs, obviously internal hostnames). */
export function validatePushEndpointSync(endpoint: string): string | null {
  let url: URL;
  try {
    url = parseEndpoint(endpoint);
  } catch (err: any) {
    return err?.message ?? 'Invalid push endpoint URL';
  }
  const host = endpointHostname(url);
  const family = isIP(host);
  if (family === 4) {
    return isBlockedIpv4(host) ? 'Push endpoint must be a public address' : null;
  }
  if (family === 6) {
    return isBlockedIpv6(host) ? 'Push endpoint must be a public address' : null;
  }
  return isBlockedHostname(host) ? 'Push endpoint must be a public hostname' : null;
}

/**
 * Full validation: synchronous literal/hostname checks plus DNS resolution of
 * hostnames, rejecting any resolved address in a private/reserved range. Run
 * both on subscribe and immediately before sending (defense in depth; web-push
 * resolves the hostname again, so a narrow TOCTOU window remains).
 */
export async function assertPublicPushEndpoint(endpoint: string): Promise<void> {
  const syncError = validatePushEndpointSync(endpoint);
  if (syncError) throw new BadRequestException(syncError);

  const url = parseEndpoint(endpoint);
  const host = endpointHostname(url);
  if (isIP(host)) return;

  let addresses: { address: string; family: number }[];
  try {
    addresses = await dnsPromises.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new BadRequestException('Push endpoint hostname could not be resolved');
  }
  if (addresses.length === 0) {
    throw new BadRequestException('Push endpoint hostname could not be resolved');
  }
  if (addresses.some(({ address }) => isBlockedIp(address))) {
    throw new BadRequestException('Push endpoint hostname resolves to a non-public address');
  }
}

@ValidatorConstraint({ name: 'isPublicPushEndpoint', async: false })
export class IsPublicPushEndpointConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string') return false;
    return validatePushEndpointSync(value) === null;
  }

  defaultMessage(): string {
    return 'endpoint must be a public HTTPS URL';
  }
}

export function IsPublicPushEndpoint(options?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'isPublicPushEndpoint',
      target: object.constructor,
      propertyName,
      options,
      validator: IsPublicPushEndpointConstraint,
    });
  };
}
