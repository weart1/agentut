import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './app.module.js';
import { config } from './core/config.js';
import { Jobs } from './core/jobs.js';

const app = await NestFactory.createApplicationContext(WorkerModule); app.enableShutdownHooks();
app.get(Jobs).start(config.RUN_WORKERS);
console.log(`Worker with ${config.RUN_WORKERS} lanes`);
