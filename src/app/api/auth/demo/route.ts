import { NextResponse } from "next/server";
import { sampleJourney } from "@/lib/seller-journey";
import {
  createSessionToken,
  demoSellerId,
  demoSignInEnabled,
  sessionCookieName,
  sessionCookieOptions,
} from "@/lib/session";

export async function POST() {
  if (!demoSignInEnabled()) {
    return NextResponse.json({ message: "Demo sign-in is disabled." }, { status: 404 });
  }

  const token = await createSessionToken({
    id: demoSellerId,
    name: sampleJourney.sellerName,
    phone: "",
    role: "seller",
    organisationId: null,
    organisationName: null,
    entitlement: "subscribed",
  });

  const response = new NextResponse(null, { status: 303, headers: { Location: "/sell" } });
  response.cookies.set(sessionCookieName, token, sessionCookieOptions);
  return response;
}
