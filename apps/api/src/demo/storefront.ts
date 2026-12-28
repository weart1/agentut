import { storefrontBlocks, type StorefrontBlock } from '@agentut/shared';

/** The three banners of the home page: for people who make agents, for everybody and for companies. */
export const BANNERS = {
  builders: { id: 'builders', type: 'banner', title: 'Build AI agents. Get paid for them.', text: 'Keep 90% of your first $10,000 in sales. We take care of payments, taxes and safe runs.', button: 'Start selling', link: '/sell', background: '#161D33', color: '#FFFFFF', image: '/banners/builders.webp', image_phone: '/banners/builders-phone.webp', alt: 'Four people work together at one table, each with a laptop', side: 'left', apply: true },
  hero: { image: '/banners/people.webp', image_phone: '/banners/people-phone.webp', alt: 'A couple rests on a sofa at home and laughs, one of them holds a phone', background: '#C8D3DA', color: '#0B1230' },
  company: { id: 'company', type: 'banner', title: 'One place for the agents of your team', text: 'They sort requests, invoices and stock. You set roles and limits, and see every action.', button: 'See company plans', link: '/business', background: '#1B2F47', color: '#FFFFFF', image: '/banners/business.webp', image_phone: '/banners/business-phone.webp', alt: 'Three colleagues at a table with a tablet and a laptop, shelves with parcels behind them' },
} as const;

/** Puts the banners into a home page and leaves its other blocks as they are. */
export function withBanners(blocks: any[]): StorefrontBlock[] {
  const hero = blocks.find((b) => b.type === 'hero'); const rest = blocks.filter((b) => b.type !== 'hero' && !['builders', 'company'].includes(b.id)); if (!hero) throw new Error('This home page has no first screen');
  return storefrontBlocks.parse([BANNERS.builders, { ...hero, ...BANNERS.hero }, BANNERS.company, ...rest]);
}
