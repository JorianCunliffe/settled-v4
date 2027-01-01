// Offline integration test. Both MIME directions and both signed callbacks run
// through the real gateway and app. Only AWS and the network are substituted.
// Optional --smtp uses a real loopback-only SMTP hop in each direction.
// Install smtp-server separately and make it available via NODE_PATH.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { notification, outbound, signed } from "../gateway/mail.mjs";
import {
  emptyBook,
  type Campaign,
  type Party,
} from "../src/lib/campaigns/model";
import { bridgeExample } from "../src/lib/campaigns/example";
import { mutate, view } from "../src/lib/campaigns/engine";
import { campaignTx, LIVE } from "../src/lib/campaigns/storage";
import { dispatch, inbound, delivery } from "../src/lib/campaigns/transport";
import { active } from "../src/lib/campaigns/identity";
import { transaction } from "../src/lib/integrations/state";

const { simpleParser } = createRequire(process.cwd() + "/gateway/package.json")(
  "mailparser",
);

async function loopback() {
  const host = "127.0.0.1";
  const { SMTPServer } = createRequire(process.cwd() + "/package.json")(
    "smtp-server",
  );
  const { createTransport } = createRequire(
    process.cwd() + "/gateway/package.json",
  )("nodemailer");
  const captured = new Map<
    string,
    { raw: Buffer; from: string; recipients: string[] }
  >();
  const server = new SMTPServer({
    name: "localhost",
    disabledCommands: ["AUTH", "STARTTLS"],
    disableReverseLookup: true,
    authOptional: true,
    size: 5 * 1024 * 1024,
    onData(
      stream: NodeJS.ReadableStream,
      session: any,
      done: (err: Error | null, id?: string) => void,
    ) {
      const chunks: Buffer[] = [];
      stream.on("data", (chunk) => chunks.push(chunk));
      stream.on("error", done);
      stream.on("end", () => {
        const id = randomUUID();
        captured.set(id, {
          raw: Buffer.concat(chunks),
          from: session.envelope.mailFrom.address,
          recipients: session.envelope.rcptTo.map(
            (r: { address: string }) => r.address,
          ),
        });
        // The SMTP acknowledgement uniquely identifies this transfer, even
        // when two copies of the exact same MIME arrive concurrently.
        done(null, id);
      });
    },
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  const client = createTransport({
    host,
    port: server.server.address().port,
    name: "localhost",
    secure: false,
    ignoreTLS: true,
    connectionTimeout: 5000,
    socketTimeout: 5000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  let count = 0;
  return {
    async transfer(raw: Buffer, from: string, recipients: string[]) {
      assert([from, ...recipients].every((a) => a.endsWith(".invalid")));
      const result = await client.sendMail({
        envelope: { from, to: recipients },
        raw,
      });
      const id = result.response.trim().split(/\s+/).at(-1);
      const wire = captured.get(id);
      assert(wire, "Server did not acknowledge the expected SMTP transfer");
      captured.delete(id);
      assert.equal(wire.from, from);
      assert.deepEqual(wire.recipients, recipients);
      count++;
      return wire;
    },
    count: () => count,
    async close() {
      client.close();
      await new Promise<void>((resolve) => server.close(resolve));
    },
  };
}

async function test() {
  const db = new PGlite();
  await db.waitReady;
  const query = db.query.bind(db);
  let mutex = Promise.resolve();
  globalThis.sellerJourneyPool = {
    query,
    async connect() {
      const previous = mutex;
      let release!: () => void;
      mutex = new Promise((resolve) => (release = resolve));
      await previous;
      return { query, release };
    },
  } as any;
  const domain = "relay.example.invalid";
  const url = "https://gateway.example.invalid/relay";
  const secret = randomUUID(),
    token = randomUUID();
  const book = emptyBook();
  bridgeExample(book);
  const first = book.sales[0],
    agent = book.agents[0];
  delete first.bridgeExample;
  first.last = "2023-01-01T00:00:00.000Z";
  const second = structuredClone(first);
  second.id = second.journey.id = randomUUID();
  second.sellerId = randomUUID();
  second.contact = "second@example.invalid";
  second.journey.sellerName = "Jo Smith";
  second.journey.propertyAddress = "22 Second Street, Cairns QLD";
  book.sales.push(second);
  Object.assign(process.env, {
    DATABASE_URL: "postgres://invalid.invalid/test",
    AUTH_SECRET: randomUUID(),
    CRON_SECRET: randomUUID(),
    VERCEL_ENV: "development",
    CAMPAIGN_MAIL_URL: url,
    CAMPAIGN_MAIL_TOKEN: token,
    CAMPAIGN_MAIL_DOMAIN: domain,
    CAMPAIGN_INBOUND_SECRET: secret,
    CAMPAIGN_AUTO_SALES: [first.id, second.id].join(","),
    CAMPAIGN_BRIDGE_MODE: "auto",
    CAMPAIGN_AI_URL: "",
    CAMPAIGN_AI_TOKEN: "",
  });
  const sent: { mime: any; job: string; providerId: string; rfcId: string }[] =
    [];
  const ledger = new Map<string, { hash: string; providerId?: string }>();
  const smtp = process.argv.includes("--smtp") ? await loopback() : undefined;
  const gateway = {
    domain,
    token,
    region: "ap-southeast-2",
    bucket: "test-bucket",
    receipts: "test-receipts",
    deliveries: "test-deliveries",
    async claim(job: string, hash: string) {
      if (ledger.has(job)) return ledger.get(job);
      ledger.set(job, { hash });
    },
    async accept(job: string, id: string) {
      ledger.get(job)!.providerId = id;
    },
    async send({
      raw,
      job,
      from,
      to,
    }: {
      raw: Buffer;
      job: string;
      from: string;
      to: string;
    }) {
      const providerId = randomUUID();
      const rfcId = "<" + providerId + "@ap-southeast-2.amazonses.com>";
      if (smtp) {
        // Mirror SES replacing the composer ID before the recipient sees it.
        const rewritten = Buffer.from(
          raw
            .toString("latin1")
            .replace(/^Message-ID: .*$/im, "Message-ID: " + rfcId),
          "latin1",
        );
        raw = (await smtp.transfer(rewritten, from, [to])).raw;
      }
      const mime = await simpleParser(raw);
      if (smtp) assert.equal(mime.messageId, rfcId);
      sent.push({ mime, job, providerId, rfcId });
      return providerId;
    },
    async post(route: string, body: object) {
      const req = new Request(url + "/" + route, signed(body, secret));
      if (route === "inbound") return inbound(req);
      assert.equal(route, "delivery");
      return delivery(req);
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (target, options) => {
    assert.equal(String(target), url);
    const response = await outbound(
      {
        headers: Object.fromEntries(new Headers(options?.headers)),
        body: options?.body,
      },
      gateway,
    );
    return new Response(response.body, {
      status: response.statusCode,
      headers: response.headers,
    });
  };
  const load = () =>
    campaignTx(LIVE, (w) => structuredClone(w.campaigns!.sales));
  const actor = (s: Campaign, role: Party) => ({
    role,
    id: role === "agent" ? agent.userId : s.sellerId,
    demo: false,
    scope: "",
  });
  function receive(
    from: string,
    to: string,
    subject: string,
    text: string,
    parent?: string,
    recipients = [to],
    references = parent,
  ) {
    const id = randomUUID(),
      originalId = "<" + id + "@sender.example.invalid>";
    const raw = Buffer.from(
      [
        "From: " + from,
        "To: " + to,
        "Subject: " + subject,
        "Message-ID: " + originalId,
        ...(parent ? ["In-Reply-To: " + parent] : []),
        ...(references ? ["References: " + references] : []),
        'Content-Type: text/plain; charset="UTF-8"',
        "",
        text,
      ].join("\r\n"),
    );
    const pass = { status: "PASS" };
    const receipt = {
      recipients,
      virusVerdict: pass,
      spamVerdict: pass,
      dmarcVerdict: pass,
      action: {
        type: "S3",
        bucketName: gateway.bucket,
        objectKey: "raw/" + id,
      },
    };
    return {
      originalId,
      submit: async () => {
        const wire = smtp
          ? await smtp.transfer(raw, from, recipients)
          : { raw, from, recipients };
        return notification(
          {
            TopicArn: gateway.receipts,
            MessageId: id,
            Message: JSON.stringify({
              notificationType: "Received",
              mail: { messageId: id, source: wire.from },
              receipt: { ...receipt, recipients: wire.recipients },
            }),
          },
          { ...gateway, read: async () => wire.raw },
        );
      },
    };
  }
  function routing(m: any, from: string, name: string, to: string) {
    assert.equal(m.from.value[0].address, from);
    assert.equal(m.from.value[0].name, name + " via Settled");
    assert.equal(m.replyTo.value[0].address, from);
    assert.deepEqual(
      m.to.value.map((v: any) => v.address),
      [to],
    );
  }
  try {
    await transaction(LIVE, (w) => {
      w.campaigns = book;
    });
    for (const s of book.sales) {
      // Model a later encounter with this agent, beyond the per-user cooldown.
      if (s === second)
        await campaignTx(LIVE, (w) => {
          for (const entry of w.campaigns!.relayRequests!) entry.at -= 61000;
        });
      for (const role of ["agent", "seller"] as const) {
        const act = (kind: string, code?: string) =>
          campaignTx(LIVE, (w) =>
            mutate(
              w.campaigns!,
              actor(s, role),
              {
                id: s.id,
                version: String(w.campaigns!.version),
                kind,
                code,
              },
              true,
              domain,
            ),
          );
        await act("requestVerification");
        await dispatch(4);
        const notice = sent.at(-1)!.mime;
        assert.equal(
          notice.to.value[0].address,
          role === "agent" ? agent.email : s.contact,
        );
        await act("verifyInbox", notice.text.match(/\d{6}/)[0]);
      }
      await dispatch(4);
    }
    const [a, b] = await load();
    assert.equal(sent.length, 8);
    assert.equal(
      new Set([
        a.aliases.agent,
        a.aliases.seller,
        b.aliases.agent,
        b.aliases.seller,
      ]).size,
      4,
    );
    await campaignTx(LIVE, (w) => {
      assert(w.campaigns!.sales.every((s) => active(w.campaigns!, s)));
      assert.deepEqual(
        view(w.campaigns!, actor(a, "seller"), true, false).sales.map(
          (s) => s.id,
        ),
        [a.id],
      );
      assert.equal(
        view(w.campaigns!, actor(a, "agent"), true, false).sales.length,
        2,
      );
    });
    const offerA = receive(
      agent.email,
      a.aliases.seller,
      "Photography",
      "Please choose a photographer.\nA. Northlight Studio\nB. Coast Photography",
    );
    const offerB = receive(
      agent.email,
      b.aliases.seller,
      "Photography",
      "Please choose a photographer.\nA. Alpine Studio\nB. Lake Photography",
    );
    await offerA.submit();
    await offerB.submit();
    await offerA.submit();
    assert.equal(sent.length, 10);
    const [toA, toB] = sent.slice(-2);
    routing(toA.mime, a.aliases.agent, agent.name, a.contact);
    routing(toB.mime, b.aliases.agent, agent.name, b.contact);
    const ack = {
      TopicArn: gateway.deliveries,
      MessageId: randomUUID(),
      Message: JSON.stringify({
        eventType: "Delivery",
        mail: {
          messageId: toA.providerId,
          tags: { settled_job: [toA.job] },
        },
      }),
    };
    await notification(ack, gateway);
    await notification(ack, gateway);
    assert.equal((await load())[0].mail.at(-1)?.delivery, "Delivered");
    console.log(
      "PASS two verified sales, one agent, distinct aliases, repeated receipts and signed delivery",
    );
    const before = await load();
    await assert.rejects(
      receive(agent.email, a.aliases.seller, "Mixed", "Both", undefined, [
        a.aliases.seller,
        b.aliases.seller,
      ]).submit(),
      /Ambiguous recipient/,
    );
    await assert.rejects(
      receive(
        a.contact,
        b.aliases.agent,
        "Wrong inbox",
        "A",
        toB.rfcId,
      ).submit(),
      /mismatch/,
    );
    // Both agent routes are permitted. A cross-sale parent must still prevent forwarding.
    await assert.rejects(
      receive(
        agent.email,
        b.aliases.seller,
        "Re: Photos",
        "Booking",
        offerA.originalId,
      ).submit(),
      /Conflicting sale/,
    );
    await assert.rejects(
      receive(
        b.contact,
        b.aliases.agent,
        "Choice",
        "B",
        toB.rfcId,
        [b.aliases.agent],
        toA.rfcId,
      ).submit(),
      /Conflicting sale/,
    );
    assert.deepEqual(await load(), before);
    assert.equal(sent.length, 10);
    console.log(
      "PASS mixed envelope, wrong participant, unrelated parent and conflicting References blocked before relay",
    );
    const reply = receive(
      a.contact,
      toA.mime.replyTo.value[0].address,
      "My preferred supplier",
      "Let’s go with A.\n\nOn Monday, Agent wrote:\n> I prefer B",
      toA.rfcId,
    );
    await Promise.all([reply.submit(), reply.submit()]);
    assert.equal(sent.length, 11);
    const toAgent = sent.at(-1)!;
    routing(toAgent.mime, a.aliases.seller, a.journey.sellerName, agent.email);
    assert.equal(toAgent.mime.subject, "My preferred supplier");
    assert.equal(toAgent.mime.inReplyTo, offerA.originalId);
    assert.deepEqual([toAgent.mime.references].flat(), [offerA.originalId]);
    const [changed, untouched] = await load();
    assert.equal(changed.bridge?.photo?.selected, "A");
    assert.equal(changed.mail.at(-1)?.parentId, changed.mail.at(-2)?.id);
    assert.deepEqual(untouched, before[1]);
    const followUp = receive(
      agent.email,
      toAgent.mime.replyTo.value[0].address,
      "Next steps",
      "I'll confirm by Friday.",
      toAgent.rfcId,
    );
    await followUp.submit();
    assert.equal(sent.length, 12);
    const next = sent.at(-1)!.mime;
    routing(next, a.aliases.agent, agent.name, a.contact);
    assert.equal(next.inReplyTo, reply.originalId);
    assert.deepEqual(next.references, [toA.rfcId, reply.originalId]);
    const unsure = receive(
      b.contact,
      b.aliases.agent,
      "My preferred supplier",
      "A if available.",
      toB.rfcId,
    );
    await unsure.submit();
    const [sa, sb] = await load();
    assert.equal(sa.bridge?.photo?.selected, "A");
    assert.equal(sb.bridge?.photo?.selected, undefined);
    assert.equal(sb.mail.at(-1)?.parentId, sb.mail.at(-2)?.id);
    assert.equal(sent.length, 13);
    if (smtp) {
      assert.equal(smtp.count(), 13 + 11);
      console.log(
        "PASS 24 SMTP transactions on 127.0.0.1 (11 incoming and 13 outgoing)",
      );
    }
    console.log(
      "PASS both MIME directions, changed subjects, reply headers, duplicate suppression and independent decisions",
    );
  } finally {
    globalThis.fetch = originalFetch;
    await smtp?.close();
    await db.close();
  }
}
test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
