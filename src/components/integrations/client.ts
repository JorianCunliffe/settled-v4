import { useState } from "react";
import type { components } from "@/lib/integrations/schema";
export type M = components["schemas"];
export const api = "/api/integrations/v1";
export async function request<T>(path: string, payload?: unknown): Promise<T> {
  const result = await fetch(api + path, {
    cache: "no-store",
    ...(payload !== undefined
      ? {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify(payload),
        }
      : {}),
  });
  if (result.status === 401)
    window.location.assign("/signin?from=" + window.location.pathname);
  const data = await result.json();
  if (!result.ok)
    throw new Error(data.message ?? "Unable to finish. Please try again.");
  return data;
}
export function useBusy() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}
export const money = (cents: number) =>
  new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    maximumFractionDigits: 0,
  }).format(cents / 100);
export const date = (iso: string) =>
  new Date(iso).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
