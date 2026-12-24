import { afterAll, beforeAll } from 'vitest';
import { Stand } from '../src/scripts/stand.js';

export { Person } from '../src/scripts/stand.js';
export function useKit() { const k = new Stand(); beforeAll(() => k.up()); afterAll(() => k.down()); return k; }
