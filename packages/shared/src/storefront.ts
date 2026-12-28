import { z } from 'zod';

/** Blocks of the home page. Editors change them without a release (A-13); the site and the apps draw the same data. */
const link = z.string().max(300).regex(/^(\/|https:\/\/)/, 'Start the link with / or https://');
const text = (n: number) => z.string().trim().min(1).max(n);
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Use a color like #1453FF');
/** A picture of a banner: one for wide screens and one cut for phones. */
const picture = { image: z.string().max(300).nullable().default(null), image_phone: z.string().max(300).nullable().default(null), alt: z.string().trim().max(200).default('') };
export const storefrontBlock = z.discriminatedUnion('type', [
  z.strictObject({ id: z.string().max(40), type: z.literal('hero'), title: text(90), text: text(240), chips: z.array(z.strictObject({ label: text(40), link })).max(8).default([]), ...picture, background: color.default('#0B1230'), color: color.default('#FFFFFF') }),
  z.strictObject({ id: z.string().max(40), type: z.literal('categories'), title: text(60), segment: z.enum(['all', 'business', 'personal']).default('all'), limit: z.number().int().min(4).max(34).default(12) }),
  z.strictObject({ id: z.string().max(40), type: z.literal('list'), title: text(60), list: z.string().regex(/^[a-z0-9-]{2,40}$/), limit: z.number().int().min(3).max(20).default(10) }),
  z.strictObject({ id: z.string().max(40), type: z.literal('banner'), title: text(80), text: text(200), button: text(30), link, background: color, color, ...picture, /** Where the picture stands. */ side: z.enum(['left', 'right']).default('right'), /** A short request to sell on Agentut in place of the button. */ apply: z.boolean().default(false), from: z.string().datetime().nullable().default(null), to: z.string().datetime().nullable().default(null), paid: z.boolean().default(false) }),
  z.strictObject({ id: z.string().max(40), type: z.literal('steps'), title: text(60), steps: z.array(z.strictObject({ title: text(50), text: text(160) })).min(2).max(5) }),
  z.strictObject({ id: z.string().max(40), type: z.literal('sell'), title: text(80), text: text(240), button: text(30) }),
]);
export type StorefrontBlock = z.infer<typeof storefrontBlock>;
export const storefrontBlocks = z.array(storefrontBlock).min(1).max(20);

const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** Contrast by WCAG 2.2: 4.5 is the least for normal text. */
export function contrast(a: string, b: string): number { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }
export function storefrontProblems(blocks: StorefrontBlock[]): string[] {
  const out: string[] = []; if (!blocks.some((b) => b.type === 'hero')) out.push('The page needs a first screen');
  for (const b of blocks) { if (b.type !== 'banner' && !(b.type === 'hero' && b.image)) continue; if (b.image && !b.alt) out.push(`Banner “${b.title}”: add alternative text`); const c = contrast(b.background, b.color); if (c < 4.5) out.push(`Banner “${b.title}”: contrast is ${c.toFixed(1)}, at least 4.5 is needed`); if (b.type === 'banner' && b.from && b.to && b.from >= b.to) out.push(`Banner “${b.title}”: the end is before the start`); }
  return out;
}
export const visibleBlocks = (blocks: StorefrontBlock[], now: Date) => blocks.filter((b) => b.type !== 'banner' || ((!b.from || new Date(b.from) <= now) && (!b.to || new Date(b.to) > now)));
