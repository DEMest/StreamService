import { Module } from '@nestjs/common';
import { StudioChatController } from './studio-chat.controller';
import { StudioChatService } from './studio-chat.service';

// Один обработчик для отдельного процесса, локальной разработки и OpenAPI.
@Module({
  controllers: [StudioChatController],
  providers: [StudioChatService],
})
export class StudioChatModule {}
