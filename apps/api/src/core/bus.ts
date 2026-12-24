import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import pg from 'pg';
import { config } from './config.js';
import { Db } from './db.js';

export interface BusEvent { topic: string; [k: string]: unknown }
/** Live events between processes over LISTEN/NOTIFY. Only identifiers travel here, never content. */
@Injectable()
export class Bus implements OnModuleInit, OnModuleDestroy {
  private readonly em = new EventEmitter().setMaxListeners(0);
  private client: pg.Client | null = null; private closed = false;
  constructor(private readonly db: Db) {}
  async onModuleInit() { await this.connect(); }
  private async connect() {
    if (this.closed) return;
    const c = new pg.Client({ connectionString: config.DATABASE_SERVICE_URL });
    c.on('notification', (m) => { try { const e = JSON.parse(m.payload ?? '{}') as BusEvent; this.em.emit(e.topic, e); } catch { /* ignore a damaged message */ } });
    c.on('error', () => { this.client = null; setTimeout(() => this.connect().catch(() => {}), 1000).unref(); });
    await c.connect(); await c.query('listen bus'); this.client = c;
  }
  async publish(topic: string, data: Record<string, unknown> = {}) { await this.db.s.q("select pg_notify('bus', $1)", [JSON.stringify({ topic, ...data })]); }
  on(topic: string, fn: (e: BusEvent) => void): () => void { this.em.on(topic, fn); return () => this.em.off(topic, fn); }
  async onModuleDestroy() { this.closed = true; await this.client?.end().catch(() => {}); }
}
