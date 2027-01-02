import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sessionCookieName, verifySessionToken } from "@/lib/server-session";
import Dashboard from "@/components/campaigns/Dashboard";
export const metadata = {
  title: "Campaign dashboard | Settled",
  robots: { index: false, follow: false },
};
export default async function Page({
  searchParams,
}: {
  searchParams: { view?: string; sale?: string };
}) {
  const token = cookies().get(sessionCookieName)?.value;
  const view = [
    "owner",
    "seller",
    "agent",
    "photography",
    "bridge",
    "negotiation",
  ].includes(searchParams.view || "")
    ? searchParams.view!
    : "admin";
  if (!token || !(await verifySessionToken(token)))
    redirect(
      "/signin?from=" +
        encodeURIComponent(
          "/dashboard" + (view === "admin" ? "" : "?view=" + view),
        ),
    );
  return <Dashboard start={view} saleId={searchParams.sale || ""} />;
}
