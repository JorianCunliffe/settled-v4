import { planFeedback } from "@/lib/campaigns/portal-feedback";
import { input, respond } from "@/lib/campaigns/server";
export function GET(request: Request) {
  return respond(() =>
    planFeedback(new URL(request.url).searchParams.get("actor")),
  );
}
export function POST(request: Request) {
  return respond(async () =>
    planFeedback(
      new URL(request.url).searchParams.get("actor"),
      await input(request),
    ),
  );
}
