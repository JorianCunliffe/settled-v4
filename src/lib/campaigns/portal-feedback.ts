import { cookies } from "next/headers";
import {
  sessionCookieName,
  verifySessionToken,
  demoSellerId,
} from "../server-session";
import { hash, transaction } from "../integrations/state";
import { loadJourney } from "../seller-journey-db";
import { cloneSampleJourney } from "../seller-journey";
import { check, saveSellerFeedback, type Input } from "./engine";
import {
  hasFinal,
  emptyFeedback,
  publicRatings,
  type SellerFeedback,
} from "./ratings";

export type PortalRecord = {
  seller: string;
  agentId: string;
  feedback: SellerFeedback;
  version: number;
};
const key = (token: string, demo: boolean) =>
  demo ? hash("demo:" + token) : hash("sale-plan-feedback:v1");

export async function portalNotes(token: string, demo: boolean) {
  return transaction(key(token, demo), (w) =>
    Object.values(w.portalFeedback || {}).flatMap((x) =>
      x.feedback.notes.map((note) => ({ seller: x.seller, note })),
    ),
  );
}

// The standalone sale plan is a separate sample journey. Keep its records out
// of managed agent scores and never add private notes to shared journey JSON.
export async function planFeedback(actor: string | null, body?: Input) {
  const token = cookies().get(sessionCookieName)?.value;
  const user = token && (await verifySessionToken(token));
  check(user && token, "Sign in to review a sale.", 401);
  const demo = user.id === demoSellerId;
  const seller = actor === "seller" && (demo || user.role === "seller");
  check(!body || seller, "Only the seller can leave feedback.", 403);
  const stored = demo ? undefined : (await loadJourney()).journey;
  return transaction(key(token, demo), (w) => {
    const journey = stored || w.demoSale || cloneSampleJourney();
    const started = journey.timeline[0].at;
    const id = hash(JSON.stringify([user.id, journey.id, started]));
    const record = w.portalFeedback?.[id] || {
      seller: demo ? journey.sellerName : user.name,
      feedback: emptyFeedback(),
      agentId: "",
      version: 0,
    };
    if (body) {
      check(
        body.started === started &&
          body.journeyId === journey.id &&
          body.version === record.version,
        "This sale plan changed. Reload it before submitting.",
        409,
      );
      saveSellerFeedback(
        record.feedback,
        journey,
        body,
        new Date().toISOString(),
      );
      record.version++;
      (w.portalFeedback ??= {})[id] = record;
    }
    if (seller && record.agentId !== journey.appointedAgentId)
      record.agentId = journey.appointedAgentId || "";
    const items = Object.values(w.portalFeedback || {}).flatMap((x) =>
      publicRatings(x.agentId, x.feedback),
    );
    return {
      finalSubmitted: hasFinal(record.feedback),
      publicRatings: items,
      feedback: seller ? record.feedback : undefined,
      started,
      version: record.version,
      journeyId: journey.id,
    };
  });
}
