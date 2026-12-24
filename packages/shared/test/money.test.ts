import { describe, expect, it } from 'vitest';
import { allocate, bps, channelFee, checkPrice, commissionFor, minimumPrice, prorate, spendCredits, splitSale } from '../src/money.js';

describe('money: examples from the specification', () => {
  it.each([
    ['B2C card', 2000, 88, 200, 256, 1456], ['store 15%', 2000, 300, 200, 225, 1275],
    ['store 30%', 2000, 600, 200, 180, 1020], ['B2B card', 20000, 610, 4000, 2308, 13082], ['stablecoin', 2000, 30, 200, 265, 1505],
  ])('%s', (_n, gross, channelFee, runCost, commission, supplier) => {
    const s = splitSale({ gross, channelFee, runCost, rateBps: 1500 });
    expect([s.commission, s.supplier]).toEqual([commission, supplier]);
    expect(s.tax + s.channelFee + s.runCost + s.commission + s.supplier).toBe(gross);
  });
  it('channel fees', () => {
    expect(channelFee('card', 2000)).toBe(88); expect(channelFee('card', 20000)).toBe(610); expect(channelFee('stablecoin', 2000)).toBe(30);
  });
  it('commission ladder', () => {
    const r = (d: number) => commissionFor(d * 100).bps;
    expect([r(0), r(9999.99), r(10000), r(10999.99), r(11000), r(20000), r(109999), r(110000)]).toEqual([1000, 1000, 1500, 1500, 1400, 1200, 1200, 1000]);
  });
  it('never accepts a rate outside 10–15%', () => {
    expect(() => splitSale({ gross: 100, channelFee: 0, runCost: 0, rateBps: 900 })).toThrow();
    expect(() => splitSale({ gross: 100, channelFee: 0, runCost: 0, rateBps: 1600 })).toThrow();
  });
  it('split always adds up, for thousands of amounts', () => {
    for (let g = 1; g < 6000; g += 7) for (const rate of [1000, 1200, 1400, 1500]) {
      const fee = channelFee('card', g); const s = splitSale({ gross: g, channelFee: fee, runCost: 3, rateBps: rate });
      expect(s.commission + s.supplier + s.channelFee + s.runCost).toBe(g);
    }
  });
  it('minimum price covers cost and fee', () => {
    const min = minimumPrice(20_000, 100); // $0.02 × 100 runs
    expect(min).toBe(Math.ceil((200 + 30) / 0.971));
    expect(min - channelFee('card', min) - 200).toBeGreaterThanOrEqual(-1);
    expect(checkPrice(200, 20_000, 100, 1500).ok).toBe(false);
    expect(checkPrice(900, 20_000, 100, 1500).ok).toBe(true);
  });
  it('allocates exactly', () => {
    expect(allocate(100, [1, 1, 1]).reduce((a, b) => a + b)).toBe(100);
    expect(allocate(999, [5, 3, 9, 2]).reduce((a, b) => a + b)).toBe(999);
  });
  it('spends free, then plan, then bought credits', () => {
    expect(spendCredits({ bought: 10, free: 3, plan: 4 }, 9)).toEqual([{ bucket: 'free', amount: 3 }, { bucket: 'plan', amount: 4 }, { bucket: 'bought', amount: 2 }]);
    expect(spendCredits({ free: 3 }, 4)).toBeNull();
  });
  it('prorates and rounds', () => {
    const a = new Date('2027-01-01'); const b = new Date('2027-01-31');
    expect(prorate(3000, a, b, new Date('2027-01-16'))).toBe(1500); expect(prorate(3000, a, b, new Date('2027-03-01'))).toBe(0);
    expect(bps(101, 5000)).toBe(51);
  });
});
