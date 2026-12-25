import { AppModule } from './app.module.js';
import { attachSocket, createApp } from './bootstrap.js';
import { config } from './core/config.js';
import { Jobs } from './core/jobs.js';
import { Telemetry } from './core/telemetry.js';

const app = await createApp(AppModule); attachSocket(app);
await app.listen(config.PORT, '0.0.0.0');
if (config.INLINE_WORKER) { app.get(Jobs).start(config.RUN_WORKERS); app.get(Telemetry).report(); }
console.log(`API on ${config.PORT}`);
