import { dashboard, respond } from "@/lib/campaigns/server";
export const dynamic = "force-dynamic";
export function GET(req: Request) {
  return respond(() => dashboard(req, false));
}
export function POST(req: Request) {
  return respond(() => dashboard(req, true));
}
