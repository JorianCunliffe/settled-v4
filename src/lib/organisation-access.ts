import { NextRequest, NextResponse } from "next/server";
import {
  isDemoMode,
  verifySessionToken,
  sessionCookieName,
} from "./server-session";
import { getPool } from "./seller-journey-db";
export async function organisationAccess(req: NextRequest) {
  const token = req.cookies.get(sessionCookieName)?.value;
  if (!getPool() || isDemoMode() || !process.env.AUTH_SECRET)
    return NextResponse.json(
      { message: "Administration unavailable." },
      { status: 503 },
    );
  const user = token && (await verifySessionToken(token));
  if (!user || user.role !== "admin" || !user.phone)
    return NextResponse.json(
      { message: "Administrator required." },
      { status: user ? 403 : 401 },
    );
  return null;
}
