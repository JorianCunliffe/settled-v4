import { NextRequest, NextResponse } from "next/server";
import {
  mailHost,
  mailOrigin,
  setupAvailable,
  operator,
  sessionOptions,
  setupCookie,
  setupStatus,
  SetupProblem,
  configureResend,
  requestOperatorCode,
  verifyOperator,
} from "@/lib/campaigns/resend-setup";
import { startResend } from "@/lib/campaigns/resend-oauth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const reply = (data: object, status = 200) =>
  NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
function failure(e: unknown) {
  return e instanceof SetupProblem
    ? reply({ message: e.message }, e.status)
    : reply(
        { message: "Mail setup is temporarily unavailable. Please try again." },
        503,
      );
}
export async function GET(request: NextRequest) {
  try {
    if (!setupAvailable() || request.nextUrl.origin !== mailOrigin)
      return reply({
        step: "unavailable",
        domain: mailHost,
        reason:
          "Open mail setup on the production Settled website with admin SMS verification configured.",
      });
    const token = request.cookies.get(setupCookie)?.value;
    if (!(await operator(token)))
      return reply({ step: "signin", domain: mailHost });
    return reply(await setupStatus());
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: NextRequest) {
  try {
    if (
      request.nextUrl.origin !== mailOrigin ||
      request.headers.get("origin") !== mailOrigin ||
      !setupAvailable()
    )
      return reply({ message: "Setup is restricted to Settled." }, 403);
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return reply({ message: "Expected JSON." }, 415);
    const raw = await request.text();
    if (raw.length > 1024) return reply({ message: "Request too large." }, 413);
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return reply({ message: "Invalid request." }, 400);
    }
    const { action, phone, code } = data || {};
    if (action === "code" && typeof phone === "string") {
      await requestOperatorCode(phone);
      return reply({ sent: true });
    }
    if (
      action === "verify" &&
      typeof phone === "string" &&
      typeof code === "string"
    ) {
      const cookie = await verifyOperator(phone, code);
      const r = reply({ ok: true });
      r.cookies.set(setupCookie, cookie, sessionOptions);
      return r;
    }
    const token = request.cookies.get(setupCookie)?.value;
    if (!token || !(await operator(token)))
      return reply(
        { message: "Verify your admin phone before continuing." },
        403,
      );
    if (action === "connect") return reply({ url: await startResend(token) });
    if (!["domain", "check", "webhook", "disconnect"].includes(action))
      return reply({ message: "Unknown action." }, 400);
    await configureResend(action);
    return reply({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
