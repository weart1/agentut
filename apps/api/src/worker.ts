import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './app.module.js';
import { config } from './core/config.js';
import { Jobs } from './core/jobs.js';
import { Telemetry } from './core/telemetry.js';

const app = await NestFactory.createApplicationContext(WorkerModule); app.enableShutdownHooks();
app.get(Jobs).start(config.RUN_WORKERS); app.get(Telemetry).report();
console.log(`Worker with ${config.RUN_WORKERS} lanes`);
