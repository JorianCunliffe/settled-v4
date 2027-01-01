import { respond, schedule } from "@/lib/campaigns/server";
import { relayEnabled } from "@/lib/campaigns/transport";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export function GET(req: Request) {
  if (!relayEnabled()) return new Response(null, { status: 204 });
  return respond(() => schedule(req));
}
