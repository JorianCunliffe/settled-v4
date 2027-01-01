import type { NextRequest } from "next/server";
import {
  mailOrigin,
  operator,
  setupCookie,
} from "@/lib/campaigns/resend-setup";
import { completeResend } from "@/lib/campaigns/resend-oauth";
export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const finish = (error: boolean) =>
    new Response(null, {
      status: 303,
      headers: {
        Location: mailOrigin + "/mail-setup" + (error ? "?error=1" : ""),
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "private, no-store",
      },
    });
  try {
    const token = req.cookies.get(setupCookie)?.value;
    const q = req.nextUrl.searchParams;
    if (
      req.nextUrl.origin !== mailOrigin ||
      q.has("error") ||
      q.getAll("state").length !== 1 ||
      q.getAll("code").length !== 1 ||
      !token ||
      !(await operator(token))
    )
      return finish(true);
    await completeResend(token, q.get("code")!, q.get("state")!);
    return finish(false);
  } catch {
    return finish(true);
  }
}
