import { visible } from "./engine";
import { LIVE, campaignTx } from "./storage";
import {
  demoSellerId,
  isDemoMode,
  sessionCookieName,
  verifySessionToken,
  type SessionUser,
} from "../server-session";
import { stateMeta } from "../seller-journey";
import { getJourneyPersistenceMode } from "../seller-journey-db";
import type { NextRequest } from "next/server";

type Principal = Pick<SessionUser, "role" | "id">;

// A managed sale can be suspended without becoming a second, editable standalone journey.
export async function portalScope(user: Principal, journeyId?: string) {
  const partner = Object.hasOwn(
    JSON.parse(process.env.CAMPAIGN_OWNERS || "{}"),
    user.id,
  );
  return campaignTx(LIVE, (w) => {
    const book = w.campaigns;
    const rows =
      !book || partner
        ? []
        : visible(book, {
            id: user.id,
            role: user.role,
            demo: false,
            scope: user.id,
          });
    const open = rows.filter(
      (s) => !s.sold?.closed && (s.relayAuth || s.relayDisabled),
    );
    const ids = open.map((s) => s.id);
    const requested = journeyId
      ? rows.find((s) => s.id === journeyId)
      : undefined;
    // An explicit campaign ID must never fall through to the standalone
    // store, which otherwise loads a sample when it cannot find an ID.
    const reserved = Boolean(
      journeyId && book?.sales.some((s) => s.id === journeyId),
    );
    const participant = user.role === "agent" || user.role === "seller";
    const current =
      requested ||
      (!journeyId && participant && open.length === 1 ? open[0] : undefined);
    return {
      ids,
      reserved,
      managed: !!current || (participant && !!ids.length),
      journey: current?.journey,
    };
  });
}

// Older tabs may still attempt a transition, task change or public document upload.
// Only the campaign API may write to managed sales. The session determines access.
export async function managedPortalResponse(
  request: NextRequest,
  journeyId?: string,
  read = false,
) {
  const token = request.cookies.get(sessionCookieName)?.value;
  const user = token ? await verifySessionToken(token) : null;
  const reply = (status: number, data: object) =>
    Response.json(data, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
  if (user?.id === demoSellerId) return;
  if (!user || !process.env.AUTH_SECRET) {
    if (isDemoMode()) return;
    return reply(401, { message: "Sign in to access this sale." });
  }
  if (journeyId != null && typeof journeyId !== "string")
    return reply(400, { message: "Invalid sale." });
  if (!journeyId && user.role !== "seller" && user.role !== "agent") return;
  const scope = await portalScope(user, journeyId);
  if (scope.reserved && !scope.journey)
    return reply(404, { message: "Sale unavailable." });
  if (!scope.managed) return;
  const { journey } = scope;
  if (!read || !journey)
    return reply(409, {
      message: "Open the campaign dashboard to manage this sale.",
      dashboard: journey
        ? "/dashboard?sale=" + encodeURIComponent(journey.id)
        : "/dashboard",
    });
  const persistence = getJourneyPersistenceMode();
  return reply(200, {
    journey,
    persistence,
    configuredPersistence: persistence,
    managed: true,
    currentStateLabel: stateMeta[journey.currentState].label,
  });
}
