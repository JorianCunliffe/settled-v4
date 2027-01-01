import type { NextRequest } from "next/server";
import { managedPortalResponse } from "@/lib/campaigns/portal";
import { planFeedback } from "@/lib/campaigns/portal-feedback";
import { input, respond } from "@/lib/campaigns/server";
export async function GET(request: NextRequest) {
  const managed = await managedPortalResponse(request);
  if (managed) return managed;
  return respond(() =>
    planFeedback(new URL(request.url).searchParams.get("actor")),
  );
}
export async function POST(request: NextRequest) {
  const managed = await managedPortalResponse(request);
  if (managed) return managed;
  return respond(async () =>
    planFeedback(
      new URL(request.url).searchParams.get("actor"),
      await input(request),
    ),
  );
}
