/** Adds the picture banners to a demo that was filled before they existed. Runs once; the old home page stays in the versions of the console. */
import pg from 'pg';
import { config } from '../core/config.js';
import { withBanners } from '../demo/storefront.js';

const c = new pg.Client({ connectionString: config.DATABASE_SERVICE_URL }); await c.connect();
try {
  await c.query('begin'); const all = (await c.query('select version, blocks, author, status from storefront order by version desc for update')).rows; const live = all.find((x) => x.status === 'published');
  if (!live || all.some((x) => x.blocks.some((b: any) => b.id === 'builders'))) console.log('The home page stays as it is');
  else {
    await c.query("update storefront set status = 'archived' where status = 'published'");
    await c.query("insert into storefront (version, blocks, author, status, publish_at) values ($1, $2, $3, 'published', now())", [all[0].version + 1, JSON.stringify(withBanners(live.blocks)), live.author]); console.log('The home page has new banners');
  }
  await c.query('commit');
} finally { await c.end(); }
