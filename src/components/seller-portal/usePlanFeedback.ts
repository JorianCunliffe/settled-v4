import { useEffect, useState } from "react";
import type { SellerJourney, JourneyActor } from "@/lib/seller-journey";
import type { SellerFeedback, PublicRating } from "@/lib/campaigns/ratings";
type Plan = {
  feedback?: SellerFeedback;
  publicRatings: PublicRating[];
  started: string;
  version: number;
  journeyId: string;
  finalSubmitted: boolean;
};
export function usePlanFeedback(
  journey: SellerJourney,
  actor: JourneyActor,
  enabled: boolean,
) {
  const [data, set] = useState<Plan>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const url = "/api/seller-journey/feedback?actor=" + actor;
  const first = journey.timeline[0].at;
  useEffect(() => {
    set(undefined);
    if (!enabled) return;
    let active = true;
    fail("");
    fetch(url, { cache: "no-store" })
      .then(async (r) => {
        const result = await r.json();
        if (!r.ok) throw Error(result.message);
        if (active) set(result);
      })
      .catch(() => {
        if (active) fail("Unable to load feedback. Please refresh the page.");
      });
    return () => {
      active = false;
    };
  }, [enabled, url, first, journey.currentState]);
  async function send(kind: string, fields: Record<string, string>) {
    if (!data?.feedback || busy) return;
    wait(true);
    fail("");
    try {
      const { started, version, journeyId } = data;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, started, version, journeyId, ...fields }),
      });
      const next = await res.json();
      if (!res.ok) throw Error(next.message);
      set(next);
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not save your review.");
    } finally {
      wait(false);
    }
  }
  return { data, error, busy, send };
}
