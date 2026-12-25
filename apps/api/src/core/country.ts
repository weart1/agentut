import type { Request } from 'express';
import { config } from './config.js';

/** The country of the address as the entry of the platform found it. A header of the visitor with the same name never gets through the entry. */
export const ipCountry = (r: Request): string | null => { const v = r.header(config.COUNTRY_HEADER); return v && /^[A-Z]{2}$/.test(v) && v !== 'XX' ? v : null; };
