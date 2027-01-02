import { cookies } from "next/headers";
import { demoSellerId, sessionCookieName, verifySessionToken } from "./server-session";
import { hash, transaction } from "./integrations/state";
import { cloneSampleJourney, type SellerJourney } from "./seller-journey";
import { getJourneyPersistenceMode } from "./seller-journey-db";

// Never accept a workspace or account key from the browser.
export async function demoOwner() {
  const token = cookies().get(sessionCookieName)?.value;
  if (!token || (await verifySessionToken(token))?.id !== demoSellerId) return null;
  return hash("demo:" + token);
}

export function privateSale(owner: string, update?: (journey: SellerJourney) => SellerJourney) {
  return transaction(owner, (store) => {
    const current = store.demoSale ?? cloneSampleJourney();
    store.demoSale = update ? update(current) : current;
    return { journey: store.demoSale, persistence: getJourneyPersistenceMode(), isolatedDemo: true };
  });
}
