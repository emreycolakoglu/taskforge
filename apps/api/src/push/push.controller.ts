import { Body, Controller, Delete, Get, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { SubscribePushDto, UnsubscribePushDto } from './dto/push-subscription.dto';
import { PushService } from './push.service';

@Controller('api/push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('vapid-key')
  getVapidKey() {
    return this.push.getVapidPublicKey();
  }

  @Post('subscribe')
  subscribe(@Body() dto: SubscribePushDto, @Req() req: Request) {
    const user = (req as any).user as { id: string };
    return this.push.subscribe(user.id, dto, req.headers['user-agent'] ?? null);
  }

  @Delete('subscribe')
  unsubscribe(@Body() dto: UnsubscribePushDto, @Req() req: Request) {
    const user = (req as any).user as { id: string };
    return this.push.unsubscribe(user.id, dto.endpoint);
  }
}
