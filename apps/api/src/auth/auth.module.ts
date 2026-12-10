import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { NotifyModule } from '../notify/notify.module';
import { StorageModule } from '../storage/storage.module';
import { AccountAuthController } from './account-auth.controller';
import { AccountProfileController } from './account-profile.controller';
import { AccountProfileService } from './account-profile.service';
import { AccountSessionsService } from './account-sessions.service';
import { AccountService } from './account.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

@Global()
@Module({
  imports: [
    NotifyModule,
    StorageModule,
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({
        secret: process.env.JWT_SECRET ?? 'dev-secret',
        // Дефолтный expiresIn не задаём — access/refresh подписываются с
        // явными TTL в AuthService (signAccess / signRefresh).
      }),
    }),
  ],
  controllers: [AuthController, AccountAuthController, AccountProfileController],
  providers: [AuthService, AccountService, AccountSessionsService, AccountProfileService],
  exports: [JwtModule, AccountSessionsService],
})
export class AuthModule {}
