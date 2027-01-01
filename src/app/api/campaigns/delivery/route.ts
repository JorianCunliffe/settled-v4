import { delivery, respond } from "@/lib/campaigns/server";
export const dynamic = "force-dynamic";
export function POST(req: Request) {
  return respond(() => delivery(req));
}
