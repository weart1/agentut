import { StyleSheet, type TextStyle } from 'react-native';

/** The same colors, sizes and shapes as on the site (packages/ui/src/theme.css), with the sizes of a phone. */
export const C = { page: '#ffffff', panel: '#f2f4f7', accent: '#e6f2ff', line: '#e1e3e8', control: '#7f899f', ink: '#0b1230', muted: '#5b6478', brand: '#1453ff', brandDark: '#043edb', violet: '#7424ff', github: '#161614', success: '#007a36', successBg: '#e0f6e8', warning: '#8a4b00', warningBg: '#fff1d6', danger: '#d6123f', blue: '#082166', blueBg: '#dce6ff', pink: '#5a0e66', pinkBg: '#f9d3ff' } as const;
export type Color = keyof typeof C;
export const R = { ctl: 12, card: 16, head: 20, hero: 32, round: 999 } as const;
export const S = { page: 16, gap: 12, block: 24 } as const;
export const TOUCH = 44;
const sans = (w: 400 | 500 | 600 | 700) => ({ 400: 'AgentutSans-Regular', 500: 'AgentutSans-Medium', 600: 'AgentutSans-SemiBold', 700: 'AgentutSans-Bold' })[w];
export const TYPE = StyleSheet.create({
  promo: { fontFamily: 'Unbounded_600SemiBold', fontSize: 28, lineHeight: 34 }, title: { fontFamily: sans(700), fontSize: 22, lineHeight: 28 }, price: { fontFamily: sans(700), fontSize: 24, lineHeight: 32 }, block: { fontFamily: sans(600), fontSize: 18, lineHeight: 24 },
  body: { fontFamily: sans(400), fontSize: 16, lineHeight: 24 }, strong: { fontFamily: sans(600), fontSize: 16, lineHeight: 24 }, small: { fontFamily: sans(400), fontSize: 14, lineHeight: 20 }, smallStrong: { fontFamily: sans(600), fontSize: 14, lineHeight: 20 }, caption: { fontFamily: sans(400), fontSize: 12, lineHeight: 16 }, captionStrong: { fontFamily: sans(500), fontSize: 12, lineHeight: 16 },
}) satisfies Record<string, TextStyle>;
export type Type = keyof typeof TYPE;
const cover = { blue: ['#1453ff', '#00b4ff'], violet: ['#d873ff', '#7424ff'], teal: ['#2f4bff', '#22e6d6'], orange: ['#ff6a0d', '#ffd21f'] } satisfies Record<string, [string, string]>;
export const COVERS: Record<string, [string, string]> = { blue: cover.blue as [string, string], sky: cover.teal as [string, string], teal: cover.teal as [string, string], green: cover.teal as [string, string], orange: cover.orange as [string, string], red: cover.orange as [string, string], violet: cover.violet as [string, string], purple: cover.violet as [string, string], pink: cover.violet as [string, string] };
/** Only for the one button of a page that buys or subscribes. */
export const BUY = ['#8a2bf0', '#5b3bf9', '#1453ff'] as const;
