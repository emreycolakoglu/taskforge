import { Type } from 'class-transformer';
import { IsDefined, IsNotEmpty, IsString, IsUrl, ValidateNested } from 'class-validator';
import { IsPublicPushEndpoint } from '../push-endpoint';

export class PushKeysDto {
  @IsString()
  @IsNotEmpty()
  p256dh: string;

  @IsString()
  @IsNotEmpty()
  auth: string;
}

export class SubscribePushDto {
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @IsPublicPushEndpoint()
  endpoint: string;

  @IsDefined()
  @ValidateNested()
  @Type(() => PushKeysDto)
  keys: PushKeysDto;
}

export class UnsubscribePushDto {
  @IsString()
  @IsNotEmpty()
  endpoint: string;
}
