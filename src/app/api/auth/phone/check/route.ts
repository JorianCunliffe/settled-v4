import { NextRequest, NextResponse } from "next/server";
import {
  createSessionToken,
  isDemoMode,
  normalisePhone,
  sessionCookieName,
  sessionCookieOptions,
} from "@/lib/session";
import { buildSessionUser, upsertUserByPhone } from "@/lib/users-db";

import {verifyWithTwilio} from "@/lib/phone-verification";
export async function POST(request: NextRequest) {
  const body = (await request.json()) as {
    phone?: string;
    code?: string;
    name?: string;
    organisationId?: string | null;
  };

  const phone = normalisePhone(body.phone ?? "");
  const code = (body.code ?? "").trim();

  if (!phone || !code) {
    return NextResponse.json({ message: "Phone and code are required." }, { status: 400 });
  }

  if (isDemoMode()) {
    return NextResponse.json({ message: "Use demo sign-in." }, { status: 400 });
  }

  const verified = await verifyWithTwilio(phone, code);

  if (typeof verified === "string") {
    return NextResponse.json({ message: verified }, { status: 502 });
  }

  if (!verified) {
    return NextResponse.json(
      { message: "That code didn't match. Check it and try again." },
      { status: 401 },
    );
  }

  try {
    const user = await upsertUserByPhone({
      phone,
      name: body.name,
      organisationId: body.organisationId,
    });
    const sessionUser = await buildSessionUser(user);
    const token = await createSessionToken(sessionUser);

    const response = NextResponse.json({ user: sessionUser, demo: isDemoMode() });
    response.cookies.set(sessionCookieName, token, sessionCookieOptions);
    return response;
  } catch (error) {
    return NextResponse.json(
      { message: error instanceof Error ? error.message : "Unable to sign in." },
      { status: 500 },
    );
  }
}
