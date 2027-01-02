import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  demoSellerId,
  sessionCookieName,
  verifySessionToken,
} from "@/lib/server-session";
import { portalScope } from "@/lib/campaigns/portal";
import SellerPortalPage from "@/components/seller-portal/SellerPortalPage";

export const metadata = { title: "Settled | Sell Your Home" };

export default async function SellPage() {
  const token = cookies().get(sessionCookieName)?.value;
  const user = token && (await verifySessionToken(token));
  // A managed participant works on exactly the same campaign as the other
  // party. The independent guided demo retains its own sample property.
  if (
    user &&
    user.id !== demoSellerId &&
    process.env.AUTH_SECRET &&
    (user.role === "seller" || user.role === "agent")
  ) {
    const { ids } = await portalScope(user);
    if (ids.length)
      redirect(
        ids.length === 1
          ? "/dashboard?sale=" + encodeURIComponent(ids[0])
          : "/dashboard",
      );
  }
  return <SellerPortalPage />;
}
