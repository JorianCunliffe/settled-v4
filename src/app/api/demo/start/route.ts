import { NextRequest, NextResponse } from "next/server";
import type { JourneyActor, JourneyState } from "@/lib/seller-journey";
import { resetStoredJourney } from "@/lib/seller-journey-db";
import { demoOwner } from "@/lib/demo-sale";
import { buildDemoJourney } from "@/lib/seller-journey";
import { transaction } from "@/lib/integrations/state";
import { isDemoMode, sessionCookieName, verifySessionToken } from "@/lib/server-session";

// Each side opens where it has work to do: the seller is choosing an agent,
// the agent has just been appointed and is kicking off preparation.
const startStateByRole: Record<JourneyActor, JourneyState> = {
  seller: "agent_matching",
  agent: "agent_appointed",
  coordinator: "agent_matching",
};

function isJourneyActor(value: unknown): value is JourneyActor {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(startStateByRole, value);
}

/** Resets the sample sale for a fresh demo, then opens the portal as the chosen side. */
export async function POST(request: NextRequest) {
  const form = await request.formData();
  const resetToIntake = form.get("action") === "reset-to-intake";

  if (!isDemoMode()) {
    if (!resetToIntake || process.env.NEXT_PUBLIC_ROLE_SWITCHER === "false") {
      return NextResponse.json({ message: "Journey reset is unavailable." }, { status: 404 });
    }

    const token = request.cookies.get(sessionCookieName)?.value;
    if (!token || !(await verifySessionToken(token))) {
      return NextResponse.json({ message: "Sign in to reset the development journey." }, { status: 401 });
    }
  }

  const role = form.get("role");
  const actor: JourneyActor = isJourneyActor(role) ? role : "seller";

  const state = resetToIntake ? "intake" : startStateByRole[actor];
  const owner = await demoOwner();
  if (owner) {
    await transaction(owner, (store) => {
      store.demoSale = buildDemoJourney(state);
      delete store.demoPreview;
      delete store.portalFeedback;
    });
  } else {
    await resetStoredJourney(state);
  }

  return new NextResponse(null, { status: 303, headers: { Location: `/sell?role=${actor}` } });
}
