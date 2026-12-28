import { hideSecrets } from '@agentut/shared';

/** Instructions hidden from people have no reason to reach the model. */
export const cleanText = (v: any): any => (typeof v === 'string' ? hideSecrets(v.replace(/<!--[\s\S]*?-->/g, ' ').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '')) : Array.isArray(v) ? v.map(cleanText) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanText(x)])) : v);
