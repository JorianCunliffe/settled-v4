import { respond } from "@/lib/campaigns/server";
import { handleResend } from "@/lib/campaigns/transport";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export function POST(req: Request) {
  return respond(() => handleResend(req));
}
