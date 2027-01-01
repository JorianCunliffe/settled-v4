import { attachment, respond } from "@/lib/campaigns/server";
export const dynamic = "force-dynamic";
export function GET(req: Request) {
  return respond(() => attachment(req));
}
