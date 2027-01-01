import type { PoolClient } from "pg";
import { createHash, randomUUID } from "node:crypto";
import { getPool } from "@/lib/seller-journey-db";
import type { components } from "./schema";

export type Models = components["schemas"];
export type Order = Models["SignatureOrder"];
export const id = () => randomUUID();
export const now = () => new Date().toISOString();
export const hash = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");
export const stamp = () => ({ id: id(), version: 1, updatedAt: now() });
export function touch(value: { version: number; updatedAt: string }) {
  value.version++;
  value.updatedAt = now();
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ":" + canonical(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
export class Problem extends Error {
  constructor(
    public status: number,
    public code: Models["Problem"]["code"],
    message: string,
  ) {
    super(message);
  }
}
export function requireState(
  ok: unknown,
  msg = "This action is no longer available. Refresh and try again.",
): asserts ok {
  if (!ok) throw new Problem(409, "invalid_state", msg);
}
export function find<T extends { id: string }>(items: T[], key: string): T {
  const item = items.find((x) => x.id === key);
  if (!item) throw new Problem(404, "not_found", "Record not found.");
  return item;
}
export type Reply = { status: number; data: unknown };
export type Job = {
  id: string;
  kind: "send" | "form" | "void" | "refreshSignature" | "refreshCheck";
  state: "waiting" | "running" | "uncertain";
  startedAt?: string;
};
export interface Workspace {
  portalFeedback?: Record<
    string,
    import("../campaigns/portal-feedback").PortalRecord
  >;
  campaignIndex?: string[];
  campaigns?: import("../campaigns/model").Book;
  demoSale?: import("../seller-journey").SellerJourney;
  demoPreview?: import("../listings").CreatedListing;
  matches: Models["Match"][];
  reports: Models["Report"][];
  signatures: Models["Signature"][];
  checks: Models["Check"][];
  pendingOwners: string[];
  reviews: Models["RestrictedDecision"][];
  trackers: Models["Tracking"][];
  events: Record<string, Models["Milestone"][]>;
  assets: Record<string, string>;
  bindings: Record<
    string,
    {
      provider: "docusign" | "bronid" | "archistar";
      remote?: string;
      formUrl?: string;
      lastRead?: number;
    }
  >;
  jobs: Job[];
  receipts: Record<
    string,
    { digest: string; response: Reply; expires: number }
  >;
  hooks: string[];
  quote: number;
  grants: Record<string, { checkId: string; until: number }>;
  audit: { at: string; operation: string; digest: string }[];
}
const empty = (): Workspace => ({
  matches: [],
  reports: [],
  signatures: [],
  checks: [],
  pendingOwners: [],
  reviews: [],
  trackers: [],
  events: {},
  assets: {},
  bindings: {},
  jobs: [],
  receipts: {},
  hooks: [],
  quote: 1,
  grants: {},
  audit: [],
});
type Memory = {
  records: Map<string, Workspace>;
  locks: Map<string, Promise<void>>;
};
const shared = globalThis as typeof globalThis & {
  settledIntegrationMemory?: Memory;
};
const memory = (shared.settledIntegrationMemory ??= {
  records: new Map(),
  locks: new Map(),
});
let ready: Promise<unknown> | undefined;

// Each owner has an isolated pilot workspace. Serialize delivery, review and replay decisions.
export async function transaction<T>(
  owner: string,
  fn: (store: Workspace,client?:PoolClient) => Promise<T> | T,
): Promise<T> {
  const pool = getPool();
  if (!pool) {
    const previous = memory.locks.get(owner);
    let unlock!: () => void;
    const next = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    memory.locks.set(owner, next);
    await previous;
    try {
      const store = structuredClone(memory.records.get(owner) ?? empty());
      const result = await fn(store);
      memory.records.set(owner, store);
      return result;
    } finally {
      unlock();
      if (memory.locks.get(owner) === next) memory.locks.delete(owner);
    }
  }
  ready ??= pool
    .query(
      "CREATE TABLE IF NOT EXISTS integration_pilots_v1 (owner_hash text PRIMARY KEY, payload jsonb NOT NULL)",
    )
    .catch((e) => {
      ready = undefined;
      throw e;
    });
  await ready;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO integration_pilots_v1 VALUES ($1,$2) ON CONFLICT DO NOTHING",
      [owner, empty()],
    );
    const { rows } = await client.query(
      "SELECT payload FROM integration_pilots_v1 WHERE owner_hash=$1 FOR UPDATE",
      [owner],
    );
    const store: Workspace = rows[0].payload;
    const before = JSON.stringify(store);
    const result = await fn(store,client);
    const after = JSON.stringify(store);
    if (before !== after)
      await client.query(
        "UPDATE integration_pilots_v1 SET payload=$2 WHERE owner_hash=$1",
        [owner, after],
      );
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
