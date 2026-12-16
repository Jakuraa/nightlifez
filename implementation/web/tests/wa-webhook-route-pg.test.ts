/**
 * The real WhatsApp webhook route handlers (GET/POST /api/webhooks/whatsapp), called with real
 * Request objects: signature on the raw body, duplicates, database failure, and a Catalog cart
 * reaching the persistent checkout. Also checks the organiser WhatsApp endpoints refuse anonymous
 * callers. The "@/" alias and "next/server" are resolved by a module hook (plain node --test).
 *
 * Meta's Graph API is stubbed. Runs only with TEST_DATABASE_URL on an isolated local database.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier.startsWith("@/")) {
      const base = SRC + specifier.slice(2);
      for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, base]) {
        if (existsSync(candidate)) return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  }
});

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost", ""].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const ORG_ID = "org-nightlifez-originals";
const OWNER = { id: "usr-wa-route-owner", email: "owner@wa-route.test", role: "organiser_owner" };
const APP_SECRET = "wa-route-app-secret";
const VERIFY_TOKEN = "wa-route-verify-token";
const CATALOG = `cat-route-${RUN}`;
const ENV_KEYS = [
  "DATABASE_URL",
  "NIGHTLIFEZ_AUTH_SECRET",
  "WHATSAPP_ENABLED",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_APP_SECRET",
  "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
  "WHATSAPP_COMMERCE_AUTOMATION_ENABLED",
  "WHATSAPP_COMMERCE_TEST_ALLOWLIST"
] as const;

const sign = (raw: string, secret = APP_SECRET) => `sha256=${crypto.createHmac("sha256", secret).update(raw, "utf8").digest("hex")}`;
const post = (raw: string, signature: string | null) =>
  new Request("http://localhost/api/webhooks/whatsapp", {
    method: "POST",
    headers: { "content-type": "application/json", ...(signature ? { "x-hub-signature-256": signature } : {}) },
    body: raw
  });

test(
  "WhatsApp webhook route: signed requests only, idempotent, 503 on storage failure, carts reach the checkout",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async (t) => {
    const prevEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.NIGHTLIFEZ_AUTH_SECRET = "pg-test-auth-secret-32-bytes-minimum";
    process.env.WHATSAPP_ENABLED = "true";
    process.env.WHATSAPP_PHONE_NUMBER_ID = "100000000000001";
    process.env.WHATSAPP_ACCESS_TOKEN = "test-access-token";
    process.env.WHATSAPP_APP_SECRET = APP_SECRET;
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = VERIFY_TOKEN;
    process.env.WHATSAPP_COMMERCE_AUTOMATION_ENABLED = "true";
    const userId = `IN.route${RUN}`;
    process.env.WHATSAPP_COMMERCE_TEST_ALLOWLIST = userId;

    const sent: Array<Record<string, unknown>> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith("https://graph.facebook.com/")) return realFetch(input, init);
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ messages: [{ id: `wamid.ROUTE${sent.length}` }] });
    }) as typeof fetch;

    const { getPool, resetPoolForTests } = await import("../src/lib/db.ts");
    await resetPoolForTests();
    const pool = getPool()!;
    const { ensureSchemaBootstrapped } = await import("../src/lib/bootstrapDb.ts");
    const { upsertOrganiserEvent } = await import("../src/lib/operationsStore.ts");
    const { upsertOrganiserPaymentProfile } = await import("../src/lib/organiserPaymentService.ts");
    const { upsertCatalogMapping } = await import("../src/lib/waCommerce/catalogMapping.ts");
    const route = await import("../src/app/api/webhooks/whatsapp/route.ts");

    try {
      await ensureSchemaBootstrapped(pool);
      await upsertOrganiserPaymentProfile(ORG_ID, { upiEnabled: true, upiId: "route@okaxis", payeeDisplayName: "Route Org", paymentInstructions: "" }, OWNER);
      const evt = await upsertOrganiserEvent(
        {
          organizationId: ORG_ID,
          venueSlug: "skyline-amphitheatre-bengaluru",
          title: `Route Night ${RUN}`,
          category: "music",
          citySlug: "bengaluru",
          dateLabel: "Sat, 27 Nov 2027 • 8:00 PM",
          startsAt: "2027-11-27T14:30:00.000Z",
          endsAt: "2027-11-27T21:00:00.000Z",
          lifecycleStatus: "PUBLISHED",
          summary: "Webhook route integration event.",
          tiers: [{ sectionId: "sec-ga", name: "General", description: "Entry", priceInr: 499, totalQuota: 50, maxPerOrder: 4 }]
        } as Parameters<typeof upsertOrganiserEvent>[0],
        OWNER
      );
      await upsertCatalogMapping({ organizationId: ORG_ID, catalogId: CATALOG, productRetailerId: "ga", eventId: evt.id, tierId: evt.tiers[0]!.id }, OWNER.id);

      const cartPayload = (messageId: string) =>
        JSON.stringify({
          object: "whatsapp_business_account",
          entry: [
            {
              id: "waba-test",
              changes: [
                {
                  field: "messages",
                  value: {
                    messaging_product: "whatsapp",
                    metadata: { phone_number_id: "100000000000001" },
                    contacts: [{ profile: { name: "Route" }, wa_id: "919811122233", user_id: userId }],
                    messages: [
                      {
                        id: messageId,
                        from: "919811122233",
                        from_user_id: userId,
                        timestamp: String(Math.floor(Date.now() / 1000)),
                        type: "order",
                        order: { catalog_id: CATALOG, product_items: [{ product_retailer_id: "ga", quantity: 2, item_price: 499, currency: "INR" }] }
                      }
                    ]
                  }
                }
              ]
            }
          ]
        });
      const checkouts = async () => (await pool.query("SELECT * FROM whatsapp_checkouts WHERE contact_key = $1", [userId])).rows;
      const inbound = async (id: string) => (await pool.query("SELECT * FROM whatsapp_inbound_messages WHERE wa_message_id = $1", [id])).rows;

      await t.test("GET verification returns the challenge only for the right token", async () => {
        const ok = await route.GET(new Request(`http://localhost/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=4242`));
        assert.equal(ok.status, 200);
        assert.equal(await ok.text(), "4242");
        const bad = await route.GET(new Request("http://localhost/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=4242"));
        assert.equal(bad.status, 403);
      });

      await t.test("invalid, missing or wrong-secret signatures are rejected before anything is stored", async () => {
        const raw = cartPayload(`wamid.BADSIG${RUN}`);
        for (const sig of [null, "sha256=deadbeef", sign(raw, "another-secret"), sign(`${raw} `)]) {
          const res = await route.POST(post(raw, sig));
          assert.equal(res.status, 401);
        }
        assert.equal((await inbound(`wamid.BADSIG${RUN}`)).length, 0);
        assert.equal((await checkouts()).length, 0);
        assert.equal(sent.length, 0);
      });

      await t.test("a signed request with an unparsable body is refused with 400", async () => {
        const raw = "{not json";
        assert.equal((await route.POST(post(raw, sign(raw)))).status, 400);
      });

      await t.test("a signed Catalog cart is stored and reaches the persistent checkout", async () => {
        const raw = cartPayload(`wamid.CART${RUN}`);
        const res = await route.POST(post(raw, sign(raw)));
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.inbound.accepted, 1);
        const [msg] = await inbound(`wamid.CART${RUN}`);
        assert.equal(msg.status, "PROCESSED");
        assert.equal(msg.outcome, "CART_ACCEPTED");
        const rows = await checkouts();
        assert.equal(rows.length, 1);
        assert.equal(rows[0].state, "COLLECTING_AGE");
        assert.equal(rows[0].event_id, evt.id);
        assert.equal(sent.length, 1, "one reply");
        assert.equal(sent[0]!.type, "text");
      });

      await t.test("a redelivered message ID is acknowledged but not processed twice", async () => {
        const raw = cartPayload(`wamid.CART${RUN}`);
        const res = await route.POST(post(raw, sign(raw)));
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.deepEqual([body.inbound.accepted, body.inbound.duplicates], [0, 1]);
        assert.equal((await checkouts()).length, 1);
        assert.equal(sent.length, 1, "no second reply");
      });

      await t.test("a database failure while storing returns 503 so Meta redelivers; the redelivery is processed once", async () => {
        const id = `wamid.DBDOWN${RUN}`;
        const raw = cartPayload(id).replace('"quantity":2', '"quantity":1');
        await pool.query("ALTER TABLE whatsapp_inbound_messages RENAME TO whatsapp_inbound_messages_offline");
        let res: Response;
        try {
          res = await route.POST(post(raw, sign(raw)));
        } finally {
          await pool.query("ALTER TABLE whatsapp_inbound_messages_offline RENAME TO whatsapp_inbound_messages");
        }
        assert.equal(res.status, 503);
        assert.equal(sent.length, 1, "no reply for an unstored message");

        const retry = await route.POST(post(raw, sign(raw)));
        assert.equal(retry.status, 200);
        assert.equal((await retry.json()).inbound.accepted, 1);
        const [msg] = await inbound(id);
        assert.equal(msg.status, "PROCESSED");
        assert.equal(msg.outcome, "CART_PENDING_REPLACEMENT", "second cart while one is open: offered, not merged");
        assert.equal(sent.length, 2);
      });

      await t.test("signed delivery-status webhooks are accepted", async () => {
        const raw = JSON.stringify({ entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: "wamid.ROUTE1", status: "delivered" }] } }] }] });
        const res = await route.POST(post(raw, sign(raw)));
        assert.equal(res.status, 200);
        assert.ok((await res.json()).updatedStatuses >= 1);
      });

      await t.test("organiser WhatsApp endpoints refuse anonymous callers", async () => {
        const mapping = await import("../src/app/api/organiser/whatsapp-catalog/route.ts");
        const health = await import("../src/app/api/organiser/whatsapp-health/route.ts");
        const delivery = await import("../src/app/api/organiser/comms/delivery/route.ts");
        const q = `?organizationId=${ORG_ID}`;
        assert.equal((await mapping.GET(new Request(`http://localhost/api/organiser/whatsapp-catalog${q}`))).status, 401);
        const attempt = await mapping.POST(
          new Request("http://localhost/api/organiser/whatsapp-catalog", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ organizationId: ORG_ID, catalogId: CATALOG, productRetailerId: "evil", eventId: evt.id, tierId: evt.tiers[0]!.id })
          })
        );
        assert.equal(attempt.status, 401);
        const stored = await pool.query("SELECT 1 FROM whatsapp_catalog_products WHERE product_retailer_id = 'evil'");
        assert.equal(stored.rowCount, 0);
        assert.equal((await health.GET(new Request(`http://localhost/api/organiser/whatsapp-health${q}`))).status, 401);
        assert.equal((await delivery.GET(new Request(`http://localhost/api/organiser/comms/delivery${q}`))).status, 401);
      });
    } finally {
      globalThis.fetch = realFetch;
      for (const k of ENV_KEYS) {
        if (prevEnv[k] === undefined) delete process.env[k];
        else process.env[k] = prevEnv[k];
      }
      await resetPoolForTests();
    }
  }
);
