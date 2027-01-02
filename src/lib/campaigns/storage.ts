import { usesResend } from "./mail-settings";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { hash, transaction, type Workspace } from "../integrations/state";
import type { MailFile, Campaign } from "./model";
import { check } from "./engine";
export const LIVE = hash("campaigns:managed:v1");
export type Upload = { file: MailFile; data: string };
export interface PrivateFiles {
  put: (sale: Campaign, files: Upload[]) => Promise<void>;
  get: (sale: Campaign, file: MailFile) => Promise<string>;
}

export function readUploads(value: unknown): Upload[] {
  if (!value) return [];
  const list = typeof value === "string" ? JSON.parse(value) : value;
  check(Array.isArray(list) && list.length <= 8, "Attach up to eight files.");
  let size = 0;
  return list.map((entry) => {
    const { name, type, data } = entry || {};
    check(
      typeof name === "string" &&
        name.length < 150 &&
        !/[\x00-\x1f\x7f/\\]/.test(name) &&
        typeof data === "string" &&
        data.length < 3_000_000,
      "Invalid attachment.",
    );
    const bytes = Buffer.from(data, "base64");
    size += bytes.length;
    check(
      size <= 2 * 1024 * 1024 &&
        bytes.length > 10 &&
        bytes.toString("base64") === data,
      "Use up to 2 MB of attachments.",
      413,
    );
    const png =
      type === "image/png" &&
      /\.png$/i.test(name) &&
      bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
    const jpg =
      type === "image/jpeg" &&
      /\.jpe?g$/i.test(name) &&
      bytes.subarray(0, 3).toString("hex") === "ffd8ff";
    const pdf =
      type === "application/pdf" &&
      /\.pdf$/i.test(name) &&
      bytes.subarray(0, 5).toString() === "%PDF-" &&
      !/\/(JavaScript|JS|Launch|EmbeddedFile|OpenAction)\b/i.test(
        bytes.toString("latin1"),
      );
    check(
      png || jpg || pdf,
      "Use a JPEG, PNG or static PDF matching its file extension.",
    );
    return {
      file: {
        name,
        type,
        size: bytes.length,
        id: randomUUID(),
        ...(entry.inline === true ? { inline: true } : {}),
      },
      data,
    };
  });
}
async function ensureFiles(c: PoolClient) {
  await c.query(
    "CREATE TABLE IF NOT EXISTS campaign_bridge_files (workspace text NOT NULL, sale text NOT NULL, id text NOT NULL, bytes bytea NOT NULL, expires_at timestamptz, PRIMARY KEY(workspace,sale,id))",
  );
}
function privateFiles(
  owner: string,
  w: Workspace,
  c?: PoolClient,
): PrivateFiles {
  return {
    async put(s, files) {
      if (!files.length) return;
      const total = s.mail.reduce(
        (n, m) => n + (m.files?.reduce((i, x) => i + x.size, 0) || 0),
        0,
      );
      check(
        total <= (owner === LIVE ? 100 : 4) * 1024 * 1024,
        "Mailbox attachment limit reached.",
        413,
      );
      if (c) {
        await ensureFiles(c);
        if (owner !== LIVE)
          await c.query(
            "DELETE FROM campaign_bridge_files WHERE expires_at IS NOT NULL AND expires_at <= now()",
          );
      }
      for (const { file, data } of files) {
        if (c)
          await c.query(
            "INSERT INTO campaign_bridge_files(workspace,sale,id,bytes,expires_at) VALUES($1,$2,$3,$4,$5)",
            [
              owner,
              s.id,
              file.id,
              Buffer.from(data, "base64"),
              owner === LIVE ? null : new Date(Date.now() + 7 * 86400000),
            ],
          );
        else {
          check(owner !== LIVE, "A database is required for live files.", 503);
          w.assets[file.id] = data;
        }
      }
    },
    async get(s, file) {
      if (!c) {
        check(owner !== LIVE && w.assets[file.id], "File is unavailable.", 404);
        return w.assets[file.id];
      }
      const { rows } = await c.query(
        "SELECT bytes FROM campaign_bridge_files WHERE workspace=$1 AND sale=$2 AND id=$3 AND (expires_at IS NULL OR expires_at>now())",
        [owner, s.id, file.id],
      );
      check(rows[0], "File is unavailable.", 404);
      return Buffer.from(rows[0].bytes).toString("base64");
    },
  };
}
// Retain the workspace lock for cross-sale identity and version checks. Split
// managed sales lazily, atomically with the index, only when relay is configured.
// Demos never migrate. Once split, continue reading the same rows even if paused.
export async function campaignTx<T>(
  owner: string,
  fn: (w: Workspace, files: PrivateFiles) => T | Promise<T>,
  enclosing?: PoolClient,
) {
  const apply = async (w: Workspace, c?: PoolClient) => {
    const files = privateFiles(owner, w, c);
    if (
      !c ||
      owner !== LIVE ||
      (!w.campaignIndex &&
        !process.env.CAMPAIGN_MAIL_URL &&
        !(usesResend() && process.env.CAMPAIGN_RELAY_SALES))
    )
      return fn(w, files);
    await c.query(
      "CREATE TABLE IF NOT EXISTS campaign_sale_records (workspace text NOT NULL,id text NOT NULL,record jsonb NOT NULL,PRIMARY KEY(workspace,id))",
    );
    const previous = new Map<string, string>();
    if (w.campaignIndex) {
      const { rows } = await c.query(
        "SELECT id,record FROM campaign_sale_records WHERE workspace=$1 FOR UPDATE",
        [owner],
      );
      const found = new Map<string, Campaign>(
        rows.map((r) => [r.id, r.record]),
      );
      check(
        w.campaigns && found.size === w.campaignIndex.length,
        "Incomplete campaign index.",
        503,
      );
      w.campaigns.sales = w.campaignIndex.map((id) => {
        const sale = found.get(id);
        check(
          sale && sale.id === id && sale.journey.id === id,
          "Campaign ID mismatch.",
          503,
        );
        previous.set(id, JSON.stringify(sale));
        return sale;
      });
    }
    const result = await fn(w, files);
    if (w.campaigns) {
      const sales = w.campaigns.sales;
      const next = sales.map((s) => s.id);
      check(
        new Set(next).size === sales.length &&
          (w.campaignIndex || []).every((id) => next.includes(id)),
        "Campaign reconciliation failed.",
        503,
      );
      for (const sale of sales) {
        const record = JSON.stringify(sale);
        if (record === previous.get(sale.id)) continue;
        check(sale.id === sale.journey.id, "Campaign ID mismatch.", 503);
        await c.query(
          "INSERT INTO campaign_sale_records(workspace,id,record) VALUES($1,$2,$3) ON CONFLICT(workspace,id) DO UPDATE SET record=EXCLUDED.record",
          [owner, sale.id, record],
        );
      }
      w.campaignIndex = next;
      w.campaigns = { ...w.campaigns, sales: [] };
    }
    return result;
  };
  if (!enclosing) return transaction(owner, apply);
  const { rows } = await enclosing.query(
    "select payload from integration_pilots_v1 where owner_hash=$1 for update",
    [owner],
  );
  check(rows[0], "Campaign workspace unavailable.", 503);
  const w: Workspace = rows[0].payload;
  const result = await apply(w, enclosing);
  await enclosing.query(
    "update integration_pilots_v1 set payload=$2 where owner_hash=$1",
    [owner, w],
  );
  return result;
}
