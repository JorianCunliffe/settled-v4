import type { Campaign } from "./model";

export type Commission = {
  percent: number;
  total: number;
  agent: number;
  unallocated: number;
};

export const cents = (value: number) => Math.round(value * 100);
export const sumMoney = (values: number[]) =>
  values.reduce((s, x) => s + cents(x), 0) / 100;

// Prices are whole AUD. Round the total and each external distribution to
// cents, then keep the residual with Settled so all shares reconcile.
export function settlement(
  price: number,
  direct: boolean,
  verified: boolean,
  basisPoints = 250,
) {
  const bp = direct ? 100 : basisPoints;
  if (
    !Number.isSafeInteger(price) ||
    price < 1 ||
    price > 1e9 ||
    !Number.isInteger(bp) ||
    bp < 1 ||
    bp > 10000
  )
    throw new RangeError("Invalid commission inputs");
  const total = Math.round((price * bp) / 100);
  const agent = direct ? 0 : Math.round((total * 65) / 100);
  const rate = direct ? 25 : 10;
  const organisation = Math.round((total * rate) / 100);
  return {
    commission: {
      percent: bp / 100,
      total: total / 100,
      agent: agent / 100,
      unallocated: verified ? 0 : organisation / 100,
    },
    fee: (total - agent) / 100,
    benefit: verified ? organisation / 100 : 0,
    rate: verified ? rate : 0,
  };
}

export function retained(s: NonNullable<Campaign["sold"]>) {
  return sumMoney([s.fee, -s.benefit, -(s.commission?.unallocated || 0)]);
}

export function upgradeDemoSales(sales: Campaign[]) {
  for (const s of sales) {
    if (s.sold && !s.sold.commission)
      Object.assign(
        s.sold,
        settlement(s.sold.price, !!s.direct, s.verified && !!s.org),
      );
  }
}
