import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sessionCookieName, verifySessionToken } from "@/lib/server-session";
import Services from "@/components/integrations/Services";
import { Shell } from "@/components/integrations/Shell";
export const metadata = { title: "Sale services | Settled" };
export default async function Page() {
  const token = cookies().get(sessionCookieName)?.value;
  if (!token || !(await verifySessionToken(token)))
    redirect("/signin?from=/services");
  return (
    <Shell active="services">
      <Services />
    </Shell>
  );
}
