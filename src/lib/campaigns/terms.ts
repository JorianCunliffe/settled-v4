import { settlement, cents } from "./commission";
export type FeeRule = {
  version: string;
  basis: "gross" | "platform";
  bp: number;
  effective: string;
  approved: string;
  rounding: "cent";
};
export function calculateTerms(
  price: number,
  direct: boolean,
  verified: boolean,
  rule: FeeRule,
) {
  const s = settlement(price, direct, verified, rule.bp);
  if (rule.basis === "platform" && !direct) {
    const share = Math.round(cents(s.fee) / 10) / 100;
    s.benefit = verified ? share : 0;
    s.commission.unallocated = verified ? 0 : share;
  }
  return { ...s, rule, verifiedAtCalculation: verified };
}
