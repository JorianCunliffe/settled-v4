import type { JourneyState, SellerJourney } from "../seller-journey";

export type Rating = { stage: JourneyState; stars: number; comment: string };
export type PrivateNote = { stage: JourneyState; at: string; text: string };
export type SellerFeedback = { ratings: Rating[]; notes: PrivateNote[] };
export type PublicRating = Rating & { agentId: string };

export function emptyFeedback(): SellerFeedback {
  return { ratings: [], notes: [] };
}
export const finalPrompt =
  "Choose a star rating and write a public comment before completing handover.";
export function hasFinal(feedback?: SellerFeedback) {
  return !!feedback?.ratings.some(
    (r) =>
      r.stage === "settled" && r.stars >= 1 && r.stars <= 5 && r.comment.trim(),
  );
}
export function reached(journey: SellerJourney) {
  return Array.from(new Set(journey.timeline.map((t) => t.to)));
}
export function publicRatings(
  agentId: string,
  feedback?: SellerFeedback,
): PublicRating[] {
  if (!agentId || !feedback) return [];
  return feedback.ratings.map(({ stage, stars, comment }) => ({
    agentId,
    stage,
    stars,
    comment,
  }));
}
export function averageRating(rows: Rating[]) {
  return rows.length
    ? (rows.reduce((sum, r) => sum + r.stars, 0) / rows.length).toFixed(1)
    : "";
}
