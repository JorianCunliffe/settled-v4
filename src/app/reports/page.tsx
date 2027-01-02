import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sessionCookieName, verifySessionToken } from "@/lib/server-session";
import Reports from "@/components/integrations/Reports";
import { Shell } from "@/components/integrations/Shell";
export const metadata = { title: "Property reports | Settled" };
export default async function Page() {
  const token = cookies().get(sessionCookieName)?.value;
  if (!token || !(await verifySessionToken(token)))
    redirect("/signin?from=/reports");
  return (
    <Shell active="reports">
      <Reports />
    </Shell>
  );
}
