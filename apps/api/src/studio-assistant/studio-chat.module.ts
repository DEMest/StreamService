import { Module } from '@nestjs/common';
import { ExecutorChatController } from './executor-chat.controller';
import { ExecutorChatService } from './executor-chat.service';
import { StudioChatController } from './studio-chat.controller';
import { StudioChatService } from './studio-chat.service';

// Один обработчик для отдельного процесса, локальной разработки и OpenAPI.
@Module({
  controllers: [StudioChatController, ExecutorChatController],
  providers: [StudioChatService, ExecutorChatService],
})
export class StudioChatModule {}
