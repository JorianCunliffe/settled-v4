import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { getPool } from "@/lib/seller-journey-db";
import {
  isDemoMode,
  verifySessionToken,
  sessionCookieName,
} from "@/lib/session";
import { Fault, transact, check } from "@/lib/buying/core";
import { handle } from "@/lib/buying/service";

export const dynamic = "force-dynamic";
async function route(
  req: NextRequest,
  { params }: { params: { path: string[] } },
) {
  const requestId = crypto.randomUUID();
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Request-Id": requestId,
  };
  try {
    const env = process.env;
    check(
      getPool() &&
        env.BUYING_IDENTITY === "true" &&
        !isDemoMode() &&
        env.AUTH_SECRET &&
        env.TWILIO_ACCOUNT_SID &&
        env.TWILIO_AUTH_TOKEN &&
        env.TWILIO_VERIFY_SERVICE_SID,
      503,
      "membership_unavailable",
    );
    const token = req.cookies.get(sessionCookieName)?.value;
    const user = token ? await verifySessionToken(token) : null;
    let body: unknown = {};
    if (req.method !== "GET") {
      check(
        req.headers.get("content-type")?.split(";")[0] === "application/json",
        422,
        "json_required",
      );
      check(
        !req.headers.has("origin") ||
          new URL(req.headers.get("origin")!).host === req.headers.get("host"),
        403,
        "invalid_origin",
      );
      const raw = await req.text();
      check(raw.length <= 32000, 422, "too_large");
      try {
        body = JSON.parse(raw);
      } catch {
        throw new Fault(422, "invalid_json");
      }
    }
    check(
      params.path.every((p) => /^[\w-]{1,100}$/.test(p)),
      404,
      "not_found",
    );
    const result = await transact(
      user,
      req.method + " " + params.path.join("/"),
      body,
      req.headers.get("idempotency-key") || "",
      handle,
    );
    return NextResponse.json(result, { headers });
  } catch (e) {
    const err = e as { code?: string };
    const f =
      e instanceof Fault
        ? e
        : e instanceof ZodError
          ? new Fault(422, "check_" + e.issues[0].path.join("_"))
          : err.code === "23505"
            ? new Fault(409, "already_taken")
            : err.code === "22P02"
              ? new Fault(422, "invalid_id")
              : new Fault(503, "service_unavailable");
    if (f.status === 503)
      console.error("Buying unavailable", requestId, err.code);
    return NextResponse.json(
      { code: f.code, message: f.message, requestId },
      { status: f.status, headers },
    );
  }
}
export { route as GET, route as POST, route as PUT };
