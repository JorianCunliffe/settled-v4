import { NextResponse } from "next/server";
import { sampleJourney } from "@/lib/seller-journey";
import {
  createSessionToken,
  demoSellerId,
  demoSignInEnabled,
  sessionCookieName,
  sessionCookieOptions,
} from "@/lib/session";

export async function POST(request: Request) {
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

  const destination = new URL(request.url).searchParams.get("from");
  const response = new NextResponse(null, { status: 303, headers: { Location: destination === "/reports" || destination === "/services" ? destination : "/sell" } });
  response.cookies.set(sessionCookieName, token, sessionCookieOptions);
  return response;
}
