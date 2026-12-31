import { Controller, Get, Global, Module, ServiceUnavailableException } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AccountSessionsService } from '../auth/account-sessions.service';
import { SessionAccessService } from '../auth/session-access.service';
import { PrismaModule } from '../prisma/prisma.module';
import { PrismaService } from '../prisma/prisma.service';
import { StudioChatModule } from './studio-chat.module';

@Controller('health')
class AssistantHealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1 FROM "StudioAssistantChat" LIMIT 0`;
      await this.prisma.$queryRaw`SELECT 1 FROM "StudioAssistantSession" LIMIT 0`;
      await this.prisma.$queryRaw`SELECT "canUseAssistant" FROM "ExecutorEvent", "StudioExecutorChat" LIMIT 0`;
    } catch {
      throw new ServiceUnavailableException();
    }
    return { status: 'ok' };
  }
}

// Полный AuthModule также публикует маршруты входа и подключает хранилище.
@Global()
@Module({
  imports: [
    PrismaModule,
    JwtModule.registerAsync({
      useFactory: () => {
        const secret = process.env.JWT_SECRET;
        if (!secret?.trim()) throw new Error('Для помощника требуется JWT_SECRET');
        return { secret };
      },
    }),
    StudioChatModule,
  ],
  providers: [AccountSessionsService, SessionAccessService],
  exports: [JwtModule, SessionAccessService],
  controllers: [AssistantHealthController],
})
export class StudioAssistantModule {}
