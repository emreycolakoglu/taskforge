import { Body, Controller, Delete, ForbiddenException, Get, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { SubscribePushDto, UnsubscribePushDto } from './dto/push-subscription.dto';
import { PushService } from './push.service';

/**
 * A bot session registering an endpoint would turn every inbox notification of
 * its owning user into pushes toward an endpoint the bot chose — an exfiltration
 * channel outside the audit trail of reading notifications over REST. Bot tokens
 * are for MCP/agentic write access; push is a human-device surface.
 */
function assertNotBot(req: Request): void {
  const session = (req as any).session as { bot?: boolean } | undefined;
  if (session?.bot) {
    throw new ForbiddenException('Bot sessions cannot manage push subscriptions');
  }
}

@Controller('api/push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('vapid-key')
  getVapidKey() {
    return this.push.getVapidPublicKey();
  }

  @Post('subscribe')
  subscribe(@Body() dto: SubscribePushDto, @Req() req: Request) {
    assertNotBot(req);
    const user = (req as any).user as { id: string };
    return this.push.subscribe(user.id, dto, req.headers['user-agent'] ?? null);
  }

  @Delete('subscribe')
  unsubscribe(@Body() dto: UnsubscribePushDto, @Req() req: Request) {
    assertNotBot(req);
    const user = (req as any).user as { id: string };
    return this.push.unsubscribe(user.id, dto.endpoint);
  }
}
