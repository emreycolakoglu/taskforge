import { Injectable, Logger } from '@nestjs/common';
import * as webpush from 'web-push';
import { PrismaService } from '../prisma/prisma.service';
import { assertPublicPushEndpoint } from './push-endpoint';
import type { PushPayload } from './push.types';

export const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@taskforge.local';

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);

  constructor(private prisma: PrismaService) {}

  /**
   * Returns the VAPID public key so browsers can subscribe. The keypair is
   * generated once and stored in the push_config singleton: subscriptions are
   * bound to the key, so it must survive redeploys. Lives outside the admin
   * Settings singleton on purpose — creating a Settings row here would break
   * onboarding, which requires that row not to exist yet.
   */
  async getVapidPublicKey(): Promise<{ publicKey: string }> {
    return { publicKey: (await this.getOrCreateVapidKeys()).publicKey };
  }

  /**
   * Upsert by endpoint: a browser subscription is unique per device, so
   * re-subscribing (new keys after key rotation) or a different user signing in
   * on the same browser reassigns the single row to the latest owner.
   */
  async subscribe(
    userId: string,
    dto: { endpoint: string; keys: { p256dh: string; auth: string } },
    userAgent?: string | null,
  ): Promise<{ subscribed: true }> {
    // Reject internal/private destinations before storing the endpoint. The DTO
    // validator covers literals/hostnames synchronously; this resolves DNS too.
    await assertPublicPushEndpoint(dto.endpoint);
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: dto.endpoint },
      update: {
        userId,
        p256dh: dto.keys.p256dh,
        auth: dto.keys.auth,
        userAgent: userAgent ?? null,
      },
      create: {
        userId,
        endpoint: dto.endpoint,
        p256dh: dto.keys.p256dh,
        auth: dto.keys.auth,
        userAgent: userAgent ?? null,
      },
    });
    return { subscribed: true };
  }

  async unsubscribe(userId: string, endpoint: string): Promise<{ subscribed: false }> {
    await this.prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
    return { subscribed: false };
  }

  /**
   * Best-effort delivery: failures are logged, never thrown, so push can never
   * block or fail notification creation. Callers detach this from the request
   * path; endpoints are re-validated immediately before sending as defense in
   * depth. Endpoints the push service reports as gone (404/410) are pruned.
   */
  async sendToUser(userId: string, payload: PushPayload): Promise<void> {
    const subscriptions = await this.prisma.pushSubscription.findMany({ where: { userId } });
    if (subscriptions.length === 0) return;

    const vapidDetails = {
      subject: VAPID_SUBJECT,
      ...(await this.getOrCreateVapidKeys()),
    };

    await Promise.all(
      subscriptions.map(async (sub) => {
        try {
          await assertPublicPushEndpoint(sub.endpoint);
        } catch (err: any) {
          this.logger.warn(
            `Skipping non-public push endpoint for subscription ${sub.id}: ${err?.message ?? err}`,
          );
          return;
        }
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            JSON.stringify(payload),
            // Timeout bounds a wedged push service even though delivery is
            // detached from the request path; TTL keeps stale pushes from being
            // delivered days later.
            { vapidDetails, TTL: 86400, timeout: 10000 },
          );
        } catch (err: any) {
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            await this.prisma.pushSubscription.deleteMany({ where: { id: sub.id } });
          } else {
            this.logger.warn(`Push failed for subscription ${sub.id}: ${err?.message ?? err}`);
          }
        }
      }),
    );
  }

  private async getOrCreateVapidKeys(): Promise<VapidKeys> {
    const existing = await this.prisma.pushConfig.findUnique({ where: { id: 'singleton' } });
    if (existing) {
      return { publicKey: existing.vapidPublicKey, privateKey: existing.vapidPrivateKey };
    }
    const keys = webpush.generateVAPIDKeys();
    // Upsert without update: two concurrent first callers both upsert, but only
    // one row is created — both converge on the winner when they re-read below.
    await this.prisma.pushConfig.upsert({
      where: { id: 'singleton' },
      create: {
        id: 'singleton',
        vapidPublicKey: keys.publicKey,
        vapidPrivateKey: keys.privateKey,
      },
      update: {},
    });
    const row = await this.prisma.pushConfig.findUniqueOrThrow({ where: { id: 'singleton' } });
    return { publicKey: row.vapidPublicKey, privateKey: row.vapidPrivateKey };
  }
}
