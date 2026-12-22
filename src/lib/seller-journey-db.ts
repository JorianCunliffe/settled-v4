import { randomUUID } from "crypto";
import { Pool, type PoolClient } from "pg";
import {
  buildDemoJourney,
  cloneSampleJourney,
  transitionJourney,
  type JourneyActor,
  type JourneyDocument,
  type JourneyPersistence,
  type JourneyState,
  type SellerJourney,
  type TimelineEntry,
} from "@/lib/seller-journey";

type JourneyRow = {
  id: string;
  property_address: string;
  seller_name: string;
  target_price: string;
  current_state: JourneyState;
  checklist: SellerJourney["checklist"];
  agent_candidates: SellerJourney["agentCandidates"];
  appointed_agent_id: string | null;
};

type EventRow = {
  actor: JourneyActor;
  from_state: JourneyState | null;
  to_state: JourneyState;
  note: string;
  created_at: Date | string;
};

type DocumentRow = {
  id: string;
  state: JourneyState;
  label: string;
  file_name: string;
  url: string;
  uploaded_by: JourneyActor;
  created_at: Date | string;
};

declare global {
  var sellerJourneyPool: Pool | undefined;
  var sellerJourneySchemaReady: boolean | undefined;
  var sellerJourneyMemoryStore: Map<string, SellerJourney> | undefined;
}

function getConnectionString(): string | null {
  return (
    process.env.DATABASE_URL ??
    process.env.POSTGRES_URL ??
    process.env.POSTGRES_PRISMA_URL ??
    null
  );
}

export function getJourneyPersistenceMode(): JourneyPersistence {
  return getConnectionString() ? "database" : "memory";
}

