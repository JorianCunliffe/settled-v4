import { inbound, respond } from "@/lib/campaigns/server";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export function POST(req: Request) {
  return respond(() => inbound(req));
}
