import { managedPortalResponse } from "@/lib/campaigns/portal";
import { NextRequest, NextResponse } from "next/server";
import { stateMeta, transitionJourney, type JourneyActor, type JourneyState } from "@/lib/seller-journey";
import {finalPrompt,hasFinal} from "@/lib/campaigns/ratings";
import {planFeedback} from "@/lib/campaigns/portal-feedback";
import { demoOwner, privateSale } from "@/lib/demo-sale";
import {
  applyTask,
  getJourneyPersistenceMode,
  loadJourney,
  transitionStoredJourney,
  setStoredTask,
} from "@/lib/seller-journey-db";
import { isJourneyState, loadStageContent } from "@/lib/stage-content-db";
import { isDemoMode, sessionCookieName, verifySessionToken } from "@/lib/server-session";

export async function GET(request: NextRequest) {
  try {
    const journeyId = request.nextUrl.searchParams.get("journeyId") ?? undefined;
    const managed = await managedPortalResponse(request, journeyId, true);
    if (managed) return managed;
    const owner = await demoOwner();
    const { journey, persistence } = owner ? await privateSale(owner) : await loadJourney(journeyId);

    return NextResponse.json({
      isolatedDemo: Boolean(owner),
      journey,
      persistence,
      currentStateLabel: stateMeta[journey.currentState].label,
      configuredPersistence: getJourneyPersistenceMode(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        message:
          error instanceof Error ? error.message : "Unable to load seller journey.",
      },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const body = (await request.json()) as {
    actor?: JourneyActor;
    agentId?: string;
    journeyId?: string;
    note?: string;
    to?: JourneyState;
  };

  if (!body.actor || !body.to) {
    return NextResponse.json(
      { message: "actor and to are required." },
      { status: 400 },
    );
  }

  try {
    const managed = await managedPortalResponse(request, body.journeyId);
    if (managed) return managed;
    // Without a note the history records who moved the sale, or who was appointed.
    const owner = await demoOwner();
    const change = {
      actor: body.actor,
      agentId: body.agentId,
      journeyId: body.journeyId,
      note: body.note,
      to: body.to,
    };
    const { journey, persistence } = owner
      ? await privateSale(owner, (journey) => transitionJourney({ ...change, journey }))
      : await transitionStoredJourney(change);

    return NextResponse.json({
      journey,
      persistence,
      currentStateLabel: stateMeta[journey.currentState].label,
      configuredPersistence: getJourneyPersistenceMode(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        message:
          error instanceof Error ? error.message : "Unable to transition journey.",
      },
      { status: 400 },
    );
  }
}

export async function PATCH(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body.journeyId !== "string" || !isJourneyState(body.state) ||
      typeof body.title !== "string" || typeof body.done !== "boolean") {
    return NextResponse.json({ message: "Invalid checklist update." }, { status: 400 });
  }

  const managed = await managedPortalResponse(request, body.journeyId);
  if (managed) return managed;
  if (!isDemoMode()) {
    const token = request.cookies.get(sessionCookieName)?.value;
    const user = token && await verifySessionToken(token);
    if (!user || (process.env.NEXT_PUBLIC_ROLE_SWITCHER === "false" && user.role !== body.actor)) {
      return NextResponse.json({ message: "Sign in as the task owner." }, { status: 403 });
    }
  }

  const { content } = await loadStageContent();
  const state: JourneyState = body.state;
  const task = content[state].checklist.find((item) => item.title === body.title);
  if (!task || task.owner !== body.actor) {
    return NextResponse.json({ message: "Only the task owner can update this task." }, { status: 403 });
  }

  try {
    const owner = await demoOwner();
    if (state === "settled" && body.done && task.owner==="seller") {
      const plan=await planFeedback("seller");
      if (body.journeyId!==plan.journeyId||!hasFinal(plan.feedback)) {
        return NextResponse.json({message:finalPrompt},{status:409});
      }
    }
    const update = {
      journeyId: body.journeyId,
      state,
      title: task.title,
      actor: task.owner,
      done: body.done,
    };
    return NextResponse.json(owner ? await privateSale(owner, (journey) => applyTask(journey, update)) : await setStoredTask(update));
  } catch (error) {
    return NextResponse.json(
      { message: error instanceof Error ? error.message : "Unable to update task." },
      { status: 409 },
    );
  }
}
