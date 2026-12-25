import { Fail } from './client';
/** The stores exist only on a phone, so the preview shows the screen and refuses to buy. */
export const storeProduct = (plan: string) => `agentut.sub.${plan.replace(/-/g, '').slice(0, 16)}`;
export interface Offer { price: string; sku: string; offerToken?: string }
export async function offerOf(plan: string): Promise<Offer | null> { return { sku: storeProduct(plan), price: '' }; }
export async function buy(_plan: string, _user: string, _offer: Offer): Promise<any> { throw new Fail(0, 'store', 'Purchases work only in the app from the store'); }
export async function restore() { return 0; }
export const manageUrl = (_sku?: string) => 'https://apps.apple.com/account/subscriptions';
