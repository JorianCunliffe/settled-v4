// The managed Lambda Node.js runtime supplies the v3 AWS clients.
import { DynamoDBClient, GetItemCommand, PutItemCommand, UpdateItemCommand } from "@aws-sdk/client-dynamodb";
import { S3Client, GetObjectCommand, PutObjectCommand, GetObjectTaggingCommand } from "@aws-sdk/client-s3";
import { SESClient, SendRawEmailCommand } from "@aws-sdk/client-ses";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { setTimeout as sleep } from "node:timers/promises";
import { notification, outbound, signed } from "./mail.mjs";

const env = process.env;
const db = new DynamoDBClient({});
const bucket = new S3Client({});
const mail = new SESClient({ maxAttempts: 1 });
const secrets = new SecretsManagerClient({});
const TableName = env.TABLE_NAME;
const Bucket = env.BUCKET;
const row = job => ({ pk: { S: job } });
async function secret() {
  const result = await secrets.send(new GetSecretValueCommand({ SecretId: env.SECRET_ARN }));
  if (!result.SecretString || result.SecretString.length < 32) throw new Error("Missing relay secret");
  return result.SecretString;
}
async function claim(job, hash) {
  try {
    await db.send(new PutItemCommand({
      TableName, Item: { ...row(job), digest: { S: hash }, created: { N: String(Date.now()) } },
      ConditionExpression: "attribute_not_exists(pk)",
    }));
  } catch (err) {
    if (err.name !== "ConditionalCheckFailedException") throw err;
    const { Item } = await db.send(new GetItemCommand({ TableName, Key: row(job), ConsistentRead: true }));
    if (!Item) throw new Error("Missing reserved delivery");
    return { hash: Item.digest.S, providerId: Item.providerId?.S };
  }
}
async function accept(job, providerId) {
  await db.send(new UpdateItemCommand({
    TableName, Key: row(job), UpdateExpression: "SET providerId = :id",
    ConditionExpression: "attribute_exists(pk) AND (attribute_not_exists(providerId) OR providerId = :id)",
    ExpressionAttributeValues: { ":id": { S: providerId } },
  }));
}
async function scan(hash, Body) {
  // Immutable content keys let a retry pick up a GuardDuty scan still in progress.
  const Key = "scan/" + hash;
  try {
    await bucket.send(new PutObjectCommand({ Bucket, Key, Body, IfNoneMatch: "*" }));
  } catch (err) {
    if (err.$metadata?.httpStatusCode !== 412) throw err;
  }
  for (let i = 0; i < 10; i++) {
    const { TagSet } = await bucket.send(new GetObjectTaggingCommand({ Bucket, Key }));
    const status = TagSet?.find(t => t.Key === "GuardDutyMalwareScanStatus")?.Value;
    if (status) return status;
    await sleep(900);
  }
  return "PENDING";
}
export async function relay(event) {
  return outbound(event, {
    domain: env.MAIL_DOMAIN, region: env.AWS_REGION, token: await secret(),
    claim, accept, scan,
    async send({ from, to, job, raw }) {
      const sent = await mail.send(new SendRawEmailCommand({
        ConfigurationSetName: env.CONFIGURATION_SET, Source: from, Destinations: [to],
        RawMessage: { Data: raw }, Tags: [{ Name: "settled_job", Value: job }],
      }));
      return sent.MessageId;
    },
  });
}
export async function consume(event) {
  const [record] = event.Records;
  if (event.Records.length !== 1) throw new Error("Expected one notification");
  try {
    await notification(JSON.parse(record.body), {
      domain: env.MAIL_DOMAIN, receipts: env.RECEIPTS, deliveries: env.DELIVERIES, bucket: Bucket, accept,
      async read(Key) {
        const object = await bucket.send(new GetObjectCommand({ Bucket, Key }));
        if (!object.ContentLength || object.ContentLength > 5 * 1024 * 1024) {
          object.Body.destroy();
          throw new Error("Unexpected size");
        }
        return Buffer.from(await object.Body.transformToByteArray());
      },
      async post(path, payload) {
        const res = await fetch(env.SETTLED_ORIGIN + "/api/campaigns/" + path, {
          ...signed(payload, await secret()), signal: AbortSignal.timeout(18000),
        });
        await res.body?.cancel();
        if (!res.ok) throw new Error("Notification not acknowledged");
      },
    });
  } catch {
    // Leave the original event on the queue for retry or isolated DLQ review.
    throw new Error("Review SES notification " + record.messageId);
  }
}
