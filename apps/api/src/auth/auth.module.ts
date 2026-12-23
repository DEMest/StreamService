import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { register } from 'prom-client';
import { NotifyModule } from '../notify/notify.module';
import { PrismaService } from '../prisma/prisma.service';
import { StorageModule } from '../storage/storage.module';
import { AccountAuthController } from './account-auth.controller';
import { AccountProfileController } from './account-profile.controller';
import { AccountProfileService } from './account-profile.service';
import { AccountPublicIdIssuer } from './account-public-id-issuer';
import { AccountSessionsService } from './account-sessions.service';
import { AccountService } from './account.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { PublicAccountController } from './public-account.controller';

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
  controllers: [AuthController, AccountAuthController, AccountProfileController, PublicAccountController],
  providers: [
    AuthService, AccountService, AccountSessionsService, AccountProfileService,
    {
      provide: AccountPublicIdIssuer,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => new AccountPublicIdIssuer(prisma, register),
    },
  ],
  exports: [JwtModule, AccountSessionsService],
})
export class AuthModule {}