// Pin pg 8's existing certificate and hostname checks for these deprecated aliases.
// Preserve explicit libpq compatibility and leave the provider URL otherwise intact.
export function pinDatabaseTls(url: string): string {
  if (/[?&]uselibpqcompat=true(?:&|$)/.test(url)) return url;
  return url.replace(/([?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/g, "$1verify-full");
}

export function getPool(): Pool | null {
  const connectionString = getConnectionString();

  if (!connectionString) {
    return null;
  }

  if (!globalThis.sellerJourneyPool) {
    globalThis.sellerJourneyPool = new Pool({
      connectionString: pinDatabaseTls(connectionString),
      ssl:
        process.env.NODE_ENV === "production"
          ? { rejectUnauthorized: false }
          : undefined,
    });
  }

  return globalThis.sellerJourneyPool;
}

function cloneJourney(journey: SellerJourney): SellerJourney {
  return {
    ...journey,
    timeline: journey.timeline.map((entry) => ({ ...entry })),
    checklist: journey.checklist.map((item) => ({ ...item })),
    agentCandidates: journey.agentCandidates.map((candidate) => ({
      ...candidate,
    })),
    documents: journey.documents.map((document) => ({ ...document })),
  };
}

function getMemoryStore() {
  if (!globalThis.sellerJourneyMemoryStore) {
    const seeded = cloneSampleJourney();
    globalThis.sellerJourneyMemoryStore = new Map([[seeded.id, seeded]]);
  }

  return globalThis.sellerJourneyMemoryStore;
}

function loadMemoryJourney(journeyId?: string): SellerJourney {
  const store = getMemoryStore();
  const fallbackId = cloneSampleJourney().id;
  const effectiveId = journeyId ?? fallbackId;
  const journey = store.get(effectiveId) ?? store.get(fallbackId);

  if (!journey) {
    const seeded = cloneSampleJourney();
    store.set(seeded.id, seeded);
    return cloneJourney(seeded);
  }

  return cloneJourney(journey);
}

function saveMemoryJourney(journey: SellerJourney) {
  getMemoryStore().set(journey.id, cloneJourney(journey));
}

async function ensureSchema(client: PoolClient) {
  if (globalThis.sellerJourneySchemaReady) {
    return;
  }

  await client.query(`
    CREATE TABLE IF NOT EXISTS seller_journeys (
      id TEXT PRIMARY KEY,
      property_address TEXT NOT NULL,
      seller_name TEXT NOT NULL,
      target_price TEXT NOT NULL,
      current_state TEXT NOT NULL,
      checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
      agent_candidates JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Added after launch; nullable so existing rows need no backfill.
  await client.query(
    "ALTER TABLE seller_journeys ADD COLUMN IF NOT EXISTS appointed_agent_id TEXT NULL",
  );

  await client.query(`
    CREATE TABLE IF NOT EXISTS seller_journey_events (
      id TEXT PRIMARY KEY,
      journey_id TEXT NOT NULL REFERENCES seller_journeys(id) ON DELETE CASCADE,
      actor TEXT NOT NULL,
      from_state TEXT NULL,
      to_state TEXT NOT NULL,
      note TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS seller_journey_documents (
      id TEXT PRIMARY KEY,
      journey_id TEXT NOT NULL REFERENCES seller_journeys(id) ON DELETE CASCADE,
      state TEXT NOT NULL,
      label TEXT NOT NULL,
      file_name TEXT NOT NULL,
      url TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  globalThis.sellerJourneySchemaReady = true;
}

function hydrateJourney(
  row: JourneyRow,
  events: EventRow[],
  documents: DocumentRow[],
): SellerJourney {
  return {
    id: row.id,
    propertyAddress: row.property_address,
    sellerName: row.seller_name,
    targetPrice: row.target_price,
    currentState: row.current_state,
    checklist: row.checklist,
    agentCandidates: row.agent_candidates,
    appointedAgentId: row.appointed_agent_id ?? null,
    timeline: events.map((event) => ({
      actor: event.actor,
      from: event.from_state,
      to: event.to_state,
      note: event.note,
      at:
        event.created_at instanceof Date
          ? event.created_at.toISOString()
          : new Date(event.created_at).toISOString(),
    })),
    documents: documents.map((document) => ({
      id: document.id,
      state: document.state,
      label: document.label,
      fileName: document.file_name,
      url: document.url,
      uploadedBy: document.uploaded_by,
      uploadedAt:
        document.created_at instanceof Date
          ? document.created_at.toISOString()
          : new Date(document.created_at).toISOString(),
    })),
  };
}

async function seedJourney(client: PoolClient, seeded: SellerJourney = cloneSampleJourney()) {
  await client.query(
    `
      INSERT INTO seller_journeys (
        id,
        property_address,
        seller_name,
        target_price,
        current_state,
        checklist,
        agent_candidates,
        appointed_agent_id
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)
      ON CONFLICT (id) DO NOTHING
    `,
    [
      seeded.id,
      seeded.propertyAddress,
      seeded.sellerName,
      seeded.targetPrice,
      seeded.currentState,
      JSON.stringify(seeded.checklist),
      JSON.stringify(seeded.agentCandidates),
      seeded.appointedAgentId,
    ],
  );

  const existingEvents = await client.query(
    "SELECT COUNT(*)::int AS count FROM seller_journey_events WHERE journey_id = $1",
    [seeded.id],
  );

  if (existingEvents.rows[0]?.count === 0) {
    for (const entry of seeded.timeline) {
      await client.query(
        `
          INSERT INTO seller_journey_events (
            id,
            journey_id,
            actor,
            from_state,
            to_state,
            note,
            created_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7)
        `,
        [
          randomUUID(),
          seeded.id,
          entry.actor,
          entry.from,
          entry.to,
          entry.note,
          entry.at,
        ],
      );
    }
  }

  return seeded.id;
}

async function fetchJourneyById(
  client: PoolClient,
  journeyId: string,
  lockForUpdate = false,
): Promise<SellerJourney | null> {
  const journeyResult = await client.query<JourneyRow>(
    `
      SELECT
        id,
        property_address,
        seller_name,
        target_price,
        current_state,
        checklist,
        agent_candidates,
        appointed_agent_id
      FROM seller_journeys
      WHERE id = $1
      ${lockForUpdate ? "FOR UPDATE" : ""}
    `,
    [journeyId],
  );

  const row = journeyResult.rows[0];

  if (!row) {
    return null;
  }

  const eventResult = await client.query<EventRow>(
    `
      SELECT actor, from_state, to_state, note, created_at
      FROM seller_journey_events
      WHERE journey_id = $1
      ORDER BY created_at ASC
    `,
    [journeyId],
  );

  const documentResult = await client.query<DocumentRow>(
    `
      SELECT id, state, label, file_name, url, uploaded_by, created_at
      FROM seller_journey_documents
      WHERE journey_id = $1
      ORDER BY created_at ASC
    `,
    [journeyId],
  );

  return hydrateJourney(row, eventResult.rows, documentResult.rows);
}

export async function loadJourney(journeyId?: string): Promise<{
  journey: SellerJourney;
  persistence: JourneyPersistence;
}> {
  const pool = getPool();

  if (!pool) {
    return {
      journey: loadMemoryJourney(journeyId),
      persistence: "memory",
    };
  }

  const client = await pool.connect();

  try {
    await ensureSchema(client);
    const effectiveId = journeyId ?? (await seedJourney(client));
    let journey = await fetchJourneyById(client, effectiveId);

    if (!journey) {
      await seedJourney(client);
      journey = await fetchJourneyById(client, cloneSampleJourney().id);
    }

    return {
      journey: journey ?? cloneSampleJourney(),
      persistence: "database",
    };
  } finally {
    client.release();
  }
}

/** Replaces the sample sale with a fresh copy starting at `startState`, for demo resets. */
export async function resetStoredJourney(startState: JourneyState): Promise<{
  journey: SellerJourney;
  persistence: JourneyPersistence;
}> {
  const journey = buildDemoJourney(startState);
  const pool = getPool();

  if (!pool) {
    saveMemoryJourney(journey);
    return { journey: cloneJourney(journey), persistence: "memory" };
  }

  const client = await pool.connect();

  try {
    await ensureSchema(client);
    await client.query("BEGIN");
    // Events and documents cascade with the journey row.
    await client.query("DELETE FROM seller_journeys WHERE id = $1", [journey.id]);
    await seedJourney(client, journey);
    await client.query("COMMIT");

    return { journey, persistence: "database" };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function persistTimelineEntry(
  client: PoolClient,
  journeyId: string,
  entry: TimelineEntry,
) {
  await client.query(
    `
      INSERT INTO seller_journey_events (
        id,
        journey_id,
        actor,
        from_state,
        to_state,
        note,
        created_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `,
    [
      randomUUID(),
      journeyId,
      entry.actor,
      entry.from,
      entry.to,
      entry.note,
      entry.at,
    ],
  );
}

export async function transitionStoredJourney(params: {
  actor: JourneyActor;
  journeyId?: string;
  note?: string;
  to: JourneyState;
  agentId?: string;
}) {
  return updateStoredJourney(params.journeyId, (journey) => transitionJourney({ ...params, journey }));
}

type TaskChange = {
  journeyId: string;
  state: JourneyState;
  title: string;
  actor: JourneyActor;
  done: boolean;
};

export function setStoredTask(params: TaskChange) {
  return updateStoredJourney(params.journeyId, (journey) => applyTask(journey, params));
}

export function applyTask(journey: SellerJourney, params: TaskChange): SellerJourney {
  const { state, title, actor, done } = params;
  if (journey.id !== params.journeyId || journey.currentState !== state) {
    throw new Error("The sale has moved on. Refresh to see the current step.");
  }

  const checklist = journey.checklist.filter((task) => task.state !== state || task.title !== title);
  checklist.push({ state, title, owner: actor, done });
  return { ...journey, checklist };
}

// Serialise changes to the same sale before reading its current step and checklist.
async function updateStoredJourney(
  journeyId: string | undefined,
  update: (journey: SellerJourney) => SellerJourney,
): Promise<{
  journey: SellerJourney;
  persistence: JourneyPersistence;
}> {
  const pool = getPool();

  if (!pool) {
    const journey = update(loadMemoryJourney(journeyId));
    saveMemoryJourney(journey);

    return { journey, persistence: "memory" };
  }

  const client = await pool.connect();

  try {
    await ensureSchema(client);
    await client.query("BEGIN");

    const seededId = journeyId ?? cloneSampleJourney().id;
    let currentJourney = await fetchJourneyById(client, seededId, true);

    if (!currentJourney) {
      await seedJourney(client);
      currentJourney = await fetchJourneyById(client, cloneSampleJourney().id, true);
    }

    if (!currentJourney) {
      throw new Error("Unable to load the seller journey.");
    }

    const nextJourney = update(currentJourney);

    await client.query(
      `
        UPDATE seller_journeys
        SET
          property_address = $2,
          seller_name = $3,
          target_price = $4,
          current_state = $5,
          checklist = $6::jsonb,
          agent_candidates = $7::jsonb,
          appointed_agent_id = $8,
          updated_at = NOW()
        WHERE id = $1
      `,
      [
        nextJourney.id,
        nextJourney.propertyAddress,
        nextJourney.sellerName,
        nextJourney.targetPrice,
        nextJourney.currentState,
        JSON.stringify(nextJourney.checklist),
        JSON.stringify(nextJourney.agentCandidates),
        nextJourney.appointedAgentId,
      ],
    );

    if (nextJourney.timeline.length > currentJourney.timeline.length) {
      const latestEntry = nextJourney.timeline[nextJourney.timeline.length - 1];
      await persistTimelineEntry(client, nextJourney.id, latestEntry);
    }

    await client.query("COMMIT");

    return {
      journey: nextJourney,
      persistence: "database",
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function setStoredJourneyState(params: {
  actor: JourneyActor;
  journeyId?: string;
  note?: string;
  to: JourneyState;
}): Promise<{
  journey: SellerJourney;
  persistence: JourneyPersistence;
}> {
  const pool = getPool();

  if (!pool) {
    const currentJourney = loadMemoryJourney(params.journeyId);
    const nextJourney: SellerJourney = {
      ...currentJourney,
      currentState: params.to,
      timeline: [
        ...currentJourney.timeline,
        {
          actor: params.actor,
          at: new Date().toISOString(),
          from: currentJourney.currentState,
          note:
            params.note ??
            `Admin set the journey state to ${params.to} for ${params.actor}.`,
          to: params.to,
        },
      ],
    };

    saveMemoryJourney(nextJourney);

    return { journey: nextJourney, persistence: "memory" };
  }

  const client = await pool.connect();

  try {
    await ensureSchema(client);
    await client.query("BEGIN");

    const seededId = params.journeyId ?? cloneSampleJourney().id;
    let currentJourney = await fetchJourneyById(client, seededId, true);

    if (!currentJourney) {
      await seedJourney(client);
      currentJourney = await fetchJourneyById(client, cloneSampleJourney().id, true);
    }

    if (!currentJourney) {
      throw new Error("Unable to load the seller journey.");
    }

    const entry: TimelineEntry = {
      actor: params.actor,
      at: new Date().toISOString(),
      from: currentJourney.currentState,
      note:
        params.note ??
        `Admin set the journey state to ${params.to} for ${params.actor}.`,
      to: params.to,
    };

    const nextJourney: SellerJourney = {
      ...currentJourney,
      currentState: params.to,
      timeline: [...currentJourney.timeline, entry],
    };

    await client.query(
      `
        UPDATE seller_journeys
        SET current_state = $2, updated_at = NOW()
        WHERE id = $1
      `,
      [nextJourney.id, nextJourney.currentState],
    );
    await persistTimelineEntry(client, nextJourney.id, entry);
    await client.query("COMMIT");

    return {
      journey: nextJourney,
      persistence: "database",
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function addStoredJourneyDocument(params: {
  journeyId?: string;
  state: JourneyState;
  label: string;
  fileName: string;
  url: string;
  uploadedBy: JourneyActor;
}): Promise<{
  journey: SellerJourney;
  persistence: JourneyPersistence;
}> {
  const pool = getPool();
  const document: JourneyDocument = {
    id: randomUUID(),
    state: params.state,
    label: params.label,
    fileName: params.fileName,
    url: params.url,
    uploadedBy: params.uploadedBy,
    uploadedAt: new Date().toISOString(),
  };

  if (!pool) {
    const currentJourney = loadMemoryJourney(params.journeyId);
    const nextJourney: SellerJourney = {
      ...currentJourney,
      documents: [
        ...currentJourney.documents.filter(
          (existing) => !(existing.state === document.state && existing.label === document.label),
        ),
        document,
      ],
    };

    saveMemoryJourney(nextJourney);

    return { journey: nextJourney, persistence: "memory" };
  }

  const client = await pool.connect();

  try {
    await ensureSchema(client);
    await client.query("BEGIN");

    const seededId = params.journeyId ?? cloneSampleJourney().id;
    let currentJourney = await fetchJourneyById(client, seededId, true);

    if (!currentJourney) {
      await seedJourney(client);
      currentJourney = await fetchJourneyById(client, cloneSampleJourney().id, true);
    }

    if (!currentJourney) {
      throw new Error("Unable to load the seller journey.");
    }

    await client.query(
      "DELETE FROM seller_journey_documents WHERE journey_id = $1 AND state = $2 AND label = $3",
      [currentJourney.id, document.state, document.label],
    );

    await client.query(
      `
        INSERT INTO seller_journey_documents (
          id,
          journey_id,
          state,
          label,
          file_name,
          url,
          uploaded_by,
          created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `,
      [
        document.id,
        currentJourney.id,
        document.state,
        document.label,
        document.fileName,
        document.url,
        document.uploadedBy,
        document.uploadedAt,
      ],
    );

    await client.query("COMMIT");

    const nextJourney: SellerJourney = {
      ...currentJourney,
      documents: [
        ...currentJourney.documents.filter(
          (existing) => !(existing.state === document.state && existing.label === document.label),
        ),
        document,
      ],
    };

    return {
      journey: nextJourney,
      persistence: "database",
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
