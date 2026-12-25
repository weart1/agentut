import { fetchProducts, finishTransaction, getAvailablePurchases, initConnection, purchaseErrorListener, purchaseUpdatedListener, requestPurchase, type Purchase } from 'expo-iap';
import { client } from './core';
import { system } from './device';
import { Fail } from './client';

/** The name of a plan in both stores. The server counts it the same way and refuses any other product. */
export const storeProduct = (plan: string) => `agentut.sub.${plan.replace(/-/g, '').slice(0, 16)}`;
export interface Offer { price: string; sku: string; offerToken?: string }
/** The price is shown only as the store says it: it already has the tax and the currency of the person. */
export async function offerOf(plan: string): Promise<Offer | null> { await initConnection(); const sku = storeProduct(plan); const list = (await fetchProducts({ skus: [sku], type: 'subs' })) as any[] | null; const p = list?.find((x) => x.id === sku); return p ? { sku, price: p.displayPrice, offerToken: p.subscriptionOffers?.[0]?.offerTokenAndroid ?? undefined } : null; }
/** Access opens only after the server has checked the purchase with the store (PAY-2). Then the store gets the word that it is finished. */
async function settle(p: Purchase, plan?: string) { const of = plan ? { plan_id: plan } : {}; const r = system === 'ios' ? await client.post('/v1/store/apple/verify', { signed_transaction: p.purchaseToken, ...of }) : await client.post('/v1/store/google/verify', { purchase_token: p.purchaseToken, ...of }); await finishTransaction({ purchase: p, isConsumable: false }); return r; }
export async function buy(plan: string, user: string, offer: Offer): Promise<any> {
  return new Promise((ok, no) => {
    const end = (f: () => void) => { a.remove(); b.remove(); f(); };
    const a = purchaseUpdatedListener((p) => { if (p.productId !== offer.sku) return; if (p.purchaseState === 'pending') return end(() => no(new Fail(0, 'pending', 'The store waits for a confirmation of this purchase. The agent opens after it'))); settle(p, plan).then((r) => end(() => ok(r)), (e) => end(() => no(e))); });
    const b = purchaseErrorListener((e) => end(() => no(new Fail(0, String(e.code) === 'user-cancelled' ? 'cancelled' : 'store', String(e.code) === 'user-cancelled' ? 'You cancelled the purchase. Nothing was charged' : 'The store did not take the payment. Nothing was charged'))));
    // The account goes with the purchase, so somebody else’s receipt can't be used.
    requestPurchase({ type: 'subs', request: { apple: { sku: offer.sku, appAccountToken: user }, google: { skus: [offer.sku], obfuscatedAccountId: user, subscriptionOffers: offer.offerToken ? [{ sku: offer.sku, offerToken: offer.offerToken }] : [] } } }).catch((e) => end(() => no(e)));
  });
}
/** Purchases that were paid but not opened: the app was closed or the network was lost. Also the button "Restore purchases". */
export async function restore(): Promise<number> { await initConnection(); let n = 0; for (const p of (await getAvailablePurchases()) as Purchase[]) { if (!p.productId.startsWith('agentut.sub.') || !p.purchaseToken) continue; try { await settle(p); n++; } catch { /* it stays in the store and is tried again */ } } return n; }
export const manageUrl = (sku?: string) => (system === 'ios' ? 'https://apps.apple.com/account/subscriptions' : `https://play.google.com/store/account/subscriptions${sku ? `?sku=${sku}&package=com.agentut.app` : ''}`);
