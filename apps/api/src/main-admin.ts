import { AdminModule } from './app.module.js';
import { createApp } from './bootstrap.js';
import { config } from './core/config.js';

const app = await createApp(AdminModule);
await app.listen(config.ADMIN_PORT, '0.0.0.0');
console.log(`Console API on ${config.ADMIN_PORT}`);
