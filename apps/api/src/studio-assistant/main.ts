import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import * as cookieParser from 'cookie-parser';
import { configureApi } from '../common/api/configure-api';
import { StudioAssistantModule } from './studio-assistant.module';

export function configureStudioAssistant(app: INestApplication) {
  app.use(cookieParser());
  configureApi(app);
}

async function bootstrap() {
  const app = await NestFactory.create(StudioAssistantModule);
  configureStudioAssistant(app);
  await app.listen(3001);
}

if (require.main === module) bootstrap();
