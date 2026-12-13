import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { RealtimeGateway } from './realtime.gateway';
import { getJwtSecret } from '../../common/config/jwt-secret';

@Global()
@Module({
  imports: [JwtModule.registerAsync({ useFactory: () => ({ secret: getJwtSecret() }) })],
  providers: [RealtimeGateway],
  exports: [RealtimeGateway],
})
export class RealtimeModule {}
