import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  demoSellerId,
  sessionCookieName,
  verifySessionToken,
} from "@/lib/session";
import { campaignTx, LIVE } from "@/lib/campaigns/storage";
import { visible } from "@/lib/campaigns/engine";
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
    const ids = await campaignTx(LIVE, (w) =>
      w.campaigns
        ? visible(w.campaigns, {
            id: user.id,
            role: user.role,
            demo: false,
            scope: user.id,
          })
            .filter((s) => !s.sold?.closed && (s.relayAuth || s.relayDisabled))
            .map((s) => s.id)
        : [],
    );
    if (ids.length)
      redirect(
        ids.length === 1
          ? "/dashboard?sale=" + encodeURIComponent(ids[0])
          : "/dashboard",
      );
  }
  return <SellerPortalPage />;
}
