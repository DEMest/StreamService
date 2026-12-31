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
import { EmailCodesService } from './email-codes.service';
import { DevicesService } from './devices.service';
import { DevicesController, ResumeSessionController } from './devices.controller';
import { RecoveryService } from './recovery.service';
import { RecoveryController } from './recovery.controller';
import { ActivateStaffController, AssignStaffEmailController } from './staff-email.controller';
import { LoginIdentityService } from './login-identity.service';
import { SessionAccessService } from './session-access.service';
import { SignInController } from './sign-in.controller';
import { AuthController } from './auth.controller';
import { AuthMetrics } from './auth.metrics';
import { AuthService } from './auth.service';
import { CreateClubController, OwnerInvitationsController } from './owner-invitations.controller';
import { OwnershipController } from './ownership.controller';
import { OwnershipService } from './ownership.service';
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
  controllers: [
    AuthController, AccountAuthController, AccountProfileController, PublicAccountController,
    SignInController, ActivateStaffController, AssignStaffEmailController, RecoveryController, DevicesController,
    ResumeSessionController, OwnershipController, CreateClubController, OwnerInvitationsController,
  ],
  providers: [
    AuthService, RecoveryService, DevicesService, EmailCodesService, LoginIdentityService,
    SessionAccessService, OwnershipService, AccountService, AccountSessionsService, AccountProfileService,
    {
      provide: AuthMetrics,
      inject: [PrismaService],
      useFactory: (db: PrismaService) => new AuthMetrics(db, register),
    },
    {
      provide: AccountPublicIdIssuer,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => new AccountPublicIdIssuer(prisma, register),
    },
  ],
  exports: [JwtModule, AccountSessionsService, SessionAccessService],
})
export class AuthModule {}
