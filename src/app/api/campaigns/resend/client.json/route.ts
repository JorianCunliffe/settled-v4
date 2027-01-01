import { clientMetadata } from "@/lib/campaigns/resend-oauth";
export const dynamic = "force-static";
export function GET() {
  return Response.json(clientMetadata, {
    headers: {
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
